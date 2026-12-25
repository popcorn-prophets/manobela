package expo.modules.driverinference

import android.content.Context
import android.graphics.Bitmap
import android.os.SystemClock
import android.util.Log
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/** Lets events through at a maximum rate, tolerating camera timing jitter. */
private class RateLimiter(fps: Double) {
  private val intervalMs = 1000.0 / fps.coerceAtLeast(0.1)
  private var nextAtMs = 0.0

  fun tryAcquire(nowMs: Long): Boolean {
    if (nowMs < nextAtMs - intervalMs * 0.2) return false
    nextAtMs = maxOf(nextAtMs + intervalMs, nowMs.toDouble())
    return true
  }
}

/**
 * Runs both models on camera frames. Faces run on the analyzer thread, so CameraX drops frames
 * that arrive while one is in progress. Phones run on their own thread at a lower rate.
 */
internal class FrameAnalyzer(
  private val context: Context,
  private val faceExecutor: ExecutorService,
  private val onFrame: (Map<String, Any?>) -> Unit,
  private val onError: (String, Throwable) -> Unit
) : ImageAnalysis.Analyzer {
  private class Session(val options: InferenceOptions) {
    val faceLimiter = RateLimiter(options.faceFps)
    val phoneLimiter = RateLimiter(options.objectFps)
    val phoneBusy = AtomicBoolean(false)
    val phoneResult = AtomicReference<List<Map<String, Any>>?>(null)
  }

  private val phoneExecutor = Executors.newSingleThreadExecutor()

  @Volatile
  private var session: Session? = null

  // Only touched on faceExecutor.
  private var faceModel: FaceModel? = null

  // Only touched on phoneExecutor.
  private var phoneModel: PhoneModel? = null

  /** Loads the models, then calls back on the face thread. */
  fun start(options: InferenceOptions, onReady: (Throwable?) -> Unit) {
    stop()
    val next = Session(options)
    val phoneLoad = phoneExecutor.submit { phoneModel = PhoneModel(context) }
    faceExecutor.execute {
      try {
        faceModel = FaceModel(context, options.faceDelegate)
        phoneLoad.get()
        session = next
        onReady(null)
      } catch (e: Throwable) {
        // Not stop(), which could close the models of a later start() or run after shutdown().
        // The phone model is closed by the next stop() or shutdown().
        closeSafely(faceModel)
        faceModel = null
        onReady(e)
      }
    }
  }

  fun stop() {
    session = null
    faceExecutor.execute {
      closeSafely(faceModel)
      faceModel = null
    }
    phoneExecutor.execute {
      closeSafely(phoneModel)
      phoneModel = null
    }
  }

  /** MediaPipe rethrows earlier inference errors on close, which would crash the app. */
  private fun closeSafely(model: AutoCloseable?) {
    try {
      model?.close()
    } catch (e: Throwable) {
      Log.w("DriverInference", "Failed to close model", e)
    }
  }

  fun shutdown() {
    stop()
    phoneExecutor.shutdown()
    faceExecutor.shutdown()
  }

  override fun analyze(image: ImageProxy) {
    image.use {
      val session = session ?: return
      val model = faceModel ?: return

      val now = SystemClock.elapsedRealtime()
      if (!session.faceLimiter.tryAcquire(now)) return

      try {
        val capturedAt = System.currentTimeMillis()
        // CameraX already rotated the buffer upright.
        val bitmap = image.toBitmap()
        detectPhone(session, bitmap, now)

        val landmarks = model.detect(bitmap, now)

        // stop() may have been called while the model was running.
        if (this.session !== session) return
        onFrame(
          mapOf(
            "capturedAt" to capturedAt.toDouble(),
            "width" to bitmap.width,
            "height" to bitmap.height,
            "landmarks" to landmarks,
            // null means the detector has no new result, an empty list means no phone.
            "detections" to session.phoneResult.getAndSet(null)
          )
        )
      } catch (e: Throwable) {
        if (this.session === session) onError("Face inference failed", e)
      }
    }
  }

  private fun detectPhone(session: Session, bitmap: Bitmap, now: Long) {
    if (session.phoneBusy.get() || !session.phoneLimiter.tryAcquire(now)) return
    session.phoneBusy.set(true)
    phoneExecutor.execute {
      try {
        val model = phoneModel ?: return@execute
        session.phoneResult.set(model.detect(bitmap))
      } catch (e: Throwable) {
        if (this.session === session) onError("Phone detection failed", e)
      } finally {
        session.phoneBusy.set(false)
      }
    }
  }
}
