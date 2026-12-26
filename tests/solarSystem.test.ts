import { describe, expect, it } from 'vitest';
import { C_AU_DAY, DE440_GM_KM3_S2, GM_SUN, KM_PER_AU, gmFromKm3s2 } from '../src/physics/constants';
import { elementsFromState, stateFromElements } from '../src/physics/kepler';
import { Simulation } from '../src/physics/simulation';
import { NBodySystem } from '../src/physics/system';
import { DE421_J2000 } from '../src/scenes/de421State';
import { GM_EMB, PLANET_GM, STANDISH_J2000, heliocentricState, solarSystemBodies } from '../src/scenes/solarSystem';
import de421 from './fixtures/de421.json';
import { BASE } from './helpers';

const ARCSEC = Math.PI / 180 / 3600;

function solarSim(relativity: boolean): Simulation {
  const sys = NBodySystem.from(solarSystemBodies());
  return new Simulation(sys, {
    ...BASE,
    dt: 1,
    relativitySource: relativity ? sys.meta[0]!.id : null,
    c2: C_AU_DAY ** 2,
  });
}

/** Angle (arcsec) between the simulated and DE421 heliocentric positions of each body. */
function errors(s: Simulation, sample: (typeof de421.samples)[number]): Record<string, number> {
  const sys = s.system;
  const ref = sample.heliocentric as Record<string, number[]>;
  const out: Record<string, number> = {};
  for (let i = 1; i < sys.n; i++) {
    const name = sys.meta[i]!.name.toLowerCase();
    const r = ref[name]!;
    const d = Math.hypot(
      sys.x[3 * i]! - sys.x[0]! - r[0]!,
      sys.x[3 * i + 1]! - sys.x[1]! - r[1]!,
      sys.x[3 * i + 2]! - sys.x[2]! - r[2]!,
    );
    out[name] = d / Math.hypot(r[0]!, r[1]!, r[2]!) / ARCSEC;
  }
  return out;
}

describe('constants', () => {
  it('converts DE440 GM values to au³/day² (GM☉ ≈ 2.9591220828e-4)', () => {
    // DE421 quotes 2.959122082855911e-4 with its own, 0.3 m shorter au.
    expect(Math.abs(GM_SUN / 2.959122082855911e-4 - 1)).toBeLessThan(1e-11);
    expect(KM_PER_AU).toBe(149_597_870.7);
    expect(C_AU_DAY).toBeCloseTo(173.1446326742403, 9);
    expect(gmFromKm3s2(DE440_GM_KM3_S2.jupiter) / GM_SUN).toBeCloseTo(1 / 1047.348644, 9);
    expect(GM_EMB).toBeCloseTo(PLANET_GM.Earth! + PLANET_GM.Moon!, 20);
  });
});

describe('the Solar System scene against JPL DE421', () => {
  it('starts at the DE421 positions, moved to the barycentre', () => {
    const bodies = solarSystemBodies();
    expect(bodies.map((b) => b.name)).toEqual([
      'Sun',
      'Mercury',
      'Venus',
      'Earth',
      'Moon',
      'Mars',
      'Jupiter',
      'Saturn',
      'Uranus',
      'Neptune',
      'Pluto',
    ]);
    const sun = bodies[0]!;
    const earth = bodies[3]!;
    // Heliocentric Earth equals DE421's (the barycentre shift cancels).
    for (let k = 0; k < 3; k++) {
      expect(earth.x[k]! - sun.x[k]!).toBeCloseTo(DE421_J2000.earth!.x[k]! - DE421_J2000.sun!.x[k]!, 15);
    }
    const s = solarSim(true);
    expect(s.conservation().relativeMomentumError).toBe(0);
  });

  it('stays within 0.1″ of every planet for 150 years (relativity on)', () => {
    const s = solarSim(true);
    const worst: Record<string, number> = {};
    for (const sample of de421.samples) {
      s.integrate(sample.days);
      for (const [name, err] of Object.entries(errors(s, sample))) worst[name] = Math.max(worst[name] ?? 0, err);
    }
    for (const planet of ['mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto']) {
      expect(worst[planet], planet).toBeLessThan(0.1);
    }
    // The Moon, heliocentric, within a few arcseconds (Earth's shape and tides are not modelled).
    expect(worst.moon).toBeLessThan(5);
    // Relativity's energy terms are booked; what is left is the one-body approximation.
    expect(Math.abs(s.conservation().relativeEnergyError)).toBeLessThan(2e-11);
  }, 30_000);

  it('without relativity, Mercury drifts tens of arcseconds ahead in a century', () => {
    const s = solarSim(false);
    const sample = de421.samples.find((x) => x.days === 36525)!;
    s.integrate(sample.days);
    const e = errors(s, sample);
    expect(e.mercury).toBeGreaterThan(10);
    expect(e.jupiter).toBeLessThan(0.5);
    expect(Math.abs(s.conservation().relativeEnergyError)).toBeLessThan(1e-13);
  }, 30_000);

  it("agrees at J2000 with Standish's published elements to within their stated accuracy (arcminutes)", () => {
    for (const el of STANDISH_J2000) {
      const s = heliocentricState(el);
      const name = el.name.toLowerCase();
      // Standish's Earth row is the Earth–Moon barycentre.
      const ref = (b: string) => DE421_J2000[b]!.x;
      const target =
        name === 'earth'
          ? [0, 1, 2].map(
              (k) =>
                ref('earth')[k]! + (ref('moon')[k]! - ref('earth')[k]!) * (PLANET_GM.Moon! / GM_EMB) - ref('sun')[k]!,
            )
          : [0, 1, 2].map((k) => ref(name)[k]! - ref('sun')[k]!);
      const d = Math.hypot(s.x[0] - target[0]!, s.x[1] - target[1]!, s.x[2] - target[2]!);
      const angle = d / Math.hypot(target[0]!, target[1]!, target[2]!) / ARCSEC;
      expect(angle, el.name).toBeLessThan(el.name === 'Saturn' || el.name === 'Jupiter' ? 700 : 120);
    }
  });
});

describe('relativity', () => {
  it("advances Mercury's perihelion by 42.98″ per century, as general relativity predicts", () => {
    const a = STANDISH_J2000[0]!.a;
    const e = STANDISH_J2000[0]!.e;
    const mu = GM_SUN + PLANET_GM.Mercury!;
    const el = { a, e, i: 0, node: 0, peri: 0, M: 0 };
    const sys = NBodySystem.from([
      { name: 'Sun', color: '', kind: 'star', mu: GM_SUN, radius: 0, x: [0, 0, 0], v: [0, 0, 0] },
      { name: 'Mercury', color: '', kind: 'planet', mu: PLANET_GM.Mercury!, radius: 0, ...stateFromElements(mu, el) },
    ]);
    sys.moveToCentreOfMass();
    const s = new Simulation(sys, { ...BASE, dt: 1, relativitySource: sys.meta[0]!.id, c2: C_AU_DAY ** 2 });
    const peri = () => {
      const r: [number, number, number] = [sys.x[3]! - sys.x[0]!, sys.x[4]! - sys.x[1]!, sys.x[5]! - sys.x[2]!];
      const v: [number, number, number] = [sys.v[3]! - sys.v[0]!, sys.v[4]! - sys.v[1]!, sys.v[5]! - sys.v[2]!];
      return elementsFromState(mu, r, v).peri;
    };
    const T = 2 * Math.PI * Math.sqrt(a ** 3 / mu);
    const orbits = 415;
    const w0 = peri();
    s.integrate(orbits * T);
    const perCentury = ((peri() - w0) / ARCSEC) * (36525 / (orbits * T));
    const predicted = (((6 * Math.PI * mu) / (C_AU_DAY ** 2 * a * (1 - e * e))) * (36525 / T)) / ARCSEC;
    expect(predicted).toBeCloseTo(42.98, 2);
    expect(Math.abs(perCentury - predicted) / predicted).toBeLessThan(1e-4);
    expect(Math.abs(s.conservation().relativeEnergyError)).toBeLessThan(1e-13);
  });
});
