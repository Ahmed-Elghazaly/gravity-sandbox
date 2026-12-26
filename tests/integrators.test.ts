import { describe, expect, it } from 'vitest';
import { YOSHIDA4, makeIntegrator, type IntegratorName } from '../src/physics/integrators';
import { NEWTONIAN } from '../src/physics/forces';
import { propagate } from '../src/physics/kepler';
import { g1, sim } from './helpers';

/** Position error after one orbit of an e = 0.3 Kepler orbit with fixed step h. */
function orbitError(name: IntegratorName, h: number): number {
  const e = 0.3;
  const x = new Float64Array([0, 0, 0, 1 - e, 0, 0]);
  const v = new Float64Array([0, 0, 0, 0, Math.sqrt((1 + e) / (1 - e)), 0]);
  const mu = new Float64Array([1, 0]);
  const integ = makeIntegrator(name, h);
  const T = 2 * Math.PI;
  const n = Math.round(T / h);
  integ.dt = T / n;
  for (let k = 0; k < n; k++) integ.step(2, x, v, mu, NEWTONIAN);
  const exact = propagate(1, [1 - e, 0, 0], [0, Math.sqrt((1 + e) / (1 - e)), 0], T);
  return Math.hypot(x[3]! - exact.x[0], x[4]! - exact.x[1]);
}

describe('fixed-step integrators', () => {
  it.each([
    ['leapfrog', 2],
    ['yoshida4', 4],
    ['rk4', 4],
  ] as const)('%s converges at order %d', (name, order) => {
    const e1 = orbitError(name, (2 * Math.PI) / 400);
    const e2 = orbitError(name, (2 * Math.PI) / 800);
    const measured = Math.log2(e1 / e2);
    expect(measured).toBeGreaterThan(order - 0.3);
    expect(measured).toBeLessThan(order + 0.5);
  });

  it('uses the Yoshida coefficients, which sum to one step', () => {
    expect(YOSHIDA4.c.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 15);
    expect(YOSHIDA4.d.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 15);
  });

  it('symplectic methods keep energy bounded; Runge–Kutta lets it drift', () => {
    const drift = (name: IntegratorName) => {
      const e = 0.5;
      const s = sim(
        g1([
          { m: 1, x: [0, 0, 0], v: [0, 0, 0] },
          { m: 1e-6, x: [1 - e, 0, 0], v: [0, Math.sqrt((1 + e) / (1 - e)), 0] },
        ]),
        {
          integrator: name,
          dt: (2 * Math.PI) / 300,
        },
      );
      // Worst error within each orbit (the error oscillates along the orbit).
      const errs: number[] = [];
      for (let orbit = 1; orbit <= 200; orbit++) {
        let worst = 0;
        for (let k = 0; k < 300; k++) {
          s.step();
          if (k % 5 === 0) worst = Math.max(worst, Math.abs(s.conservation().relativeEnergyError));
        }
        errs.push(worst);
      }
      return { early: Math.max(...errs.slice(0, 20)), late: Math.max(...errs.slice(180)) };
    };
    const lf = drift('leapfrog');
    const yo = drift('yoshida4');
    const rk = drift('rk4');
    // Bounded: no growth between the first and last orbits.
    expect(lf.late).toBeLessThan(lf.early * 1.5);
    expect(yo.late).toBeLessThan(yo.early * 1.5);
    // Drifting: grows roughly linearly with time.
    expect(rk.late).toBeGreaterThan(rk.early * 5);
  });
});
