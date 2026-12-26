import { describe, expect, it } from 'vitest';
import { GM_SUN, MEAN_RADIUS_KM, auFromKm } from '../src/physics/constants';
import { elementsFromState, type Vec3 } from '../src/physics/kepler';
import { Simulation } from '../src/physics/simulation';
import { NBodySystem } from '../src/physics/system';
import { primaries } from '../src/physics/hierarchy';
import { CLASSIC_TIME_UNIT_DAYS, CRASH_DAY, FIGURE_EIGHT, SCENES, sceneById } from '../src/scenes/scenes';
import { BASE, g1, sim } from './helpers';

function sceneSim(id: string): Simulation {
  const scene = sceneById(id)!;
  const sys = NBodySystem.from(scene.build());
  return new Simulation(sys, { ...BASE, dt: 1, collisions: scene.options.collisions ?? 'merge' });
}

function rel(s: Simulation, i: number, j: number): { x: Vec3; v: Vec3 } {
  const { x, v } = s.system;
  return {
    x: [x[3 * i]! - x[3 * j]!, x[3 * i + 1]! - x[3 * j + 1]!, x[3 * i + 2]! - x[3 * j + 2]!],
    v: [v[3 * i]! - v[3 * j]!, v[3 * i + 1]! - v[3 * j + 1]!, v[3 * i + 2]! - v[3 * j + 2]!],
  };
}

describe('every scene', () => {
  it.each(SCENES.map((s) => [s.id]))('%s builds valid bodies with distinct names and starts at rest overall', (id) => {
    const scene = sceneById(id)!;
    const bodies = scene.build();
    expect(bodies.length).toBeGreaterThan(0);
    expect(new Set(bodies.map((b) => b.name)).size).toBe(bodies.length);
    const sys = NBodySystem.from(bodies);
    const s = new Simulation(sys, { ...BASE, dt: 1 });
    s.integrate(scene.speed * 2);
    expect(sys.x.every(Number.isFinite)).toBe(true);
    let p = 0;
    let scale = 0;
    for (let i = 0; i < sys.n; i++) {
      p += sys.mu[i]! * sys.v[3 * i]!;
      scale += sys.mu[i]! * Math.abs(sys.v[3 * i]!);
    }
    if (scale > 0) expect(Math.abs(p) / scale).toBeLessThan(1e-12);
  });

  it('has an about text, sources and a sensible view', () => {
    for (const s of SCENES) {
      expect(s.about.length).toBeGreaterThan(0);
      expect(s.sources.length).toBeGreaterThan(0);
      expect(s.view.span).toBeGreaterThan(0);
      expect(s.speed).toBeGreaterThan(0);
    }
    expect(sceneById('nope')).toBeUndefined();
  });
});

describe('figure-eight', () => {
  it('returns to its starting state after one period (6.32591398 time units)', () => {
    const s = sceneSim('figure-eight');
    const start = Array.from(s.system.x);
    s.integrate(FIGURE_EIGHT.period * CLASSIC_TIME_UNIT_DAYS);
    const end = Array.from(s.system.x);
    // The published initial conditions have 8 digits.
    for (let k = 0; k < start.length; k++) expect(Math.abs(end[k]! - start[k]!)).toBeLessThan(2e-7);
    expect(Math.abs(s.conservation().relativeEnergyError)).toBeLessThan(1e-14);
    expect(CLASSIC_TIME_UNIT_DAYS).toBeCloseTo(58.1324409, 6);
  });
});

describe('Pythagorean problem', () => {
  it('ends with the two heaviest stars bound in a binary and the lightest escaping (Szebehely & Peters 1967)', () => {
    const s = sim(
      g1([
        { m: 3, x: [1, 3], v: [0, 0] },
        { m: 4, x: [-2, -1], v: [0, 0] },
        { m: 5, x: [1, -1], v: [0, 0] },
      ]),
    );
    s.integrate(70);
    // Binary of masses 4 and 5.
    const b = rel(s, 2, 1);
    const binary = elementsFromState(9, b.x, b.v);
    expect(binary.energy).toBeLessThan(0);
    // Mass 3 relative to the binary's centre of mass.
    const { x, v } = s.system;
    const cm = [0, 1, 2].map((k) => (4 * x[3 + k]! + 5 * x[6 + k]!) / 9);
    const cv = [0, 1, 2].map((k) => (4 * v[3 + k]! + 5 * v[6 + k]!) / 9);
    const r3: Vec3 = [x[0]! - cm[0]!, x[1]! - cm[1]!, x[2]! - cm[2]!];
    const v3: Vec3 = [v[0]! - cv[0]!, v[1]! - cv[1]!, v[2]! - cv[2]!];
    const escape = elementsFromState(12, r3, v3);
    expect(escape.energy).toBeGreaterThan(0);
    expect(Math.hypot(...r3)).toBeGreaterThan(15);
    expect(Math.abs(s.conservation().relativeEnergyError)).toBeLessThan(1e-9);
  });

  it('builds the scene with masses 3, 4, 5 suns at rest', () => {
    const bodies = sceneById('pythagorean')!.build();
    expect(bodies.map((b) => b.mu / GM_SUN)).toEqual([3, 4, 5]);
    expect(bodies.every((b) => b.v.every((c) => c === 0))).toBe(true);
  });
});

describe('gravity assist', () => {
  it('passes about 7 Jupiter radii behind Jupiter, keeps its speed relative to Jupiter, and leaves bound → unbound', () => {
    const s = sceneSim('gravity-assist');
    const names = s.system.meta.map((m) => m.name);
    expect(names).toEqual(['Sun', 'Earth', 'Jupiter', 'Probe']);
    const helioEnergy = () => {
      const r = rel(s, 3, 0);
      return elementsFromState(GM_SUN, r.x, r.v).energy;
    };
    expect(helioEnergy()).toBeLessThan(0);
    let closest = Infinity;
    let tClosest = 0;
    let vInfIn = 0;
    let vInfOut = 0;
    while (s.t < 365.25 * 4) {
      s.step();
      const r = rel(s, 3, 2);
      const d = Math.hypot(...r.x);
      if (d < closest) {
        closest = d;
        tClosest = s.t;
      }
      // Speed relative to Jupiter at 0.4 au, inbound and outbound.
      if (d < 0.4 && vInfIn === 0) vInfIn = Math.hypot(...r.v);
      if (d > 0.4 && vInfIn !== 0 && vInfOut === 0 && s.t > tClosest + 5) vInfOut = Math.hypot(...r.v);
    }
    const rj = auFromKm(MEAN_RADIUS_KM.jupiter);
    expect(closest / rj).toBeGreaterThan(6.5);
    expect(closest / rj).toBeLessThan(7.5);
    expect(tClosest).toBeGreaterThan(450);
    expect(tClosest).toBeLessThan(600);
    expect(Math.abs(vInfOut - vInfIn) / vInfIn).toBeLessThan(0.02);
    expect(helioEnergy()).toBeGreaterThan(0);
    expect(s.system.n).toBe(4);
  });
});

describe('Trojans', () => {
  it('keeps the L4 and L5 swarms near ±60° from Jupiter for 60 Jupiter orbits; the L1 particle wanders off', () => {
    const s = sceneSim('trojans');
    s.integrate(4332.6 * 60);
    const { x, meta } = s.system;
    const angleFromJupiter = (i: number) => {
      const aj = Math.atan2(x[4]! - x[1]!, x[3]! - x[0]!);
      const a = Math.atan2(x[3 * i + 1]! - x[1]!, x[3 * i]! - x[0]!) - aj;
      return (((a * 180) / Math.PI + 540) % 360) - 180;
    };
    for (let i = 2; i < s.system.n; i++) {
      const name = meta[i]!.name;
      if (name.startsWith('Greek')) expect(Math.abs(angleFromJupiter(i) - 60), name).toBeLessThan(25);
      if (name.startsWith('Trojan')) expect(Math.abs(angleFromJupiter(i) + 60), name).toBeLessThan(25);
      if (name === 'Near L1') expect(Math.abs(angleFromJupiter(i))).toBeGreaterThan(20);
    }
  });
});

describe('planet crash', () => {
  it('merges the two worlds near the planned day, conserving mass and momentum', () => {
    const s = sceneSim('planet-crash');
    const mass = s.system.totalMu();
    s.integrate(CRASH_DAY + 10);
    const merge = s.events.find((e) => e.type === 'merge');
    expect(merge).toBeDefined();
    expect(merge!.t).toBeGreaterThan(CRASH_DAY - 10);
    expect(merge!.t).toBeLessThanOrEqual(CRASH_DAY + 1);
    expect(s.system.totalMu()).toBeCloseTo(mass, 18);
    expect(s.conservation().relativeMomentumError).toBeLessThan(1e-14);
    expect(Math.abs(s.conservation().relativeEnergyError)).toBeLessThan(1e-12);
  });
});

describe('planet formation', () => {
  it('clears the ring into a few planets within 300 years, conserving mass', () => {
    const s = sceneSim('accretion');
    const start = s.system.n;
    const mass = s.system.totalMu();
    s.integrate(365.25 * 300);
    expect(start).toBe(91);
    expect(s.system.n).toBeLessThan(12);
    expect(Math.abs(s.system.totalMu() - mass) / mass).toBeLessThan(1e-14);
    expect(Math.abs(s.conservation().relativeEnergyError)).toBeLessThan(1e-11);
  }, 30_000);
});

describe("Kepler's laws", () => {
  it('gives T²/a³ = 4π²/GM for all three planets, to the size of their mutual pulls', () => {
    const s = sceneSim('kepler');
    const sys = s.system;
    const ratios: number[] = [];
    for (let i = 1; i < sys.n; i++) {
      const r = rel(s, i, 0);
      const el = elementsFromState(GM_SUN + sys.mu[i]!, r.x, r.v);
      ratios.push(el.period ** 2 / el.a ** 3);
    }
    const expected = (4 * Math.PI ** 2) / GM_SUN;
    for (const q of ratios) expect(Math.abs(q / expected - 1)).toBeLessThan(1e-5);
    expect(sceneById('kepler')!.areasFor).toBe('Eccentric');
  });
});

describe('two suns', () => {
  it('throws the inner planet out within 20 years and keeps the outer one', () => {
    const s = sceneSim('binary-star');
    let gone = false;
    while (s.t < 365.25 * 20 && !gone) {
      s.step();
      const i = s.system.meta.findIndex((m) => m.name === 'Doomed world');
      gone = i < 0 || Math.hypot(s.system.x[3 * i]!, s.system.x[3 * i + 1]!) > 10;
    }
    expect(gone).toBe(true);
    const safe = s.system.meta.findIndex((m) => m.name === 'Safe world');
    expect(Math.hypot(s.system.x[3 * safe]!, s.system.x[3 * safe + 1]!)).toBeLessThan(2);
  });
});

describe('hierarchy', () => {
  it('finds that the Moon orbits the Earth and the planets orbit the Sun', () => {
    const sys = NBodySystem.from(sceneById('solar-system')!.build());
    const p = primaries(sys.n, sys.x, sys.mu);
    const idx = (n: string) => sys.meta.findIndex((m) => m.name === n);
    expect(p[idx('Sun')]).toBe(-1);
    expect(p[idx('Moon')]).toBe(idx('Earth'));
    for (const n of ['Mercury', 'Earth', 'Jupiter', 'Pluto']) expect(p[idx(n)]).toBe(idx('Sun'));
  });

  it('gives a test particle a primary and handles an empty system', () => {
    expect(primaries(0, new Float64Array(0), new Float64Array(0))).toHaveLength(0);
    const p = primaries(2, new Float64Array([0, 0, 0, 1, 0, 0]), new Float64Array([1, 0]));
    expect([...p]).toEqual([-1, 0]);
    const none = primaries(2, new Float64Array([0, 0, 0, 1, 0, 0]), new Float64Array([0, 0]));
    expect([...none]).toEqual([-1, -1]);
  });
});
