import type { YawnMetricOutput } from '@/types/metrics';
import { DwellTimer } from '../dwell-timer';
import { mouthAspectRatio } from '../features';
import type { Landmarks } from '../landmarks';
import { Smoother } from '../smoother';

const MAR_OPEN = 0.6;
const MAR_CLOSED = MAR_OPEN * 0.9;
const MIN_YAWN_MS = 500;

/** Yawns: the mouth staying wide open. A yawn is counted once the mouth closes. */
export class YawnMetric {
  private readonly smoother = new Smoother(0.7);
  private readonly open = new DwellTimer(MIN_YAWN_MS);
  private count = 0;

  update(landmarks: Landmarks | null, nowMs: number): YawnMetricOutput {
    const raw = landmarks && mouthAspectRatio(landmarks);
    const mar = raw === null ? null : this.smoother.update([raw], nowMs)[0];

    if (mar === null) {
      this.open.update(null, nowMs);
    } else {
      const isClosed = mar <= MAR_CLOSED;
      if (isClosed && this.open.reached) this.count += 1;
      this.open.update(mar >= MAR_OPEN ? true : isClosed ? false : null, nowMs);
    }

    return {
      mar,
      yawning: this.open.reached,
      yawn_sustained: this.open.progress,
      yawn_count: this.count,
    };
  }
}
