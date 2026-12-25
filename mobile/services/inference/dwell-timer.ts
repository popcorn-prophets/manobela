/** Longest step between updates that still counts as continuous. */
const MAX_GAP_MS = 1000;

/** Most time the first update of a condition can add, which is one frame at 15 fps. */
const MAX_FIRST_STEP_MS = 1000 / 15;

/** Absorbs rounding in frame timestamps. */
const TOLERANCE_MS = 1;

/** Measures how long a condition has lasted, independent of frame rate. */
export class DwellTimer {
  private elapsedMs = 0;
  /** Whether the condition has been seen since the timer last started over. */
  private started = false;
  private lastUpdateMs: number | null = null;

  constructor(
    private readonly durationMs: number,
    private readonly maxGapMs = MAX_GAP_MS
  ) {}

  /**
   * @param condition true adds the time since the last update, false starts over, and null keeps
   *   the elapsed time when the condition is unknown.
   */
  update(condition: boolean | null, nowMs: number) {
    const step = this.lastUpdateMs === null ? 0 : Math.max(0, nowMs - this.lastUpdateMs);
    this.lastUpdateMs = nowMs;

    if (condition === false || step > this.maxGapMs) {
      this.elapsedMs = 0;
      this.started = condition === true;
    } else if (condition) {
      // The condition may have started at any point since the last update, so one observation
      // after a stall must not count as the whole stall.
      this.elapsedMs += this.started ? step : Math.min(step, MAX_FIRST_STEP_MS);
      this.started = true;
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
    this.started = false;
    this.lastUpdateMs = null;
  }
}
