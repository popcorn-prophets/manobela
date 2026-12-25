import type { ObjectDetection } from '@/types/inference';
import type { MetricsOutput } from '@/types/metrics';
import type { FrameInput } from '../engine';

/** Landmark positions by index, as written by backend/scripts/export_metric_fixtures.py. */
export type Pose = Record<string, number[]>;

export const expandPose = (pose: Pose): number[] => {
  const landmarks = new Array<number>(478 * 2).fill(0);
  for (const [index, [x, y]] of Object.entries(pose)) {
    landmarks[Number(index) * 2] = x;
    landmarks[Number(index) * 2 + 1] = y;
  }
  return landmarks;
};

export const phone = (conf: number): ObjectDetection => ({
  bbox: [0, 0, 1, 1],
  conf,
  class_id: 67,
});

export const frame = (timestampMs: number, input: Partial<FrameInput> = {}): FrameInput => ({
  timestampMs,
  width: 320,
  height: 480,
  landmarks: null,
  detections: [],
  ...input,
});

export const flags = (metrics: MetricsOutput): Record<string, boolean | number> => ({
  face_missing: metrics.face_missing,
  eye_closed: metrics.eye_closure.eye_closed,
  perclos_alert: metrics.eye_closure.perclos_alert,
  yawning: metrics.yawn.yawning,
  yawn_count: metrics.yawn.yawn_count,
  yaw_alert: metrics.head_pose.yaw_alert,
  pitch_alert: metrics.head_pose.pitch_alert,
  roll_alert: metrics.head_pose.roll_alert,
  calibrating: metrics.head_pose.calibrating ?? false,
  gaze_alert: metrics.gaze.gaze_alert,
  phone_usage: metrics.phone_usage.phone_usage,
});
