import { describe, expect, it } from 'vitest';
import {
  eccentricAnomaly,
  elementsFromState,
  hyperbolicAnomaly,
  propagate,
  stateFromElements,
  trueAnomaly,
  wrap,
  type Elements,
} from '../src/physics/kepler';
import { mulberry32 } from '../src/scenes/random';

describe("Kepler's equation", () => {
  it('solves M = E − e sin E to full precision for every eccentricity', () => {
    const rand = mulberry32(1);
    for (let k = 0; k < 2000; k++) {
      const e = k < 50 ? 0.999999 : rand() * 0.9999;
      const M = (rand() - 0.5) * 40;
      const E = eccentricAnomaly(M, e);
      expect(Math.abs(E - e * Math.sin(E) - M)).toBeLessThan(2e-14 * (1 + Math.abs(M)));
    }
  });

  it('solves the hyperbolic form M = e sinh H − H', () => {
    const rand = mulberry32(2);
    for (let k = 0; k < 2000; k++) {
      const e = 1.000001 + rand() * 20;
      const M = (rand() - 0.5) * 1000;
      const H = hyperbolicAnomaly(M, e);
      expect(Math.abs(e * Math.sinh(H) - H - M) / (1 + Math.abs(M))).toBeLessThan(1e-13);
    }
  });

  it('rejects eccentricities outside each branch', () => {
    expect(() => eccentricAnomaly(1, 1)).toThrow(RangeError);
    expect(() => hyperbolicAnomaly(1, 0.5)).toThrow(RangeError);
    expect(() => stateFromElements(1, { a: 1, e: 1, i: 0, node: 0, peri: 0, M: 0 })).toThrow(RangeError);
    expect(() => stateFromElements(1, { a: -1, e: 0.5, i: 0, node: 0, peri: 0, M: 0 })).toThrow(RangeError);
  });

  it('gives true anomaly 0 at periapsis and π at apoapsis', () => {
    expect(trueAnomaly(0, 0.7)).toBeCloseTo(0, 14);
    expect(Math.abs(trueAnomaly(Math.PI, 0.7))).toBeCloseTo(Math.PI, 12);
    expect(trueAnomaly(0, 3)).toBeCloseTo(0, 14);
  });

  it('wraps angles to [0, 2π)', () => {
    expect(wrap(-0.5)).toBeCloseTo(2 * Math.PI - 0.5, 15);
    expect(wrap(7)).toBeCloseTo(7 - 2 * Math.PI, 15);
  });
});

describe('elements and state vectors', () => {
  it('round-trips random elliptic and hyperbolic orbits', () => {
    const rand = mulberry32(3);
    for (let k = 0; k < 500; k++) {
      const hyper = k % 3 === 0;
      const e = hyper ? 1.05 + rand() * 3 : 0.01 + rand() * 0.95;
      const el: Elements = {
        a: hyper ? -(0.5 + rand() * 5) : 0.3 + rand() * 30,
        e,
        i: 0.05 + rand() * 3,
        node: rand() * 2 * Math.PI,
        peri: rand() * 2 * Math.PI,
        M: hyper ? (rand() - 0.5) * 4 : rand() * 2 * Math.PI,
      };
      const mu = 1e-4 + rand();
      const s = stateFromElements(mu, el);
      const back = elementsFromState(mu, s.x, s.v);
      expect(Math.abs(back.a - el.a) / Math.abs(el.a)).toBeLessThan(1e-11);
      expect(Math.abs(back.e - el.e)).toBeLessThan(1e-11);
      expect(Math.abs(back.i - el.i)).toBeLessThan(1e-11);
      const ang = (x: number, y: number) => Math.abs(Math.atan2(Math.sin(x - y), Math.cos(x - y)));
      expect(ang(back.node, el.node)).toBeLessThan(1e-9);
      expect(ang(back.peri, el.peri)).toBeLessThan(1e-9);
      expect(ang(back.M, el.M)).toBeLessThan(1e-9);
    }
  });

  it("satisfies vis-viva and Kepler's third law", () => {
    const mu = 2.959122082855911e-4;
    const s = stateFromElements(mu, { a: 5.2, e: 0.048, i: 0.02, node: 1.75, peri: 4.78, M: 0.3 });
    const r = Math.hypot(...s.x);
    const v2 = s.v[0] ** 2 + s.v[1] ** 2 + s.v[2] ** 2;
    expect(v2).toBeCloseTo(mu * (2 / r - 1 / 5.2), 15);
    const info = elementsFromState(mu, s.x, s.v);
    expect(info.period).toBeCloseTo(2 * Math.PI * Math.sqrt(5.2 ** 3 / mu), 6);
    expect(info.periapsis).toBeCloseTo(5.2 * (1 - 0.048), 12);
    expect(info.apoapsis).toBeCloseTo(5.2 * (1 + 0.048), 12);
  });

  it('handles circular, planar and retrograde orbits', () => {
    const circ = elementsFromState(1, [1, 0, 0], [0, 1, 0]);
    expect(circ.e).toBeLessThan(1e-14);
    expect(circ.i).toBe(0);
    expect(circ.nu).toBeCloseTo(0, 14);
    const retro = elementsFromState(1, [0, 2, 0], [0.6, 0, 0]);
    expect(retro.i).toBeCloseTo(Math.PI, 14);
    const back = stateFromElements(1, retro);
    expect(back.x[0]).toBeCloseTo(0, 12);
    expect(back.x[1]).toBeCloseTo(2, 12);
    expect(back.v[0]).toBeCloseTo(0.6, 12);
    const inclinedCircular = elementsFromState(1, [0, Math.SQRT1_2, Math.SQRT1_2], [-1, 0, 0]);
    const again = stateFromElements(1, inclinedCircular);
    expect(again.x[1]).toBeCloseTo(Math.SQRT1_2, 12);
    expect(again.x[2]).toBeCloseTo(Math.SQRT1_2, 12);
    const unbound = elementsFromState(1, [1, 0, 0], [0, 2, 0]);
    expect(unbound.period).toBe(Infinity);
    expect(unbound.apoapsis).toBe(Infinity);
  });

  it('propagates exactly: a quarter period on a circle is a quarter turn', () => {
    const p = propagate(1, [1, 0, 0], [0, 1, 0], Math.PI / 2);
    expect(p.x[0]).toBeCloseTo(0, 13);
    expect(p.x[1]).toBeCloseTo(1, 13);
    expect(p.v[0]).toBeCloseTo(-1, 13);
  });
});
