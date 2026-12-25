import type { NativeVideoFrame, NativeVideoInfo } from '@/modules/driver-inference';
import type { ObjectDetection } from '@/types/inference';
import type { VideoFrameResult, VideoProcessingResponse } from '@/types/video';
import { formatTimestamp } from '@/utils/videoFormatter';
import { InferenceEngine } from './engine';

const FPS = 10;
export const MAX_VIDEO_MINUTES = 5;

/** The part of the native module that reads videos. */
export type VideoSource = {
  openVideo(uri: string, options: { fps?: number }): Promise<NativeVideoInfo>;
  nextVideoFrame(): Promise<NativeVideoFrame | null>;
  closeVideo(): Promise<void>;
};

const checkLength = (ms: number) => {
  if (ms > MAX_VIDEO_MINUTES * 60_000) {
    throw new Error(`Choose a video up to ${MAX_VIDEO_MINUTES} minutes long.`);
  }
};

/**
 * Analyzes a video on the phone with the same models and metrics as live monitoring.
 *
 * @param onProgress Receives the finished percentage, from 0 to 100.
 * @returns The same shape as the backend, or null if canceled.
 */
export const analyzeVideo = async (
  source: VideoSource,
  uri: string,
  { signal, onProgress }: { signal: AbortSignal; onProgress: (percent: number) => void }
): Promise<VideoProcessingResponse | null> => {
  try {
    const { durationMs, width, height } = await source.openVideo(uri, { fps: FPS });
    checkLength(durationMs);

    const engine = new InferenceEngine();
    const frames: VideoFrameResult[] = [];
    let detections: ObjectDetection[] | null = null;
    let lastTimestampMs = 0;

    while (!signal.aborted) {
      const frame = await source.nextVideoFrame();
      if (!frame) break;
      // Some videos do not state their duration.
      checkLength(frame.timestampMs);

      const { face_landmarks, metrics } = engine.process(frame);
      // Phones are detected on fewer frames, so keep the last boxes to avoid flicker.
      detections = frame.detections ?? detections;
      lastTimestampMs = frame.timestampMs;
      frames.push({
        timestamp: formatTimestamp(frame.timestampMs),
        face_landmarks,
        object_detections: detections?.length ? detections : null,
        metrics: metrics && { ...metrics },
      });
      if (durationMs > 0) {
        onProgress(Math.min(100, Math.round((frame.timestampMs / durationMs) * 100)));
      }
    }

    if (signal.aborted) return null;
    if (frames.length === 0) throw new Error('This video has no readable frames.');

    return {
      video_metadata: {
        duration_sec: (durationMs || lastTimestampMs) / 1000,
        total_frames_processed: frames.length,
        fps: FPS,
        resolution: { width, height },
      },
      frames,
    };
  } finally {
    await source.closeVideo();
  }
};
