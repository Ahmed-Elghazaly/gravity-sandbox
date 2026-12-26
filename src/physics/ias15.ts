/**
 * IAS15: a 15th-order adaptive integrator with Gauss–Radau spacings.
 *
 * An independent implementation of the method described by
 * H. Rein and D. S. Spiegel, "IAS15: a fast, adaptive, high-order integrator
 * for gravitational dynamics, accurate to machine precision over a billion
 * orbits", MNRAS 446, 1424 (2015), which builds on E. Everhart's RADAU
 * (1985), with the step-size criterion of Pham, Rein & Spiegel,
 * "Solar System integrations with IAS15" (Open Journal of Astrophysics, 2024).
 *
 * Over one step of length Δt the acceleration is written as a polynomial in
 * the step fraction h ∈ [0, 1]:
 *
 *   a(h) = a₀ + b₀ h + b₁ h² + … + b₆ h⁷
 *
 * and integrated twice in closed form for the velocity and position. The
 * coefficients come from accelerations evaluated at the seven Gauss–Radau
 * nodes, refined by predictor–corrector iteration until they stop changing
 * at the level of double precision. The step size is then chosen so the
 * neglected eighth-order term is below machine precision, and steps that
 * turn out too long are rejected and retried. Positions and velocities are
 * summed with Kahan compensation, so round-off grows like a random walk
 * (Brouwer's law) instead of linearly.
 */

import type { ForceModel } from './forces';
import { accelerations } from './forces';

/**
 * The Gauss–Radau nodes on [0, 1], with the fixed node 0 first: the roots of
 * P₇(2h − 1) + P₈(2h − 1), where P_n are Legendre polynomials (checked in the
 * tests). To 30 digits: 0.0562625605369221464656521910318,
 * 0.180240691736892364987579942780, 0.352624717113169637373907769648,
 * 0.547153626330555383001448554766, 0.734210177215410531523210605558,
 * 0.885320946839095768090359771030, 0.977520613561287501891174488626.
 */
export const RADAU_NODES: readonly number[] = [
  0, 0.05626256053692215, 0.18024069173689236, 0.3526247171131696, 0.5471536263305554, 0.7342101772154105,
  0.8853209468390958, 0.9775206135612875,
];

/**
 * NEWTON[n][j] is the coefficient of h^(j+1) in h·∏_{m=1}^{n−1}(h − h_m),
 * the n-th Newton basis polynomial. With the divided differences g_n the
 * acceleration is a₀ + Σ g_n·NEWTON_n(h), so b_j = Σ_n NEWTON[n][j]·g_n.
 */
export const NEWTON: readonly (readonly number[])[] = (() => {
  const rows: number[][] = [[]];
  for (let n = 1; n <= 7; n++) {
    // Start from the polynomial h (coefficients of h^1..h^n stored at 0..n-1).
    let poly = [1];
    for (let m = 1; m < n; m++) {
      const hm = RADAU_NODES[m]!;
      const next = new Array<number>(poly.length + 1).fill(0);
      for (let j = 0; j < poly.length; j++) {
        next[j + 1]! += poly[j]!;
        next[j]! -= hm * poly[j]!;
      }
      poly = next;
    }
    rows.push(poly);
  }
  return rows;
})();

/** Default precision parameter, as recommended by Rein & Spiegel. */
export const IAS15_EPSILON = 1e-9;
/** A step is rejected if the new step is shorter than this fraction of it. */
const SAFETY = 0.25;
const MAX_ITERATIONS = 12;
/** 7! — the criterion compares the eighth-order term with ε·7!. */
const FACTORIAL7 = 5040;

export interface Ias15Stats {
  steps: number;
  rejected: number;
  iterations: number;
  /** Steps where the predictor–corrector loop hit its limit without converging. */
  unconverged: number;
}

export class Ias15 {
  /** The next step to try (negative to integrate backwards). */
  dt: number;
  /** The last step that was completed. */
  dtDone = 0;
  epsilon = IAS15_EPSILON;
  /** Smallest step allowed before giving up shrinking (relative to |dt| at start is meaningless, so absolute). */
  minDt = 0;
  readonly stats: Ias15Stats = { steps: 0, rejected: 0, iterations: 0, unconverged: 0 };

  private n = -1;
  private x0 = new Float64Array(0);
  private v0 = new Float64Array(0);
  private a0 = new Float64Array(0);
  private xs = new Float64Array(0);
  private vs = new Float64Array(0);
  private as = new Float64Array(0);
  private csx = new Float64Array(0);
  private csv = new Float64Array(0);
  /** b[j] and g[j] (j = 0..6), each with 3n components. */
  private b: Float64Array[] = [];
  private g: Float64Array[] = [];

  constructor(dt: number) {
    if (!(dt !== 0 && Number.isFinite(dt))) throw new RangeError('IAS15 needs a finite, nonzero first step');
    this.dt = dt;
  }

  /** Forgets the acceleration history, e.g. after bodies were added, removed or moved. */
  reset(): void {
    this.n = -1;
  }

  private allocate(n: number): void {
    const len = 3 * n;
    const mk = () => new Float64Array(len);
    this.x0 = mk();
    this.v0 = mk();
    this.a0 = mk();
    this.xs = mk();
    this.vs = mk();
    this.as = mk();
    this.csx = mk();
    this.csv = mk();
    this.b = Array.from({ length: 7 }, mk);
    this.g = Array.from({ length: 7 }, mk);
    this.n = n;
    this.dtDone = 0;
  }

  /**
   * Takes one step, retrying with shorter steps until one is accepted.
   * Returns the length of the step taken. x and v are updated in place.
   */
  step(n: number, x: Float64Array, v: Float64Array, mu: Float64Array, model: ForceModel): number {
    if (n !== this.n) this.allocate(n);
    for (;;) {
      const done = this.tryStep(n, x, v, mu, model);
      if (done !== 0) return done;
    }
  }

  private tryStep(n: number, x: Float64Array, v: Float64Array, mu: Float64Array, model: ForceModel): number {
    const len = 3 * n;
    const { x0, v0, a0, xs, vs, as, b, g, csx, csv } = this;
    const velocityDependent = model.grSource >= 0;
    const dt = this.dt;
    x0.set(x.subarray(0, len));
    v0.set(v.subarray(0, len));
    accelerations(n, x0, v0, mu, model, a0);

    // Divided differences consistent with the predicted b: g = N⁻¹ b.
    gFromB(b, g, len);

    let errorLast = 2;
    let error = 1;
    let iterations = 0;
    for (;;) {
      if (error < 1e-16) break;
      if (iterations > 2 && errorLast <= error) break; // stopped improving: round-off floor
      if (iterations >= MAX_ITERATIONS) {
        this.stats.unconverged++;
        break;
      }
      errorLast = error;
      iterations++;
      let maxDb6 = 0;
      let maxA = 0;
      for (let s = 1; s <= 7; s++) {
        const h = RADAU_NODES[s]!;
        predict(len, h, dt, x0, v0, a0, b, xs, velocityDependent ? vs : null);
        accelerations(n, xs, vs, mu, model, as);
        const row = NEWTON[s]!;
        const gs = g[s - 1]!;
        for (let k = 0; k < len; k++) {
          // Newton divided difference for node s from the values at nodes 0..s.
          let d = (as[k]! - a0[k]!) / h;
          for (let m = 1; m < s; m++) d = (d - g[m - 1]![k]!) / (h - RADAU_NODES[m]!);
          const delta = d - gs[k]!;
          gs[k] = d;
          for (let j = 0; j < s; j++) b[j]![k] = b[j]![k]! + row[j]! * delta;
          if (s === 7) {
            const db6 = Math.abs(delta); // NEWTON[7][6] = 1
            if (db6 > maxDb6) maxDb6 = db6;
            const aa = Math.abs(as[k]!);
            if (aa > maxA) maxA = aa;
          }
        }
      }
      error = maxA > 0 ? maxDb6 / maxA : 0;
    }
    this.stats.iterations += iterations;

    const dtNew = this.nextStep(n, dt);
    if (Math.abs(dtNew) < SAFETY * Math.abs(dt) && Math.abs(dtNew) > this.minDt) {
      // Too long: shrink and retry. The polynomial just found, rescaled to the
      // shorter step, is the best guess for the retry.
      const q = dtNew / dt;
      let qp = q;
      for (let j = 0; j < 7; j++) {
        const bj = b[j]!;
        for (let k = 0; k < len; k++) bj[k] = bj[k]! * qp;
        qp *= q;
      }
      this.dt = dtNew;
      this.stats.rejected++;
      return 0;
    }

    // Accept: advance to h = 1 with compensated summation.
    const [b0, b1, b2, b3, b4, b5, b6] = b as [
      Float64Array,
      Float64Array,
      Float64Array,
      Float64Array,
      Float64Array,
      Float64Array,
      Float64Array,
    ];
    const dt2 = dt * dt;
    for (let k = 0; k < len; k++) {
      const dx =
        dt * v0[k]! +
        dt2 *
          (a0[k]! / 2 + b0[k]! / 6 + b1[k]! / 12 + b2[k]! / 20 + b3[k]! / 30 + b4[k]! / 42 + b5[k]! / 56 + b6[k]! / 72);
      const dv =
        dt * (a0[k]! + b0[k]! / 2 + b1[k]! / 3 + b2[k]! / 4 + b3[k]! / 5 + b4[k]! / 6 + b5[k]! / 7 + b6[k]! / 8);
      // Kahan summation: csx/csv carry the bits lost in earlier additions.
      const yx = dx - csx[k]!;
      const tx = x0[k]! + yx;
      csx[k] = tx - x0[k]! - yx;
      x[k] = tx;
      const yv = dv - csv[k]!;
      const tv = v0[k]! + yv;
      csv[k] = tv - v0[k]! - yv;
      v[k] = tv;
    }

    let next = dtNew;
    if (Math.abs(next) > Math.abs(dt) / SAFETY) next = dt / SAFETY;
    this.predictNext(len, next / dt);
    this.dtDone = dt;
    this.dt = next;
    this.stats.steps++;
    return dt;
  }

  /**
   * The step-size criterion of Pham, Rein & Spiegel (2024): for every body,
   * a timescale from the acceleration and its first two derivatives at the
   * end of the step; the shortest one sets the next step.
   */
  private nextStep(n: number, dt: number): number {
    const { a0, b } = this;
    let minT2 = Infinity;
    for (let i = 0; i < n; i++) {
      let a0i = 0;
      let y2 = 0;
      let y3 = 0;
      let y4 = 0;
      for (let c = 0; c < 3; c++) {
        const k = 3 * i + c;
        a0i += a0[k]! * a0[k]!;
        const bk0 = b[0]![k]!;
        const bk1 = b[1]![k]!;
        const bk2 = b[2]![k]!;
        const bk3 = b[3]![k]!;
        const bk4 = b[4]![k]!;
        const bk5 = b[5]![k]!;
        const bk6 = b[6]![k]!;
        const a = a0[k]! + bk0 + bk1 + bk2 + bk3 + bk4 + bk5 + bk6;
        const da = bk0 + 2 * bk1 + 3 * bk2 + 4 * bk3 + 5 * bk4 + 6 * bk5 + 7 * bk6;
        const dda = 2 * bk1 + 6 * bk2 + 12 * bk3 + 20 * bk4 + 30 * bk5 + 42 * bk6;
        y2 += a * a;
        y3 += da * da;
        y4 += dda * dda;
      }
      // Bodies feeling no force at the start of the step (an isolated body,
      // or one exactly balanced between two others) say nothing about the
      // timescale and are skipped.
      if (!(a0i > 0) || !Number.isFinite(a0i)) continue;
      const t2 = (2 * y2) / (y3 + Math.sqrt(y4 * y2));
      if (t2 > 0 && Number.isFinite(t2) && t2 < minT2) minT2 = t2;
    }
    if (!Number.isFinite(minT2)) return dt / SAFETY;
    return Math.sqrt(minT2) * dt * Math.pow(this.epsilon * FACTORIAL7, 1 / 7);
  }

  /**
   * Predicts the polynomial for the next step, of length q·Δt, by
   * re-expanding this step's polynomial about its end (Everhart 1985). A
   * better guess only saves predictor–corrector iterations; the converged
   * result does not depend on it.
   */
  private predictNext(len: number, q: number): void {
    const { b } = this;
    const q2 = q * q;
    const q3 = q2 * q;
    const q4 = q2 * q2;
    const q5 = q2 * q3;
    const q6 = q3 * q3;
    const q7 = q3 * q4;
    for (let k = 0; k < len; k++) {
      const b0 = b[0]![k]!;
      const b1 = b[1]![k]!;
      const b2 = b[2]![k]!;
      const b3 = b[3]![k]!;
      const b4 = b[4]![k]!;
      const b5 = b[5]![k]!;
      const b6 = b[6]![k]!;
      // Coefficient of h'^(m+1) in a(1 + q h') − a(1): q^(m+1)·Σ_{j≥m} C(j+1, m+1)·b_j.
      const p0 = q * (b0 + 2 * b1 + 3 * b2 + 4 * b3 + 5 * b4 + 6 * b5 + 7 * b6);
      const p1 = q2 * (b1 + 3 * b2 + 6 * b3 + 10 * b4 + 15 * b5 + 21 * b6);
      const p2 = q3 * (b2 + 4 * b3 + 10 * b4 + 20 * b5 + 35 * b6);
      const p3 = q4 * (b3 + 5 * b4 + 15 * b5 + 35 * b6);
      const p4 = q5 * (b4 + 6 * b5 + 21 * b6);
      const p5 = q6 * (b5 + 7 * b6);
      const p6 = q7 * b6;
      b[0]![k] = p0;
      b[1]![k] = p1;
      b[2]![k] = p2;
      b[3]![k] = p3;
      b[4]![k] = p4;
      b[5]![k] = p5;
      b[6]![k] = p6;
    }
  }
}

/**
 * Position (and, for velocity-dependent forces, velocity) at step fraction h
 * from the current polynomial.
 */
function predict(
  len: number,
  h: number,
  dt: number,
  x0: Float64Array,
  v0: Float64Array,
  a0: Float64Array,
  b: Float64Array[],
  xs: Float64Array,
  vs: Float64Array | null,
): void {
  const b0 = b[0]!;
  const b1 = b[1]!;
  const b2 = b[2]!;
  const b3 = b[3]!;
  const b4 = b[4]!;
  const b5 = b[5]!;
  const b6 = b[6]!;
  const dth = dt * h;
  for (let k = 0; k < len; k++) {
    // x(h) = x0 + Δt h v0 + (Δt h)² [a0/2 + Σ b_j h^(j+1) / ((j+2)(j+3))]
    xs[k] =
      x0[k]! +
      dth *
        (v0[k]! +
          dth *
            (a0[k]! / 2 +
              h *
                (b0[k]! / 6 +
                  h *
                    (b1[k]! / 12 +
                      h *
                        (b2[k]! / 20 +
                          h * (b3[k]! / 30 + h * (b4[k]! / 42 + h * (b5[k]! / 56 + (h * b6[k]!) / 72))))))));
  }
  if (vs === null) return;
  for (let k = 0; k < len; k++) {
    // v(h) = v0 + Δt h [a0 + Σ b_j h^(j+1) / (j+2)]
    vs[k] =
      v0[k]! +
      dth *
        (a0[k]! +
          h *
            (b0[k]! / 2 +
              h *
                (b1[k]! / 3 +
                  h * (b2[k]! / 4 + h * (b3[k]! / 5 + h * (b4[k]! / 6 + h * (b5[k]! / 7 + (h * b6[k]!) / 8)))))));
  }
}

/** Solves the triangular system b = N g for g (back substitution from g₇). */
function gFromB(b: Float64Array[], g: Float64Array[], len: number): void {
  for (let k = 0; k < len; k++) {
    for (let n = 7; n >= 1; n--) {
      // b_{n-1} = Σ_{m≥n} NEWTON[m][n-1] g_m, with NEWTON[n][n-1] = 1.
      let s = b[n - 1]![k]!;
      for (let m = n + 1; m <= 7; m++) s -= NEWTON[m]![n - 1]! * g[m - 1]![k]!;
      g[n - 1]![k] = s;
    }
  }
}
