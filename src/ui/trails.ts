/**
 * Trails: the recent positions of every body, sampled at the same moments,
 * so a trail can be drawn relative to any other body (in the follow and
 * rotating frames) by subtracting that body's own sample.
 */

export class Trails {
  /** Sample times (days). */
  readonly t: Float64Array;
  private readonly series = new Map<number, Float64Array>();
  /** Number of samples stored (≤ capacity). */
  count = 0;
  /** Index of the oldest sample. */
  start = 0;

  constructor(readonly capacity: number) {
    this.t = new Float64Array(capacity);
  }

  clear(): void {
    this.count = 0;
    this.start = 0;
    this.series.clear();
  }

  /** Records the current positions of all bodies (ids[i] at x[3i..3i+2]). */
  record(t: number, ids: readonly number[], x: Float64Array): void {
    const slot = (this.start + this.count) % this.capacity;
    if (this.count < this.capacity) this.count++;
    else this.start = (this.start + 1) % this.capacity;
    this.t[slot] = t;
    const seen = new Set<number>();
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i]!;
      seen.add(id);
      let s = this.series.get(id);
      if (!s) {
        s = new Float64Array(3 * this.capacity).fill(NaN);
        this.series.set(id, s);
      }
      s[3 * slot] = x[3 * i]!;
      s[3 * slot + 1] = x[3 * i + 1]!;
      s[3 * slot + 2] = x[3 * i + 2]!;
    }
    // Bodies that are gone: mark the slot empty, and drop them once their trail has aged out.
    for (const [id, s] of this.series) {
      if (seen.has(id)) continue;
      s[3 * slot] = NaN;
      s[3 * slot + 1] = NaN;
      s[3 * slot + 2] = NaN;
      if (this.count === this.capacity && this.isEmpty(s)) this.series.delete(id);
    }
  }

  private isEmpty(s: Float64Array): boolean {
    for (let k = 0; k < s.length; k += 3) if (!Number.isNaN(s[k])) return false;
    return true;
  }

  /** The k-th oldest sample of body id (k = 0 .. count − 1), or null if it has none. */
  get(id: number, k: number, out: [number, number, number]): boolean {
    const s = this.series.get(id);
    if (!s) return false;
    const slot = (this.start + k) % this.capacity;
    const x = s[3 * slot]!;
    if (Number.isNaN(x)) return false;
    out[0] = x;
    out[1] = s[3 * slot + 1]!;
    out[2] = s[3 * slot + 2]!;
    return true;
  }

  time(k: number): number {
    return this.t[(this.start + k) % this.capacity]!;
  }

  has(id: number): boolean {
    return this.series.has(id);
  }
}
