package expo.modules.driverinference

import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageFormat
import android.media.Image
import android.media.MediaCodec
import android.media.MediaCodecInfo.CodecCapabilities
import android.media.MediaCodecList
import android.media.MediaExtractor
import android.media.MediaFormat
import android.net.Uri
import android.os.SystemClock
import android.util.Log
import java.io.IOException
import kotlin.math.roundToInt

private const val UNSUPPORTED_MESSAGE = "This phone cannot read this video format"

private val SOFTWARE_PREFIXES = listOf("c2.android.", "OMX.google.")

private const val DEQUEUE_TIMEOUT_US = 10_000L

/** Gives up when the decoder produces nothing for this long. */
private const val STALL_TIMEOUT_MS = 10_000L

/** Decodes a video in order into upright frames of at most [maxWidth], at up to [fps]. */
internal class VideoDecoder(
  context: Context,
  uri: Uri,
  private val fps: Double,
  maxWidth: Int
) : AutoCloseable {
  class Frame(val bitmap: Bitmap, val timestampMs: Double)

  val durationMs: Double

  /** Size of the returned frames. */
  val width: Int
  val height: Int

  private val rotation: Int
  private val extractor = MediaExtractor()
  private val format: MediaFormat
  private var codec: MediaCodec
  private var usingSoftware = false
  private val bufferInfo = MediaCodec.BufferInfo()
  private var inputDone = false
  private var outputDone = false
  private var nextTimestampUs = 0.0
  private var lastTimestampUs = -1L

  init {
    try {
      extractor.setDataSource(context, uri, null)
      val track = (0 until extractor.trackCount).firstOrNull {
        extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("video/") == true
      } ?: throw IOException("The file has no video track")
      extractor.selectTrack(track)

      format = extractor.getTrackFormat(track)
      durationMs = format.longOr(MediaFormat.KEY_DURATION, 0) / 1000.0
      rotation = format.intOr(MediaFormat.KEY_ROTATION, 0)

      val sideways = rotation % 180 != 0
      val sourceWidth = format.getInteger(MediaFormat.KEY_WIDTH)
      val sourceHeight = format.getInteger(MediaFormat.KEY_HEIGHT)
      val uprightWidth = if (sideways) sourceHeight else sourceWidth
      val uprightHeight = if (sideways) sourceWidth else sourceHeight
      val scale = minOf(1.0, maxWidth.toDouble() / uprightWidth)
      width = (uprightWidth * scale).roundToInt()
      height = (uprightHeight * scale).roundToInt()

      // Match the whole format, since hardware decoders may not support 10-bit video.
      val decoderName = findDecoder() ?: throw IOException(UNSUPPORTED_MESSAGE)

      format.setInteger(MediaFormat.KEY_COLOR_FORMAT, CodecCapabilities.COLOR_FormatYUV420Flexible)
      // Frames are rotated here, so the decoder must not do it too.
      format.setInteger(MediaFormat.KEY_ROTATION, 0)
      codec = try {
        openCodec(decoderName)
      } catch (e: Exception) {
        Log.w("DriverInference", "Video decoder failed to open", e)
        openSoftwareCodec(e)
      }
    } catch (e: Throwable) {
      extractor.release()
      throw e
    }
  }

  /** Returns the next frame, or null at the end of the video. */
  fun next(): Frame? =
    try {
      decodeNext()
    } catch (e: Exception) {
      // Hardware decoders can fail on some formats, or when the phone is short on memory.
      Log.w("DriverInference", "Video decoder failed", e)
      // Codec messages mean nothing to users.
      if (usingSoftware) throw IOException(UNSUPPORTED_MESSAGE, e)
      codec.release()
      codec = openSoftwareCodec(e)
      // Start over. Frames that were already returned are skipped.
      extractor.seekTo(0, MediaExtractor.SEEK_TO_CLOSEST_SYNC)
      inputDone = false
      outputDone = false
      next()
    }

  private fun findDecoder(): String? {
    val codecs = MediaCodecList(MediaCodecList.REGULAR_CODECS)
    codecs.findDecoderForFormat(format)?.let { return it }
    if (!format.containsKey(MediaFormat.KEY_FRAME_RATE)) return null

    // Decoding slower than real time is fine here, so the frame rate does not matter.
    val frameRate = format.getInteger(MediaFormat.KEY_FRAME_RATE)
    format.setString(MediaFormat.KEY_FRAME_RATE, null)
    return codecs.findDecoderForFormat(format).also {
      format.setInteger(MediaFormat.KEY_FRAME_RATE, frameRate)
    }
  }

  private fun openCodec(name: String): MediaCodec {
    val codec = MediaCodec.createByCodecName(name)
    try {
      codec.configure(format, null, null, 0)
      codec.start()
      return codec
    } catch (e: Throwable) {
      codec.release()
      throw e
    }
  }

  private fun openSoftwareCodec(cause: Exception): MediaCodec {
    usingSoftware = true
    val mime = format.getString(MediaFormat.KEY_MIME)!!
    val name = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.firstOrNull { info ->
      !info.isEncoder && SOFTWARE_PREFIXES.any(info.name::startsWith) &&
        info.supportedTypes.any { it.equals(mime, ignoreCase = true) }
    }?.name ?: throw IOException(UNSUPPORTED_MESSAGE, cause)

    return try {
      openCodec(name)
    } catch (e: Exception) {
      throw IOException(UNSUPPORTED_MESSAGE, e)
    }
  }

  private fun decodeNext(): Frame? {
    var lastProgressMs = SystemClock.elapsedRealtime()
    while (!outputDone) {
      feedInput()

      val index = codec.dequeueOutputBuffer(bufferInfo, DEQUEUE_TIMEOUT_US)
      if (index < 0) {
        if (SystemClock.elapsedRealtime() - lastProgressMs > STALL_TIMEOUT_MS) {
          throw IOException("The video decoder stopped responding")
        }
        continue
      }
      lastProgressMs = SystemClock.elapsedRealtime()

      try {
        if (bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) outputDone = true
        val timestampUs = bufferInfo.presentationTimeUs
        if (bufferInfo.size == 0 || timestampUs < nextTimestampUs || timestampUs <= lastTimestampUs) {
          continue
        }


        val image = codec.getOutputImage(index)
          ?: throw IOException(UNSUPPORTED_MESSAGE)
        val bitmap = image.use(::toBitmap)
        lastTimestampUs = timestampUs
        val intervalUs = 1_000_000 / fps
        nextTimestampUs = maxOf(nextTimestampUs + intervalUs, timestampUs - intervalUs)
        return Frame(bitmap, timestampUs / 1000.0)
      } finally {
        codec.releaseOutputBuffer(index, false)
      }
    }
    return null
  }

  private fun feedInput() {
    while (!inputDone) {
      val index = codec.dequeueInputBuffer(0)
      if (index < 0) return
      val size = extractor.readSampleData(codec.getInputBuffer(index)!!, 0)
      if (size < 0) {
        codec.queueInputBuffer(index, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
        inputDone = true
      } else {
        codec.queueInputBuffer(index, 0, size, extractor.sampleTime, 0)
        extractor.advance()
      }
    }
  }

  /** Converts only the pixels needed for the output, scaling and rotating in the same pass. */
  private fun toBitmap(image: Image): Bitmap {
    val crop = image.cropRect
    // 10-bit samples take two bytes, with the most significant one second.
    val byteOffset = if (image.format == ImageFormat.YCBCR_P010) 1 else 0
    val planes = image.planes.map { Plane(it, byteOffset) }
    val (luma, blue, red) = planes

    // Source position for each output column and row, before rotation.
    val sideways = rotation % 180 != 0
    val columns = IntArray(width) {
      val length = if (sideways) crop.height() else crop.width()
      val position = ((it + 0.5) * length / width).toInt()
      if (rotation == 90 || rotation == 180) length - 1 - position else position
    }
    val rows = IntArray(height) {
      val length = if (sideways) crop.width() else crop.height()
      val position = ((it + 0.5) * length / height).toInt()
      if (rotation == 180 || rotation == 270) length - 1 - position else position
    }

    val pixels = IntArray(width * height)
    for (row in 0 until height) {
      for (column in 0 until width) {
        val x = crop.left + if (sideways) rows[row] else columns[column]
        val y = crop.top + if (sideways) columns[column] else rows[row]
        pixels[row * width + column] =
          yuvToArgb(luma[x, y], blue[x / 2, y / 2], red[x / 2, y / 2])
      }
    }
    return Bitmap.createBitmap(pixels, width, height, Bitmap.Config.ARGB_8888)
  }

  /** A plane copied out of the decoder, since single reads from its buffer are slow. */
  private class Plane(plane: Image.Plane, private val byteOffset: Int) {
    private val rowStride = plane.rowStride
    private val pixelStride = plane.pixelStride
    private val bytes = ByteArray(plane.buffer.remaining()).also { plane.buffer.get(it) }

    operator fun get(x: Int, y: Int) =
      bytes[y * rowStride + x * pixelStride + byteOffset].toInt() and 0xff
  }

  override fun close() {
    try {
      codec.release()
    } finally {
      extractor.release()
    }
  }
}

/** Limited-range BT.601, in fixed point. */
private fun yuvToArgb(y: Int, u: Int, v: Int): Int {
  val luma = 298 * (y - 16) + 128
  val red = ((luma + 409 * (v - 128)) shr 8).coerceIn(0, 255)
  val green = ((luma - 100 * (u - 128) - 208 * (v - 128)) shr 8).coerceIn(0, 255)
  val blue = ((luma + 516 * (u - 128)) shr 8).coerceIn(0, 255)
  return (0xff shl 24) or (red shl 16) or (green shl 8) or blue
}

private fun MediaFormat.intOr(key: String, default: Int) =
  if (containsKey(key)) getInteger(key) else default

private fun MediaFormat.longOr(key: String, default: Long) =
  if (containsKey(key)) getLong(key) else default
