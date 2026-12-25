/** Longest step between updates that still counts as continuous. */
const MAX_GAP_MS = 1000;

/** Absorbs rounding in frame timestamps. */
const TOLERANCE_MS = 1;

/** Measures how long a condition has lasted, independent of frame rate. */
export class DwellTimer {
  private elapsedMs = 0;
  private lastUpdateMs: number | null = null;

  constructor(private readonly durationMs: number) {}

  /**
   * @param condition true adds the time since the last update, false starts over, and null keeps
   *   the elapsed time when the condition is unknown.
   */
  update(condition: boolean | null, nowMs: number) {
    const step = this.lastUpdateMs === null ? 0 : Math.max(0, nowMs - this.lastUpdateMs);
    this.lastUpdateMs = nowMs;

    if (condition === false || step > MAX_GAP_MS) {
      this.elapsedMs = 0;
    } else if (condition) {
      this.elapsedMs += step;
    }
  }

  get reached() {
    return this.elapsedMs >= this.durationMs - TOLERANCE_MS;
  }

  /** Elapsed fraction of the duration, from 0 to 1. */
  get progress() {
    return this.reached ? 1 : this.elapsedMs / this.durationMs;
  }

  reset() {
    this.elapsedMs = 0;
  }
}
