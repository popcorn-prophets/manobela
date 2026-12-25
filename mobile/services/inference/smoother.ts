/** Frame rate the alpha values were tuned at. */
const TUNED_FPS = 15;

/**
 * Exponential moving average that smooths by the same amount per second at any frame rate. After
 * a long gap the old value no longer counts.
 */
export class Smoother {
  private last: { values: readonly number[]; atMs: number } | null = null;

  /** @param alpha Weight of a new value at 15 fps, in (0, 1]. */
  constructor(private readonly alpha: number) {}

  update<T extends readonly number[]>(values: T, nowMs: number): T {
    const last = this.last;
    let result = values;
    if (last && last.values.length === values.length) {
      const frames = (Math.max(0, nowMs - last.atMs) / 1000) * TUNED_FPS;
      const alpha = 1 - Math.pow(1 - this.alpha, frames);
      result = values.map(
        (value, i) => alpha * value + (1 - alpha) * last.values[i]
      ) as unknown as T;
    }
    this.last = { values: result, atMs: nowMs };
    return result;
  }

  reset() {
    this.last = null;
  }
}
