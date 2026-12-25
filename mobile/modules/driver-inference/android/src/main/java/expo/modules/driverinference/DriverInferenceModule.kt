package expo.modules.driverinference

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.util.Size
import androidx.camera.core.CameraSelector
import androidx.camera.core.CameraState
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Executors

private class CameraPermissionException :
  CodedException("ERR_CAMERA_PERMISSION", "Camera permission is not granted", null)

private class PrepareCanceledException :
  CodedException("ERR_PREPARE_CANCELED", "The camera was released while it was opening", null)

private class CameraNotReadyException :
  CodedException("ERR_CAMERA_NOT_READY", "Call prepare() before start()", null)

/**
 * On-device driver inference.
 *
 * The camera is bound to the activity rather than to [CameraPreviewView], so inference continues
 * while another tab is showing.
 */
class DriverInferenceModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  // All camera state is only touched on the main thread.
  private var provider: ProcessCameraProvider? = null
  private var preview: Preview? = null
  private var analysis: ImageAnalysis? = null
  private var analyzer: FrameAnalyzer? = null
  private var previewView: CameraPreviewView? = null

  /** Lets release() cancel a prepare() that is still waiting for the camera provider. */
  private var releaseCount = 0

  // Only touched on videoExecutor.
  private val videoExecutor = Executors.newSingleThreadExecutor()
  private var video: VideoAnalyzer? = null

  override fun definition() = ModuleDefinition {
    Name("DriverInference")

    Events("onFrame", "onError")

    /** Opens the front camera without running inference. */
    AsyncFunction("prepare") { promise: Promise -> prepare(promise) }.runOnQueue(Queues.MAIN)

    AsyncFunction("start") { options: InferenceOptions, promise: Promise ->
      val analyzer = analyzer ?: return@AsyncFunction promise.reject(CameraNotReadyException())
      analyzer.start(options) { error ->
        if (error == null) {
          promise.resolve(null)
        } else {
          promise.reject(CodedException("ERR_MODEL_LOAD", error.message, error))
        }
      }
    }.runOnQueue(Queues.MAIN)

    /** Stops inference and keeps the camera open. */
    AsyncFunction("stop") { analyzer?.stop() }.runOnQueue(Queues.MAIN)

    /** Stops inference and closes the camera. */
    AsyncFunction("release") { release() }.runOnQueue(Queues.MAIN)

    /** Opens a video for [nextVideoFrame], replacing any open one. Returns its size and duration. */
    AsyncFunction("openVideo") { uri: Uri, options: VideoOptions, promise: Promise ->
      runOnVideoThread(promise) {
        closeVideo()
        VideoAnalyzer(context.applicationContext, uri, options).also { video = it }.info
      }
    }

    /** Analyzes the next frame. Resolves to null at the end of the video. */
    AsyncFunction("nextVideoFrame") { promise: Promise ->
      runOnVideoThread(promise) { video?.next() }
    }

    AsyncFunction("closeVideo") { promise: Promise ->
      runOnVideoThread(promise) {
        closeVideo()
        null
      }
    }

    OnDestroy {
      videoExecutor.execute { closeVideo() }
      videoExecutor.shutdown()
      ContextCompat.getMainExecutor(context).execute { release() }
    }

    View(CameraPreviewView::class) {}
  }

  private fun runOnVideoThread(promise: Promise, block: () -> Any?) {
    videoExecutor.execute {
      try {
        promise.resolve(block())
      } catch (e: Throwable) {
        promise.reject(CodedException("ERR_VIDEO", e.message, e))
      }
    }
  }

  private fun closeVideo() {
    video?.close()
    video = null
  }

  internal fun attachPreview(view: CameraPreviewView) {
    previewView = view
    preview?.surfaceProvider = view.previewView.surfaceProvider
  }

  internal fun detachPreview(view: CameraPreviewView) {
    if (previewView !== view) return
    previewView = null
    // Without a provider the preview is inactive and does not hold up analysis.
    preview?.surfaceProvider = null
  }

  private fun prepare(promise: Promise) {
    val granted = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA)
    if (granted != PackageManager.PERMISSION_GRANTED) {
      return promise.reject(CameraPermissionException())
    }
    if (analysis != null) return promise.resolve(null)

    val future = ProcessCameraProvider.getInstance(context)
    val startedAtRelease = releaseCount
    future.addListener({
      if (releaseCount != startedAtRelease) {
        return@addListener promise.reject(PrepareCanceledException())
      }
      try {
        if (analysis == null) bindCamera(future.get())
        promise.resolve(null)
      } catch (e: Throwable) {
        release()
        promise.reject(CodedException("ERR_CAMERA_OPEN", e.message, e))
      }
    }, ContextCompat.getMainExecutor(context))
  }

  private fun bindCamera(cameraProvider: ProcessCameraProvider) {
    val owner = appContext.throwingActivity as LifecycleOwner
    val faceExecutor = Executors.newSingleThreadExecutor()
    val frameAnalyzer = FrameAnalyzer(
      context.applicationContext,
      faceExecutor,
      onFrame = { sendEvent("onFrame", it) },
      onError = { message, error -> sendError(message, error) }
    )

    val resolution = ResolutionSelector.Builder()
      .setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY)
      .setResolutionStrategy(
        ResolutionStrategy(
          Size(640, 480),
          ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER
        )
      )
      .build()

    val previewUseCase = Preview.Builder().setResolutionSelector(resolution).build()
    val analysisUseCase = ImageAnalysis.Builder()
      .setResolutionSelector(resolution)
      .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
      .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
      .setOutputImageRotationEnabled(true)
      .build()
    analysisUseCase.setAnalyzer(faceExecutor, frameAnalyzer)

    provider = cameraProvider
    preview = previewUseCase
    analysis = analysisUseCase
    analyzer = frameAnalyzer

    previewView?.let { previewUseCase.surfaceProvider = it.previewView.surfaceProvider }
    val camera = cameraProvider.bindToLifecycle(
      owner,
      CameraSelector.DEFAULT_FRONT_CAMERA,
      previewUseCase,
      analysisUseCase
    )
    camera.cameraInfo.cameraState.removeObservers(owner)
    camera.cameraInfo.cameraState.observe(owner) { state: CameraState ->
      val error = state.error ?: return@observe
      // CameraX retries the other errors itself, such as another app using the camera.
      if (error.type != CameraState.ErrorType.CRITICAL) return@observe
      release()
      sendError("Camera error ${error.code}", error.cause, fatal = true)
    }
  }

  private fun release() {
    releaseCount++
    val useCases = listOfNotNull(preview, analysis)
    analysis?.clearAnalyzer()
    provider?.unbind(*useCases.toTypedArray())
    analyzer?.shutdown()
    provider = null
    preview = null
    analysis = null
    analyzer = null
  }

  private fun sendError(message: String, error: Throwable?, fatal: Boolean = false) {
    val detail = error?.message
    val text = if (detail == null) message else "$message: $detail"
    sendEvent("onError", mapOf("message" to text, "fatal" to fatal))
  }
}
