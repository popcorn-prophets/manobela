package expo.modules.driverinference

import android.content.Context
import android.net.Uri
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.util.concurrent.Callable
import java.util.concurrent.Executors

private const val MAX_WIDTH = 480

class VideoOptions : Record {
  @Field
  val fps: Double = 10.0

  /** Lower than [fps] because phone detection is slow. */
  @Field
  val objectFps: Double = 3.0
}

/**
 * Runs both models on the frames of one video. It has its own models, so tracking state never
 * mixes with the camera. Create, use and close it on one thread.
 */
internal class VideoAnalyzer(context: Context, uri: Uri, options: VideoOptions) : AutoCloseable {
  private val phoneExecutor = Executors.newSingleThreadExecutor()
  private val phoneIntervalMs = 1000 / options.objectFps
  private var nextPhoneAtMs = 0.0

  private var faceModel: FaceModel? = null
  private var phoneModel: PhoneModel? = null
  private var decoder: VideoDecoder? = null

  val info: Map<String, Any>
    get() = decoder!!.let {
      mapOf("durationMs" to it.durationMs, "width" to it.width, "height" to it.height)
    }

  init {
    try {
      faceModel = FaceModel(context, "cpu")
      phoneModel = phoneExecutor.submit(Callable { PhoneModel(context) }).get()
      // Opened last, since hardware decoders can time out while the models load.
      decoder = VideoDecoder(context, uri, options.fps, MAX_WIDTH)
    } catch (e: Throwable) {
      close()
      throw e
    }
  }

  /** Returns the results for the next frame, or null at the end of the video. */
  fun next(): Map<String, Any?>? {
    val frame = decoder!!.next() ?: return null

    val phoneResult = if (frame.timestampMs >= nextPhoneAtMs) {
      nextPhoneAtMs = frame.timestampMs + phoneIntervalMs
      phoneExecutor.submit(Callable { phoneModel!!.detect(frame.bitmap) })
    } else {
      null
    }
    val landmarks = faceModel!!.detect(frame.bitmap, frame.timestampMs.toLong())

    return mapOf(
      "timestampMs" to frame.timestampMs,
      "width" to frame.bitmap.width,
      "height" to frame.bitmap.height,
      "landmarks" to landmarks,
      "detections" to phoneResult?.get()
    )
  }

  override fun close() {
    faceModel.closeSafely()
    phoneExecutor.execute { phoneModel.closeSafely() }
    phoneExecutor.shutdown()
    decoder?.close()
  }
}
