/**
 * The state of a set of bodies, kept in flat typed arrays so the integrators
 * can work on them without allocating.
 *
 * Positions and velocities are stored as x0, y0, z0, x1, y1, z1, ... Every
 * body carries its gravitational parameter mu = G·m (au³/day²) and a radius
 * (au) used for collisions. A body with mu = 0 is a test particle: it feels
 * gravity but exerts none, which is how spacecraft and Trojan swarms are run.
 */

export type BodyKind = 'star' | 'planet' | 'moon' | 'probe';

export interface BodyMeta {
  /** Stable identifier that survives removals and merges. */
  readonly id: number;
  name: string;
  color: string;
  kind: BodyKind;
}

export interface BodyInit {
  name: string;
  color: string;
  kind: BodyKind;
  mu: number;
  radius: number;
  x: readonly [number, number, number];
  v: readonly [number, number, number];
}

export interface BodySnapshot extends BodyInit {
  id: number;
}

export class NBodySystem {
  n = 0;
  x = new Float64Array(0);
  v = new Float64Array(0);
  mu = new Float64Array(0);
  radius = new Float64Array(0);
  meta: BodyMeta[] = [];
  /** Bumped whenever bodies are added or removed, so integrators know to reset. */
  version = 0;
  private nextId = 1;

  static from(bodies: readonly BodyInit[]): NBodySystem {
    const s = new NBodySystem();
    for (const b of bodies) s.add(b);
    return s;
  }

  add(b: BodyInit, id?: number): number {
    if (!(b.mu >= 0) || !Number.isFinite(b.mu)) throw new RangeError(`mu must be finite and >= 0, got ${b.mu}`);
    if (!(b.radius >= 0) || !Number.isFinite(b.radius)) throw new RangeError(`radius must be finite and >= 0`);
    for (const c of [...b.x, ...b.v])
      if (!Number.isFinite(c)) throw new RangeError('position and velocity must be finite');
    const n = this.n + 1;
    this.x = grow(this.x, 3 * n);
    this.v = grow(this.v, 3 * n);
    this.mu = grow(this.mu, n);
    this.radius = grow(this.radius, n);
    const i = this.n;
    this.x.set(b.x, 3 * i);
    this.v.set(b.v, 3 * i);
    this.mu[i] = b.mu;
    this.radius[i] = b.radius;
    const useId = id ?? this.nextId;
    this.nextId = Math.max(this.nextId, useId + 1);
    this.meta.push({ id: useId, name: b.name, color: b.color, kind: b.kind });
    this.n = n;
    this.version++;
    return useId;
  }

  /** Removes the body at index i. Later bodies move down by one. */
  removeAt(i: number): void {
    if (i < 0 || i >= this.n) throw new RangeError(`no body at ${i}`);
    const n = this.n - 1;
    this.x.copyWithin(3 * i, 3 * (i + 1), 3 * this.n);
    this.v.copyWithin(3 * i, 3 * (i + 1), 3 * this.n);
    this.mu.copyWithin(i, i + 1, this.n);
    this.radius.copyWithin(i, i + 1, this.n);
    this.x = this.x.slice(0, 3 * n);
    this.v = this.v.slice(0, 3 * n);
    this.mu = this.mu.slice(0, n);
    this.radius = this.radius.slice(0, n);
    this.meta.splice(i, 1);
    this.n = n;
    this.version++;
  }

  /** Replaces every body with the given snapshots, keeping their ids (for undo). */
  replaceAll(bodies: readonly BodySnapshot[]): void {
    this.n = 0;
    this.x = new Float64Array(0);
    this.v = new Float64Array(0);
    this.mu = new Float64Array(0);
    this.radius = new Float64Array(0);
    this.meta = [];
    for (const b of bodies) this.add(b, b.id);
  }

  indexOf(id: number): number {
    return this.meta.findIndex((m) => m.id === id);
  }

  snapshot(i: number): BodySnapshot {
    const m = this.meta[i]!;
    return {
      id: m.id,
      name: m.name,
      color: m.color,
      kind: m.kind,
      mu: this.mu[i]!,
      radius: this.radius[i]!,
      x: [this.x[3 * i]!, this.x[3 * i + 1]!, this.x[3 * i + 2]!],
      v: [this.v[3 * i]!, this.v[3 * i + 1]!, this.v[3 * i + 2]!],
    };
  }

  snapshots(): BodySnapshot[] {
    return this.meta.map((_, i) => this.snapshot(i));
  }

  clone(): NBodySystem {
    const s = new NBodySystem();
    s.n = this.n;
    s.x = this.x.slice();
    s.v = this.v.slice();
    s.mu = this.mu.slice();
    s.radius = this.radius.slice();
    s.meta = this.meta.map((m) => ({ ...m }));
    s.nextId = this.nextId;
    s.version = this.version;
    return s;
  }

  totalMu(): number {
    let m = 0;
    for (let i = 0; i < this.n; i++) m += this.mu[i]!;
    return m;
  }

  /** Shifts every body so the centre of mass sits at the origin and is at rest. */
  moveToCentreOfMass(): void {
    const m = this.totalMu();
    if (m === 0) return;
    for (let k = 0; k < 3; k++) {
      let px = 0;
      let pv = 0;
      for (let i = 0; i < this.n; i++) {
        px += this.mu[i]! * this.x[3 * i + k]!;
        pv += this.mu[i]! * this.v[3 * i + k]!;
      }
      px /= m;
      pv /= m;
      for (let i = 0; i < this.n; i++) {
        this.x[3 * i + k] = this.x[3 * i + k]! - px;
        this.v[3 * i + k] = this.v[3 * i + k]! - pv;
      }
    }
  }
}

function grow(a: Float64Array, size: number): Float64Array<ArrayBuffer> {
  const b = new Float64Array(size);
  b.set(a.subarray(0, Math.min(a.length, size)));
  return b;
}
