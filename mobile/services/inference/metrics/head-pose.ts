import type { HeadPoseMetricOutput } from '@/types/metrics';
import { DwellTimer } from '../dwell-timer';
import { headAngles, type HeadAngles } from '../features';
import type { Landmarks } from '../landmarks';

const YAW_LIMIT = 45;
const PITCH_LIMIT = 20;
const ROLL_LIMIT = 25;

const MIN_DEVIATION_MS = 500;
const CALIBRATION_MS = 1000;
const MISSING_RESET_MS = 3000;

/**
 * Alerts when the head turns away from its neutral pose. The neutral pose is averaged over the
 * first second, so the phone does not have to face the driver straight on.
 */
export class HeadPoseMetric {
  private readonly yaw = new DwellTimer(MIN_DEVIATION_MS);
  private readonly pitch = new DwellTimer(MIN_DEVIATION_MS);
  private readonly roll = new DwellTimer(MIN_DEVIATION_MS);
  private readonly calibration = new DwellTimer(CALIBRATION_MS);
  private readonly missing = new DwellTimer(MISSING_RESET_MS);

  private baseline: HeadAngles | null = null;
  private samples: HeadAngles[] = [];

  update(landmarks: Landmarks | null, nowMs: number): HeadPoseMetricOutput {
    this.missing.update(landmarks === null, nowMs);

    if (!landmarks) {
      // Keep the timers in step so the time without a face is not counted later.
      for (const timer of [this.yaw, this.pitch, this.roll, this.calibration]) {
        timer.update(null, nowMs);
      }
      if (this.missing.reached) this.recalibrate();
      return this.output(null, null);
    }

    const angles = headAngles(landmarks);
    if (!this.baseline) this.calibrate(angles, nowMs);

    const relative = this.baseline && {
      yaw: angles.yaw - this.baseline.yaw,
      pitch: angles.pitch - this.baseline.pitch,
      roll: angles.roll - this.baseline.roll,
    };
    this.yaw.update(relative !== null && Math.abs(relative.yaw) > YAW_LIMIT, nowMs);
    this.pitch.update(relative !== null && Math.abs(relative.pitch) > PITCH_LIMIT, nowMs);
    this.roll.update(relative !== null && Math.abs(relative.roll) > ROLL_LIMIT, nowMs);

    return this.output(angles, relative);
  }

  /** Forgets the neutral pose and measures it again. */
  recalibrate() {
    for (const timer of [this.yaw, this.pitch, this.roll, this.calibration, this.missing]) {
      timer.reset();
    }
    this.baseline = null;
    this.samples = [];
  }

  private calibrate(angles: HeadAngles, nowMs: number) {
    this.samples.push(angles);
    this.calibration.update(true, nowMs);
    if (!this.calibration.reached) return;

    const mean = (key: keyof HeadAngles) =>
      this.samples.reduce((sum, sample) => sum + sample[key], 0) / this.samples.length;
    this.baseline = { yaw: mean('yaw'), pitch: mean('pitch'), roll: mean('roll') };
    this.samples = [];
  }

  private output(angles: HeadAngles | null, relative: HeadAngles | null): HeadPoseMetricOutput {
    return {
      yaw: angles?.yaw ?? null,
      pitch: angles?.pitch ?? null,
      roll: angles?.roll ?? null,
      yaw_rel: relative?.yaw ?? null,
      pitch_rel: relative?.pitch ?? null,
      roll_rel: relative?.roll ?? null,
      yaw_alert: this.yaw.reached,
      pitch_alert: this.pitch.reached,
      roll_alert: this.roll.reached,
      calibrating: this.baseline === null,
      head_pose_sustained: Math.max(this.yaw.progress, this.pitch.progress, this.roll.progress),
    };
  }
}
