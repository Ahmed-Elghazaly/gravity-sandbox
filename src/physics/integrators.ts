/**
 * The integrators the app offers, behind one interface.
 *
 * With relativity on, the force depends on velocity; the splitting methods
 * then use the velocity at the start of each kick, which costs them their
 * exact symplecticity at the 10⁻⁸ level of the correction itself. IAS15
 * handles it properly by predicting velocities too.
 *
 * IAS15 is the default: adaptive, 15th order, accurate to machine precision,
 * and able to follow close encounters. The fixed-step methods are there to
 * compare: leapfrog and Yoshida's 4th-order method are symplectic, so their
 * energy error stays bounded and oscillates; classical Runge–Kutta is not,
 * so its energy error drifts steadily. The live energy chart shows the
 * difference.
 */

import type { ForceModel } from './forces';
import { accelerations } from './forces';
import { Ias15 } from './ias15';

export type IntegratorName = 'ias15' | 'yoshida4' | 'leapfrog' | 'rk4';

export interface Integrator {
  readonly name: IntegratorName;
  /** Next step length (for fixed-step methods, the step). */
  dt: number;
  /** Takes one step in place and returns its length. */
  step(n: number, x: Float64Array, v: Float64Array, mu: Float64Array, model: ForceModel): number;
  /** Called when bodies change, so cached accelerations or histories are dropped. */
  reset(): void;
}

export const INTEGRATOR_LABELS: Record<IntegratorName, string> = {
  ias15: 'IAS15 (adaptive, 15th order)',
  yoshida4: 'Yoshida (symplectic, 4th order)',
  leapfrog: 'Leapfrog (symplectic, 2nd order)',
  rk4: 'Runge–Kutta (4th order, not symplectic)',
};

class Ias15Integrator implements Integrator {
  readonly name = 'ias15';
  readonly core: Ias15;
  constructor(dt: number) {
    this.core = new Ias15(dt);
  }
  get dt(): number {
    return this.core.dt;
  }
  set dt(value: number) {
    this.core.dt = value;
  }
  step(n: number, x: Float64Array, v: Float64Array, mu: Float64Array, model: ForceModel): number {
    return this.core.step(n, x, v, mu, model);
  }
  reset(): void {
    this.core.reset();
  }
}

/** A sequence of drifts (c) and kicks (d): x += c·dt·v, then v += d·dt·a. */
class Splitting implements Integrator {
  private a = new Float64Array(0);
  constructor(
    readonly name: IntegratorName,
    public dt: number,
    private readonly c: readonly number[],
    private readonly d: readonly number[],
  ) {}
  reset(): void {
    // Nothing is cached between steps.
  }
  step(n: number, x: Float64Array, v: Float64Array, mu: Float64Array, model: ForceModel): number {
    const len = 3 * n;
    if (this.a.length !== len) this.a = new Float64Array(len);
    const a = this.a;
    const dt = this.dt;
    for (let s = 0; s < this.c.length; s++) {
      const cdt = this.c[s]! * dt;
      if (cdt !== 0) for (let k = 0; k < len; k++) x[k] = x[k]! + cdt * v[k]!;
      const d = this.d[s];
      if (d !== undefined && d !== 0) {
        accelerations(n, x, v, mu, model, a);
        const ddt = d * dt;
        for (let k = 0; k < len; k++) v[k] = v[k]! + ddt * a[k]!;
      }
    }
    return dt;
  }
}

/** Yoshida (1990) / Forest & Ruth (1990) fourth-order coefficients. */
const CBRT2 = Math.cbrt(2);
const W1 = 1 / (2 - CBRT2);
const W0 = -CBRT2 * W1;
export const YOSHIDA4 = {
  c: [W1 / 2, (W0 + W1) / 2, (W0 + W1) / 2, W1 / 2],
  d: [W1, W0, W1],
};

class Rk4 implements Integrator {
  readonly name = 'rk4';
  private buf: Float64Array[] = [];
  constructor(public dt: number) {}
  reset(): void {
    // Nothing is cached between steps.
  }
  step(n: number, x: Float64Array, v: Float64Array, mu: Float64Array, model: ForceModel): number {
    const len = 3 * n;
    if (this.buf[0]?.length !== len) this.buf = Array.from({ length: 6 }, () => new Float64Array(len));
    const [xt, a1, a2, a3, a4, vt] = this.buf as [
      Float64Array,
      Float64Array,
      Float64Array,
      Float64Array,
      Float64Array,
      Float64Array,
    ];
    const h = this.dt;
    // k1
    accelerations(n, x, v, mu, model, a1);
    // k2 at h/2: x + h/2 v, v + h/2 a1
    for (let k = 0; k < len; k++) {
      xt[k] = x[k]! + (h / 2) * v[k]!;
      vt[k] = v[k]! + (h / 2) * a1[k]!;
    }
    accelerations(n, xt, vt, mu, model, a2);
    // k3 at h/2: x + h/2 (v + h/2 a1)
    for (let k = 0; k < len; k++) {
      xt[k] = x[k]! + (h / 2) * (v[k]! + (h / 2) * a1[k]!);
      vt[k] = v[k]! + (h / 2) * a2[k]!;
    }
    accelerations(n, xt, vt, mu, model, a3);
    // k4 at h: x + h (v + h/2 a2)
    for (let k = 0; k < len; k++) {
      xt[k] = x[k]! + h * (v[k]! + (h / 2) * a2[k]!);
      vt[k] = v[k]! + h * a3[k]!;
    }
    accelerations(n, xt, vt, mu, model, a4);
    for (let k = 0; k < len; k++) {
      const v0 = v[k]!;
      // x + h/6 (k1x + 2 k2x + 2 k3x + k4x), with k1x = v0, k2x = v0 + h/2 a1, k3x = v0 + h/2 a2, k4x = v0 + h a3.
      x[k] = x[k]! + h * v0 + ((h * h) / 6) * (a1[k]! + a2[k]! + a3[k]!);
      v[k] = v0 + (h / 6) * (a1[k]! + 2 * a2[k]! + 2 * a3[k]! + a4[k]!);
    }
    return h;
  }
}

export function makeIntegrator(name: IntegratorName, dt: number): Integrator {
  switch (name) {
    case 'ias15':
      return new Ias15Integrator(dt);
    case 'leapfrog':
      return new Splitting('leapfrog', dt, [0.5, 0.5], [1]);
    case 'yoshida4':
      return new Splitting('yoshida4', dt, YOSHIDA4.c, YOSHIDA4.d);
    case 'rk4':
      return new Rk4(dt);
  }
}
