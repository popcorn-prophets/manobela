package expo.modules.driverinference

import android.content.Context
import android.graphics.Bitmap
import android.util.Log
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.core.Delegate
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.facelandmarker.FaceLandmarker
import com.google.mediapipe.tasks.vision.objectdetector.ObjectDetector

private const val FACE_MODEL = "face_landmarker.task"
private const val OBJECT_MODEL = "efficientdet_lite0.tflite"
private const val PHONE_LABEL = "cell phone"

/** COCO index the overlay and the phone metric expect. */
private const val PHONE_CLASS_ID = 67

/** MediaPipe rethrows earlier inference errors on close, which would crash the app. */
internal fun AutoCloseable?.closeSafely() {
  try {
    this?.close()
  } catch (e: Throwable) {
    Log.w("DriverInference", "Failed to close model", e)
  }
}

private fun baseOptions(model: String, delegate: Delegate) =
  BaseOptions.builder()
    .setModelAssetPath(model)
    .setDelegate(delegate)
    .build()

/**
 * Face landmarks in video mode. Create, use and close it on one thread, which the GPU delegate
 * requires.
 */
internal class FaceModel(context: Context, delegate: String) : AutoCloseable {
  private var lastTimestampMs = -1L

  private val landmarker = FaceLandmarker.createFromOptions(
    context,
    FaceLandmarker.FaceLandmarkerOptions.builder()
      .setBaseOptions(baseOptions(FACE_MODEL, if (delegate == "gpu") Delegate.GPU else Delegate.CPU))
      .setRunningMode(RunningMode.VIDEO)
      .setNumFaces(1)
      .setMinFaceDetectionConfidence(0.3f)
      .setMinFacePresenceConfidence(0.3f)
      .setMinTrackingConfidence(0.5f)
      .build()
  )

  /** Returns [x1, y1, x2, y2, ...] normalized to the image, or null without a face. */
  fun detect(bitmap: Bitmap, timestampMs: Long): DoubleArray? {
    // Video mode rejects timestamps that do not increase.
    lastTimestampMs = maxOf(timestampMs, lastTimestampMs + 1)
    val result = landmarker.detectForVideo(BitmapImageBuilder(bitmap).build(), lastTimestampMs)
    val face = result.faceLandmarks().firstOrNull() ?: return null
    return DoubleArray(face.size * 2) { i ->
      val point = face[i / 2]
      (if (i % 2 == 0) point.x() else point.y()).toDouble()
    }
  }

  override fun close() = landmarker.close()
}

/**
 * Phone detection. Create, use and close it on one thread. The quantized model only runs on the CPU.
 */
internal class PhoneModel(context: Context) : AutoCloseable {
  private val detector = ObjectDetector.createFromOptions(
    context,
    ObjectDetector.ObjectDetectorOptions.builder()
      .setBaseOptions(baseOptions(OBJECT_MODEL, Delegate.CPU))
      .setRunningMode(RunningMode.IMAGE)
      .setCategoryAllowlist(listOf(PHONE_LABEL))
      .setScoreThreshold(0.3f)
      .setMaxResults(3)
      .build()
  )

  fun detect(bitmap: Bitmap): List<Map<String, Any>> {
    val width = bitmap.width.toDouble()
    val height = bitmap.height.toDouble()
    return detector.detect(BitmapImageBuilder(bitmap).build()).detections().map { detection ->
      val box = detection.boundingBox()
      mapOf(
        "bbox" to doubleArrayOf(
          box.left / width,
          box.top / height,
          box.right / width,
          box.bottom / height
        ),
        "conf" to detection.categories().first().score().toDouble(),
        "class_id" to PHONE_CLASS_ID
      )
    }
  }

  override fun close() = detector.close()
}
