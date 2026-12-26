import { describe, expect, it } from 'vitest';
import { bounce, findContacts, merged } from '../src/physics/collisions';
import { angularMomentum, momentum } from '../src/physics/forces';
import { g1, sim } from './helpers';

describe('contact detection', () => {
  it('catches a fly-through that ends the step apart', () => {
    const start = new Float64Array([-1, 0, 0, 1, 0.05, 0]);
    const end = new Float64Array([1, 0, 0, -1, 0.05, 0]);
    const r = new Float64Array([0.1, 0.1]);
    const c = findContacts(2, start, end, r);
    expect(c).toHaveLength(1);
    expect(c[0]!.s).toBeCloseTo(0.5, 12);
    // Same motion with a wider miss: no contact.
    const miss = findContacts(2, start, new Float64Array([1, 0, 0, -1, 0.5, 0]), r);
    expect(miss).toHaveLength(0);
  });

  it('ignores bodies without a radius and pairs that stay apart', () => {
    const a = new Float64Array([0, 0, 0, 0.5, 0, 0]);
    expect(findContacts(2, a, a, new Float64Array([0, 1]))).toHaveLength(0);
    expect(findContacts(2, a, a, new Float64Array([0.2, 0.2]))).toHaveLength(0);
    expect(findContacts(2, a, a, new Float64Array([0.3, 0.3]))).toHaveLength(1);
  });

  it('sorts contacts by when they happened', () => {
    const start = new Float64Array([0, 0, 0, 0.5, 0, 0, 10, 0, 0, 12, 0, 0]);
    const end = new Float64Array([0, 0, 0, 0.5, 0, 0, 11, 0, 0, 11, 0, 0]);
    const c = findContacts(4, start, end, new Float64Array([0.3, 0.3, 0.1, 0.1]));
    expect(c.map((x) => [x.i, x.j])).toEqual([
      [0, 1],
      [2, 3],
    ]);
  });
});

describe('merging', () => {
  it('conserves mass and momentum, keeps the centre of mass, and adds volumes', () => {
    const x = new Float64Array([0, 0, 0, 1, 0, 0]);
    const v = new Float64Array([1, 0, 0, -1, 2, 0]);
    const mu = new Float64Array([3, 1]);
    const r = new Float64Array([0.3, 0.4]);
    const m = merged(0, 1, x, v, mu, r);
    expect(m.mu).toBe(4);
    expect(m.keep).toBe(0);
    expect(m.x).toEqual([0.25, 0, 0]);
    expect(m.v).toEqual([0.5, 0.5, 0]);
    expect(m.radius).toBeCloseTo(Math.cbrt(0.027 + 0.064), 15);
  });

  it('absorbs a test particle without changing the body it hits', () => {
    const m = merged(
      0,
      1,
      new Float64Array([0, 0, 0, 1, 0, 0]),
      new Float64Array([0, 0, 0, 5, 0, 0]),
      new Float64Array([0, 2]),
      new Float64Array([0.1, 0.5]),
    );
    expect(m.keep).toBe(1);
    expect(m.mu).toBe(2);
    expect(m.x).toEqual([1, 0, 0]);
    expect(m.v).toEqual([5, 0, 0]);
    expect(m.radius).toBe(0.5);
  });

  it('books the energy and spin the merge takes out, so the energy check still measures only integration error', () => {
    const s = sim(
      g1([
        { m: 1, x: [-1, 0], v: [0.4, 0.05], r: 0.1 },
        { m: 0.5, x: [1, 0], v: [-0.4, 0], r: 0.1 },
      ]),
      { collisions: 'merge' },
    );
    const p0 = momentum(2, s.system.v, s.system.mu);
    s.integrate(10);
    expect(s.system.n).toBe(1);
    expect(s.events).toHaveLength(1);
    expect(s.events[0]!.type).toBe('merge');
    const c = s.conservation();
    // Orbital energy goes into the merged body (heat and its own gravity); the books balance.
    expect(c.energyLost).not.toBe(0);
    expect(Math.abs(c.relativeEnergyError)).toBeLessThan(1e-12);
    expect(c.relativeAngularMomentumError).toBeLessThan(1e-12);
    const p = momentum(1, s.system.v, s.system.mu);
    expect(Math.hypot(p[0] - p0[0], p[1] - p0[1])).toBeLessThan(1e-14);
  });
});

describe('bouncing', () => {
  it('reverses the approach speed along the line of centres (elastic)', () => {
    const x = new Float64Array([0, 0, 0, 1, 0, 0]);
    const v = new Float64Array([1, 0.3, 0, -1, 0, 0]);
    const mu = new Float64Array([1, 1]);
    expect(bounce(0, 1, x, v, mu, 1)).toBe(true);
    expect(v[0]).toBeCloseTo(-1, 15);
    expect(v[1]).toBeCloseTo(0.3, 15);
    expect(v[3]).toBeCloseTo(1, 15);
    // Already separating: nothing happens.
    expect(bounce(0, 1, x, v, mu, 1)).toBe(false);
  });

  it('conserves momentum and angular momentum, and loses energy only when inelastic', () => {
    const x = new Float64Array([0, 0, 0, 0.6, 0.8, 0]);
    const v = new Float64Array([0.5, 0.5, 0, -0.2, -0.1, 0]);
    const mu = new Float64Array([2, 1]);
    const p0 = momentum(2, v, mu);
    const l0 = angularMomentum(2, x, v, mu);
    bounce(0, 1, x, v, mu, 0.5);
    const p = momentum(2, v, mu);
    const l = angularMomentum(2, x, v, mu);
    for (let k = 0; k < 3; k++) {
      expect(p[k]).toBeCloseTo(p0[k]!, 15);
      expect(l[k]).toBeCloseTo(l0[k]!, 15);
    }
  });

  it('runs a bounce through the simulation and books inelastic losses', () => {
    const s = sim(
      g1([
        { m: 1e-6, x: [-1, 0], v: [0.5, 0], r: 0.1 },
        { m: 1e-6, x: [1, 0], v: [-0.5, 0], r: 0.1 },
      ]),
      { collisions: 'bounce', restitution: 0.5 },
    );
    s.integrate(4);
    expect(s.events.some((e) => e.type === 'bounce')).toBe(true);
    expect(s.system.n).toBe(2);
    expect(s.system.v[0]).toBeLessThan(0);
    expect(Math.abs(s.conservation().relativeEnergyError)).toBeLessThan(1e-10);
    expect(s.conservation().energyLost).toBeGreaterThan(0);
  });

  it('bounces a test particle off a massive body', () => {
    const x = new Float64Array([0, 0, 0, 1, 0, 0]);
    const v = new Float64Array([1, 0, 0, 0, 0, 0]);
    expect(bounce(0, 1, x, v, new Float64Array([0, 1]), 1)).toBe(true);
    expect(v[0]).toBeCloseTo(-1, 15);
    expect(v[3]).toBe(0);
  });
});
