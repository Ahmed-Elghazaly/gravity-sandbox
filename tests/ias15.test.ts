import { describe, expect, it } from 'vitest';
import { Ias15, NEWTON, RADAU_NODES } from '../src/physics/ias15';
import { NEWTONIAN } from '../src/physics/forces';
import reference from './fixtures/rebound.json';
import { g1, sim, stateOf } from './helpers';

/** Legendre polynomial P_n(x) and the nodes of Gauss–Radau quadrature. */
function legendre(n: number, x: number): number {
  let p0 = 1;
  let p1 = x;
  if (n === 0) return p0;
  for (let k = 2; k <= n; k++) {
    const p2 = ((2 * k - 1) * x * p1 - (k - 1) * p0) / k;
    p0 = p1;
    p1 = p2;
  }
  return p1;
}

describe('IAS15 coefficients', () => {
  it('uses the Gauss–Radau nodes: roots of P7 + P8 mapped to [0, 1]', () => {
    for (let s = 1; s <= 7; s++) {
      const x = 2 * RADAU_NODES[s]! - 1;
      expect(Math.abs(legendre(7, x) + legendre(8, x))).toBeLessThan(1e-14);
    }
    expect(RADAU_NODES[0]).toBe(0);
    for (let s = 1; s < 8; s++) expect(RADAU_NODES[s]!).toBeGreaterThan(RADAU_NODES[s - 1]!);
  });

  it('builds Newton basis polynomials that vanish at the earlier nodes', () => {
    for (let n = 1; n <= 7; n++) {
      const row = NEWTON[n]!;
      expect(row).toHaveLength(n);
      expect(row[n - 1]).toBe(1);
      for (let m = 0; m < n; m++) {
        const h = RADAU_NODES[m]!;
        let p = 0;
        for (let j = 0; j < n; j++) p += row[j]! * h ** (j + 1);
        expect(Math.abs(p)).toBeLessThan(1e-15);
      }
    }
  });

  it('refuses a zero first step', () => {
    expect(() => new Ias15(0)).toThrow(RangeError);
  });
});

describe('IAS15 against REBOUND 5.2.5', () => {
  for (const problem of reference.problems) {
    it(`${problem.name}: same step sizes and the same states`, () => {
      // The first steps: the step-size control is deterministic, so they should agree to rounding.
      const first = sim(g1(problem.bodies), { dt: problem.dt });
      const dts: number[] = [];
      for (let k = 0; k < problem.firstSteps.length; k++) dts.push(first.step());
      for (let k = 0; k < dts.length; k++) {
        expect(Math.abs(dts[k]! - problem.firstSteps[k]!) / problem.firstSteps[k]!).toBeLessThan(1e-9);
      }
      // Long runs: positions and velocities at each sample time.
      const s = sim(g1(problem.bodies), { dt: problem.dt });
      for (const sample of problem.samples) {
        s.integrate(sample.t);
        const ours = stateOf(s);
        // REBOUND keeps its own barycentre; compare relative to body 0 to be frame-free.
        let worst = 0;
        let scale = 0;
        for (let i = 1; i < ours.length; i++) {
          for (let c = 0; c < 6; c++) {
            const a = ours[i]![c]! - ours[0]![c]!;
            const b = sample.state[i]![c]! - sample.state[0]![c]!;
            worst = Math.max(worst, Math.abs(a - b));
            scale = Math.max(scale, Math.abs(b));
          }
        }
        // Measured agreement is 10⁻¹⁵ to 10⁻¹¹; chaos (Pythagorean) and long
        // runs amplify the different rounding of two codes.
        expect(worst / scale, `${problem.name} at t = ${sample.t}`).toBeLessThan(5e-11);
        // Step counts should be essentially the same.
        expect(Math.abs(s.steps - sample.steps)).toBeLessThanOrEqual(2);
      }
    });
  }
});

describe('IAS15 accuracy', () => {
  it('keeps a Kepler orbit (e = 0.9) on its exact ellipse for 1000 orbits, with energy at machine precision', () => {
    const e = 0.9;
    const s = sim(
      g1([
        { m: 1, x: [0, 0, 0], v: [0, 0, 0] },
        { m: 0, x: [1 - e, 0, 0], v: [0, Math.sqrt((1 + e) / (1 - e)), 0] },
      ]),
    );
    s.integrate(2 * Math.PI * 1000);
    const x = s.system.x;
    const v = s.system.v;
    const energy = 0.5 * (v[3]! ** 2 + v[4]! ** 2) - 1 / Math.hypot(x[3]!, x[4]!);
    expect(Math.abs(energy + 0.5) / 0.5).toBeLessThan(1e-13);
    // Back at periapsis after a whole number of periods.
    expect(Math.hypot(x[3]! - (1 - e), x[4]!)).toBeLessThan(1e-8);
  });

  it('integrates backwards to where it started', () => {
    const bodies = g1([
      { m: 1, x: [0, 0, 0], v: [0, 0, 0] },
      { m: 1e-3, x: [1, 0, 0], v: [0, 1, 0.05] },
      { m: 1e-4, x: [0, 2.2, 0.1], v: [-0.66, 0, 0] },
    ]);
    const s = sim(bodies);
    const start = stateOf(s);
    s.integrate(200);
    s.integrator.dt = -Math.abs(s.integrator.dt);
    s.integrate(0);
    const end = stateOf(s);
    let worst = 0;
    for (let i = 0; i < start.length; i++)
      for (let c = 0; c < 6; c++) worst = Math.max(worst, Math.abs(end[i]![c]! - start[i]![c]!));
    expect(worst).toBeLessThan(1e-10);
    expect(Math.abs(s.t)).toBeLessThan(1e-12);
  });

  it('skips bodies that feel no force when choosing the step', () => {
    // Star C starts exactly balanced between A and B (figure-eight); the step must not collapse.
    const s = sim(
      g1([
        { m: 1, x: [0.97000436, -0.24308753], v: [0.466203685, 0.43236573] },
        { m: 1, x: [-0.97000436, 0.24308753], v: [0.466203685, 0.43236573] },
        { m: 1, x: [0, 0], v: [-0.93240737, -0.86473146] },
      ]),
    );
    s.step();
    expect(s.integrator.dt).toBeGreaterThan(1e-3);
  });

  it('handles a lone body (no curvature information) by growing the step', () => {
    const it15 = new Ias15(0.1);
    const x = new Float64Array([0, 0, 0]);
    const v = new Float64Array([1, 0, 0]);
    const mu = new Float64Array([1]);
    it15.step(1, x, v, mu, NEWTONIAN);
    expect(x[0]).toBeCloseTo(0.1, 15);
    expect(it15.dt).toBeCloseTo(0.4, 15);
  });
});
