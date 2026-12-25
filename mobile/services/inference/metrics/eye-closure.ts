import type { EyeClosureMetricOutput } from '@/types/metrics';
import { DwellTimer } from '../dwell-timer';
import { averageEar } from '../features';
import type { Landmarks } from '../landmarks';
import { Smoother } from '../smoother';

const EAR_OPEN = 0.14;
/** Below this the eyes are closed. Between the two thresholds the state is kept. */
export const EAR_CLOSED = EAR_OPEN * 0.9;

const MIN_CLOSED_MS = 300;
const PERCLOS_WINDOW_MS = 10_000;
const PERCLOS_ALERT = 0.4;

/** Eye closure from EAR, and PERCLOS: the share of recent frames with closed eyes. */
export class EyeClosureMetric {
  private readonly smoother = new Smoother(0.6);
  private readonly closed = new DwellTimer(MIN_CLOSED_MS);
  private history: { atMs: number; closed: boolean }[] = [];

  update(landmarks: Landmarks | null, nowMs: number): EyeClosureMetricOutput {
    let ear: number | null = null;

    if (landmarks) {
      [ear] = this.smoother.update([averageEar(landmarks)], nowMs);
      const isClosed = ear <= EAR_CLOSED;
      this.closed.update(isClosed ? true : ear >= EAR_OPEN ? false : null, nowMs);

      this.history.push({ atMs: nowMs, closed: isClosed });
      const firstRecent = this.history.findIndex(({ atMs }) => atMs > nowMs - PERCLOS_WINDOW_MS);
      this.history.splice(0, firstRecent);
    } else {
      this.closed.update(null, nowMs);
    }

    const perclos =
      this.history.length === 0
        ? 0
        : this.history.filter((sample) => sample.closed).length / this.history.length;

    return {
      ear,
      eye_closed: this.closed.reached,
      eye_closed_sustained: this.closed.progress,
      perclos,
      perclos_alert: perclos >= PERCLOS_ALERT,
    };
  }
}
