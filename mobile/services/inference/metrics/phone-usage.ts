import type { ObjectDetection } from '@/types/inference';
import type { PhoneUsageMetricOutput } from '@/types/metrics';
import { DwellTimer } from '../dwell-timer';

const PHONE_CLASS_ID = 67;
const MIN_CONFIDENCE = 0.5;
const MIN_USAGE_MS = 500;

/** Long enough to ride out one missed detection at 3 fps. */
const MAX_MISSED_MS = 700;

/** The detector can drop below 1 fps on a slow phone. */
const MAX_GAP_MS = 2000;

/** Alerts when a phone stays in view, ignoring short detection dropouts. */
export class PhoneUsageMetric {
  private readonly usage = new DwellTimer(MIN_USAGE_MS, MAX_GAP_MS);
  private readonly missed: DwellTimer;

  constructor(maxMissedMs = MAX_MISSED_MS) {
    this.missed = new DwellTimer(maxMissedMs, MAX_GAP_MS);
  }

  /** @param detections null when the detector has no new result for this frame. */
  update(detections: readonly ObjectDetection[] | null, nowMs: number): PhoneUsageMetricOutput {
    if (detections) {
      const found = detections.some(
        ({ class_id, conf }) => class_id === PHONE_CLASS_ID && conf >= MIN_CONFIDENCE
      );
      this.missed.update(!found, nowMs);
      this.usage.update(found ? true : this.missed.reached ? false : null, nowMs);
    }

    return {
      phone_usage: this.usage.reached,
      phone_usage_sustained: this.usage.progress,
    };
  }
}
