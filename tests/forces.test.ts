import { describe, expect, it } from 'vitest';
import {
  accelerations,
  angularMomentum,
  kineticEnergy,
  momentum,
  potentialEnergy,
  relativisticEnergy,
  type ForceModel,
} from '../src/physics/forces';
import { mulberry32 } from '../src/scenes/random';

function randomBodies(n: number, seed: number, testParticles = 0) {
  const rand = mulberry32(seed);
  const x = new Float64Array(3 * n).map(() => (rand() - 0.5) * 4);
  const v = new Float64Array(3 * n).map(() => (rand() - 0.5) * 0.5);
  const mu = new Float64Array(n).map((_, i) => (i < n - testParticles ? 0.1 + rand() : 0));
  return { x, v, mu };
}

describe('gravity', () => {
  const model: ForceModel = { softening2: 0, grSource: -1, c2: 1 };

  it('pulls two bodies together with μ/r²', () => {
    const out = new Float64Array(6);
    accelerations(2, new Float64Array([0, 0, 0, 2, 0, 0]), new Float64Array(6), new Float64Array([3, 1]), model, out);
    expect(out[0]).toBeCloseTo(1 / 4, 15);
    expect(out[3]).toBeCloseTo(-3 / 4, 15);
  });

  it('is minus the gradient of the potential, with and without softening', () => {
    for (const softening2 of [0, 0.04]) {
      const m = { ...model, softening2 };
      const { x, v, mu } = randomBodies(6, 7);
      const a = new Float64Array(18);
      accelerations(6, x, v, mu, m, a);
      const h = 1e-6;
      for (let k = 0; k < 18; k++) {
        const xp = x.slice();
        const xm = x.slice();
        xp[k] = xp[k]! + h;
        xm[k] = xm[k]! - h;
        const grad = (potentialEnergy(6, xp, mu, m) - potentialEnergy(6, xm, mu, m)) / (2 * h);
        const i = Math.floor(k / 3);
        expect(mu[i]! * a[k]!).toBeCloseTo(-grad, 7);
      }
    }
  });

  it('conserves momentum: Σ μ a = 0, test particles included', () => {
    const { x, v, mu } = randomBodies(10, 8, 3);
    const a = new Float64Array(30);
    accelerations(10, x, v, mu, { softening2: 0, grSource: 0, c2: 100 }, a);
    for (let c = 0; c < 3; c++) {
      let s = 0;
      let scale = 0;
      for (let i = 0; i < 10; i++) {
        s += mu[i]! * a[3 * i + c]!;
        scale += Math.abs(mu[i]! * a[3 * i + c]!);
      }
      expect(Math.abs(s) / scale).toBeLessThan(1e-14);
    }
  });

  it('lets test particles feel gravity without pulling on anything', () => {
    const x = new Float64Array([0, 0, 0, 1, 0, 0, 2, 0, 0]);
    const mu = new Float64Array([1, 0, 0]);
    const a = new Float64Array(9);
    accelerations(3, x, new Float64Array(9), mu, model, a);
    expect(a[0]).toBe(0);
    expect(a[3]).toBeCloseTo(-1, 15);
    expect(a[6]).toBeCloseTo(-0.25, 15);
  });

  it('ignores coincident pairs instead of dividing by zero', () => {
    const a = new Float64Array(6);
    accelerations(2, new Float64Array(6), new Float64Array(6), new Float64Array([1, 1]), model, a);
    expect([...a].every((c) => c === 0)).toBe(true);
    expect(potentialEnergy(2, new Float64Array(6), new Float64Array([1, 1]), model)).toBe(0);
  });

  it('adds the 1PN term: for a circular orbit, +3(GM)²/(c² r³) outward', () => {
    // Test-particle limit (μ₁ = 0): (4GM/r − v²)·r with v² = GM/r gives 3(GM)²/(c² r³) along +r.
    const c2 = 1e4;
    const a = new Float64Array(6);
    accelerations(
      2,
      new Float64Array([0, 0, 0, 1, 0, 0]),
      new Float64Array([0, 0, 0, 0, 1, 0]),
      new Float64Array([1, 0]),
      { softening2: 0, grSource: 0, c2 },
      a,
    );
    expect(a[3]).toBeCloseTo(-1 + 3 / c2, 14);
    expect(
      relativisticEnergy(2, new Float64Array(6), new Float64Array(6), new Float64Array([1, 0]), {
        softening2: 0,
        grSource: 0,
        c2,
      }),
    ).toBe(0);
  });

  it('computes energy, momentum and angular momentum μ-weighted', () => {
    const x = new Float64Array([1, 0, 0]);
    const v = new Float64Array([0, 2, 0]);
    const mu = new Float64Array([3]);
    expect(kineticEnergy(1, v, mu)).toBe(6);
    expect(momentum(1, v, mu)).toEqual([0, 6, 0]);
    expect(angularMomentum(1, x, v, mu)).toEqual([0, 0, 6]);
  });
});
