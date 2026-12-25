import type { InferenceData, ObjectDetection } from '@/types/inference';
import { DwellTimer } from './dwell-timer';
import { getEssentialLandmarks, toReferenceAspect, type Landmarks } from './landmarks';
import { EyeClosureMetric } from './metrics/eye-closure';
import { GazeMetric } from './metrics/gaze';
import { HeadPoseMetric } from './metrics/head-pose';
import { PhoneUsageMetric } from './metrics/phone-usage';
import { YawnMetric } from './metrics/yawn';
import { Smoother } from './smoother';

const MIN_FACE_MISSING_MS = 500;

export type FrameInput = {
  /** Frame time in ms. Must not decrease within a session. */
  timestampMs: number;
  width: number;
  height: number;
  /** All landmarks, normalized and unmirrored. Null without a face. */
  landmarks: Landmarks | null;
  /** Null when the detector has no new result, empty when it found nothing. */
  detections: ObjectDetection[] | null;
};

/**
 * Turns raw model output into the metrics and overlay data the app shows. Holds the state of one
 * session or video, so create a new one for each.
 */
export class InferenceEngine {
  private readonly overlaySmoother = new Smoother(0.8);
  private readonly faceMissing = new DwellTimer(MIN_FACE_MISSING_MS);
  private readonly eyeClosure = new EyeClosureMetric();
  private readonly yawn = new YawnMetric();
  private readonly headPose = new HeadPoseMetric();
  private readonly gaze = new GazeMetric();
  private readonly phoneUsage: PhoneUsageMetric;

  constructor(options: { maxMissedPhoneMs?: number } = {}) {
    this.phoneUsage = new PhoneUsageMetric(options.maxMissedPhoneMs);
  }

  process(frame: FrameInput): InferenceData {
    const { timestampMs: now, width, height, detections } = frame;
    const landmarks = frame.landmarks?.length ? frame.landmarks : null;
    const measured = landmarks && toReferenceAspect(landmarks, width, height);

    this.faceMissing.update(landmarks === null, now);

    return {
      timestamp: new Date(now).toISOString(),
      resolution: { width, height },
      face_landmarks:
        landmarks && this.overlaySmoother.update(getEssentialLandmarks(landmarks), now),
      object_detections: detections,
      metrics: {
        face_missing: this.faceMissing.reached,
        eye_closure: this.eyeClosure.update(measured, now),
        yawn: this.yawn.update(measured, now),
        head_pose: this.headPose.update(measured, now),
        gaze: this.gaze.update(measured, now),
        phone_usage: this.phoneUsage.update(detections, now),
      },
    };
  }

  recalibrateHeadPose() {
    this.headPose.recalibrate();
  }
}
