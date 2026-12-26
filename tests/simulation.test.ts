import { describe, expect, it } from 'vitest';
import { NBodySystem } from '../src/physics/system';
import { Simulation } from '../src/physics/simulation';
import { BASE, g1, sim } from './helpers';

const kepler = () =>
  g1([
    { m: 1, x: [0, 0, 0], v: [0, 0, 0], r: 0.01 },
    { m: 1e-3, x: [1, 0, 0], v: [0, 1, 0], r: 0.001 },
  ]);

describe('the system of bodies', () => {
  it('adds, removes and restores bodies, keeping ids stable', () => {
    const s = NBodySystem.from(kepler());
    const third = s.add({ name: 'c', color: '#fff', kind: 'moon', mu: 1e-6, radius: 0, x: [2, 0, 0], v: [0, 0.7, 0] });
    expect(s.n).toBe(3);
    const snap = s.snapshots();
    s.removeAt(0);
    expect(s.n).toBe(2);
    expect(s.indexOf(third)).toBe(1);
    expect(s.snapshot(1).x).toEqual([2, 0, 0]);
    s.replaceAll(snap);
    expect(s.n).toBe(3);
    expect(s.meta.map((m) => m.id)).toEqual(snap.map((b) => b.id));
    const c = s.clone();
    c.x[0] = 99;
    expect(s.x[0]).toBe(0);
    expect(c.meta[2]!.name).toBe('c');
    // New ids never collide with old ones.
    expect(c.add(kepler()[0]!)).toBeGreaterThan(third);
  });

  it('refuses invalid bodies', () => {
    const s = new NBodySystem();
    const b = kepler()[0]!;
    expect(() => s.add({ ...b, mu: -1 })).toThrow(RangeError);
    expect(() => s.add({ ...b, radius: NaN })).toThrow(RangeError);
    expect(() => s.add({ ...b, x: [0, Infinity, 0] })).toThrow(RangeError);
    expect(() => {
      s.removeAt(0);
    }).toThrow(RangeError);
  });

  it('moves to the centre of mass', () => {
    const s = NBodySystem.from(kepler());
    s.moveToCentreOfMass();
    let px = 0;
    let py = 0;
    for (let i = 0; i < s.n; i++) {
      px += s.mu[i]! * s.x[3 * i]!;
      py += s.mu[i]! * s.v[3 * i + 1]!;
    }
    expect(Math.abs(px)).toBeLessThan(1e-16);
    expect(Math.abs(py)).toBeLessThan(1e-16);
    const empty = new NBodySystem();
    empty.moveToCentreOfMass();
    expect(empty.n).toBe(0);
  });
});

describe('the simulation', () => {
  it('switches integrator and options, keeping time and bodies', () => {
    const s = sim(kepler());
    s.integrate(10);
    s.setIntegrator('leapfrog', 0.01);
    expect(s.integrator.name).toBe('leapfrog');
    s.integrate(11);
    expect(s.t).toBeCloseTo(11, 12);
    s.setOptions({ dt: 0.005 });
    expect(s.integrator.dt).toBe(0.005);
    s.setOptions({ integrator: 'rk4' });
    expect(s.integrator.name).toBe('rk4');
    s.setOptions({ softening: 0.01 });
    expect(s.conservation().relativeEnergyError).toBe(0);
    s.setOptions({ collisions: 'none' });
    expect(s.options.collisions).toBe('none');
  });

  it('lands exactly on the requested time with fixed steps too', () => {
    const s = sim(kepler(), { integrator: 'yoshida4', dt: 0.03 });
    s.integrate(1);
    expect(s.t).toBeCloseTo(1, 14);
    expect(s.integrator.dt).toBe(0.03);
  });

  it('runs forwards with a negative planned step by flipping it', () => {
    const s = sim(kepler(), { dt: -0.01 });
    s.integrate(1);
    expect(s.t).toBeCloseTo(1, 14);
  });

  it('stops after maxSteps', () => {
    const s = sim(kepler());
    s.integrate(1000, true, 5);
    expect(s.steps).toBe(5);
  });

  it('keeps time running with no bodies', () => {
    const s = new Simulation(new NBodySystem(), { ...BASE, dt: 2 });
    s.step();
    expect(s.t).toBe(2);
    expect(Number.isNaN(s.conservation().relativeEnergyError)).toBe(true);
  });

  it('adds and removes bodies with new baselines and a fresh first step', () => {
    const s = sim(kepler());
    s.integrate(5);
    const id = s.addBody({
      name: 'c',
      color: '#fff',
      kind: 'planet',
      mu: 1e-5,
      radius: 0,
      x: [0.3, 0, 0],
      v: [0, 1.8, 0],
    });
    expect(s.conservation().relativeEnergyError).toBe(0);
    // A fiftieth of √(r³/μ) for the closest pair (the star has drifted a little from the origin).
    const sys = s.system;
    const r = Math.hypot(sys.x[6]! - sys.x[0]!, sys.x[7]! - sys.x[1]!);
    expect(s.integrator.dt).toBeCloseTo(Math.sqrt(r ** 3 / (1 + 1e-5)) / 50, 12);
    s.integrate(6);
    s.removeBody(id);
    s.removeBody(12345);
    expect(s.system.n).toBe(2);
    expect(s.conservation().relativeEnergyError).toBe(0);
  });

  it('suggests a step for lone bodies too', () => {
    const lone = new Simulation(NBodySystem.from(g1([{ m: 1, x: [0, 0], v: [0, 0] }])), { ...BASE, dt: 1e9 });
    expect(lone.suggestedFirstStep()).toBe(365.25);
  });

  it('clones independently', () => {
    const s = sim(kepler());
    s.integrate(3);
    const c = s.clone();
    c.integrate(10);
    expect(s.t).toBeCloseTo(3, 14);
    expect(c.t).toBeCloseTo(10, 12);
    expect(c.system.x[3]).not.toBe(s.system.x[3]);
  });

  it('resets the integrator after bodies change behind its back', () => {
    const s = sim(kepler());
    s.integrate(2);
    s.system.x[3] = 1.5;
    s.system.version++;
    s.step();
    expect(Number.isFinite(s.system.x[3])).toBe(true);
  });

  it('books merges with test particles and absorbs them', () => {
    const s = sim(
      g1([
        { m: 1, x: [0, 0], v: [0, 0], r: 0.1 },
        { m: 0, x: [1, 0], v: [-2, 0], r: 0.01 },
      ]),
      { collisions: 'merge' },
    );
    s.integrate(2);
    expect(s.system.n).toBe(1);
    expect(s.system.meta[0]!.kind).toBe('planet');
    expect(s.events[0]).toMatchObject({ type: 'merge', survivorName: 'b0', absorbedName: 'b1' });
  });

  it('turns a probe that swallows mass into a body of that kind', () => {
    const s = sim(
      [
        { name: 'probe', color: '#fff', kind: 'probe', mu: 2, radius: 0.2, x: [0, 0, 0], v: [0, 0, 0] },
        { name: 'rock', color: '#fff', kind: 'moon', mu: 1, radius: 0.1, x: [0.25, 0, 0], v: [0, 0, 0] },
      ],
      { collisions: 'merge' },
    );
    s.step();
    expect(s.system.n).toBe(1);
    expect(s.system.meta[0]!.kind).toBe('moon');
  });
});
