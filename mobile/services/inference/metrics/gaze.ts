import type { GazeMetricOutput } from '@/types/metrics';
import { DwellTimer } from '../dwell-timer';
import { averageEar, leftGazeRatio, rightGazeRatio, type GazeRatio } from '../features';
import type { Landmarks } from '../landmarks';
import { Smoother } from '../smoother';
import { EAR_CLOSED } from './eye-closure';

const MIN_RATIO = 0.35;
const MAX_RATIO = 0.65;
const MIN_AWAY_MS = 500;

const isOnRoad = (ratio: GazeRatio) =>
  ratio.every((value) => value >= MIN_RATIO && value <= MAX_RATIO);

/** Alerts when either eye looks away from the road for too long. */
export class GazeMetric {
  private readonly leftSmoother = new Smoother(0.4);
  private readonly rightSmoother = new Smoother(0.4);
  private readonly away = new DwellTimer(MIN_AWAY_MS);

  update(landmarks: Landmarks | null, nowMs: number): GazeMetricOutput {
    this.away.update(landmarks && this.isLookingAway(landmarks, nowMs), nowMs);
    return { gaze_alert: this.away.reached, gaze_sustained: this.away.progress };
  }

  private isLookingAway(landmarks: Landmarks, nowMs: number) {
    // The iris is unreliable behind closed lids, and eye closure has its own alert.
    if (averageEar(landmarks) <= EAR_CLOSED) return false;

    const left = leftGazeRatio(landmarks);
    const right = rightGazeRatio(landmarks);
    const ratios = [
      left && this.leftSmoother.update(left, nowMs),
      right && this.rightSmoother.update(right, nowMs),
    ];
    return ratios.some((ratio) => ratio !== null && !isOnRoad(ratio));
  }
}
