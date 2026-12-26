/**
 * The real Solar System at J2000.0 (2000 January 1, 12:00 TDB).
 *
 * Starting states: JPL's DE421 ephemeris (Folkner, Williams & Boggs 2009),
 * read by scripts/de421-reference.py into de421State.ts. Masses (GM): DE440
 * (Park et al. 2021). Radii: IAU mean radii.
 *
 * Why not start from orbital elements? The published Keplerian elements
 * (Standish, JPL, kept here as STANDISH_J2000) are *mean* elements: a fit
 * that places each planet within about an arcminute over 1800–2050, not the
 * planet's instantaneous (osculating) orbit. Started as an N-body
 * simulation they drift by several degrees within a century (Saturn by
 * about 8°), because the fitted semi-major axes imply slightly wrong
 * periods. The tests check that the elements and DE421 agree at J2000 to
 * within the accuracy Standish quotes, and that the simulation started from
 * DE421 stays within a few hundredths of an arcsecond of DE421 for 150
 * years.
 */

import { DE440_GM_KM3_S2, GM_SUN, MEAN_RADIUS_KM, auFromKm, gmFromKm3s2 } from '../physics/constants';
import { DE421_J2000 } from './de421State';
import { stateFromElements } from '../physics/kepler';
import type { BodyInit } from '../physics/system';

const DEG = Math.PI / 180;

export interface StandishElements {
  name: string;
  a: number;
  e: number;
  I: number;
  L: number;
  varpi: number;
  node: number;
}

/**
 * E. M. Standish, "Keplerian Elements for Approximate Positions of the Major
 * Planets", JPL Solar System Dynamics, Table 1 (valid 1800–2050), values at
 * J2000 referred to the mean ecliptic and equinox of J2000 (au, degrees).
 * Earth is the Earth–Moon barycentre. ω = ϖ − Ω and M = L − ϖ.
 */
export const STANDISH_J2000: readonly StandishElements[] = [
  {
    name: 'Mercury',
    a: 0.38709927,
    e: 0.20563593,
    I: 7.00497902,
    L: 252.2503235,
    varpi: 77.45779628,
    node: 48.33076593,
  },
  {
    name: 'Venus',
    a: 0.72333566,
    e: 0.00677672,
    I: 3.39467605,
    L: 181.9790995,
    varpi: 131.60246718,
    node: 76.67984255,
  },
  { name: 'Earth', a: 1.00000261, e: 0.01671123, I: -0.00001531, L: 100.46457166, varpi: 102.93768193, node: 0 },
  { name: 'Mars', a: 1.52371034, e: 0.0933941, I: 1.84969142, L: -4.55343205, varpi: -23.94362959, node: 49.55953891 },
  {
    name: 'Jupiter',
    a: 5.202887,
    e: 0.04838624,
    I: 1.30439695,
    L: 34.39644051,
    varpi: 14.72847983,
    node: 100.47390909,
  },
  {
    name: 'Saturn',
    a: 9.53667594,
    e: 0.05386179,
    I: 2.48599187,
    L: 49.95424423,
    varpi: 92.59887831,
    node: 113.66242448,
  },
  {
    name: 'Uranus',
    a: 19.18916464,
    e: 0.04725744,
    I: 0.77263783,
    L: 313.23810451,
    varpi: 170.9542763,
    node: 74.01692503,
  },
  {
    name: 'Neptune',
    a: 30.06992276,
    e: 0.00859048,
    I: 1.77004347,
    L: -55.12002969,
    varpi: 44.96476227,
    node: 131.78422574,
  },
];

export const PLANET_GM: Record<string, number> = {
  Mercury: gmFromKm3s2(DE440_GM_KM3_S2.mercury),
  Venus: gmFromKm3s2(DE440_GM_KM3_S2.venus),
  Earth: gmFromKm3s2(DE440_GM_KM3_S2.earth),
  Moon: gmFromKm3s2(DE440_GM_KM3_S2.moon),
  Mars: gmFromKm3s2(DE440_GM_KM3_S2.mars),
  Jupiter: gmFromKm3s2(DE440_GM_KM3_S2.jupiter),
  Saturn: gmFromKm3s2(DE440_GM_KM3_S2.saturn),
  Uranus: gmFromKm3s2(DE440_GM_KM3_S2.uranus),
  Neptune: gmFromKm3s2(DE440_GM_KM3_S2.neptune),
  Pluto: gmFromKm3s2(DE440_GM_KM3_S2.pluto),
};

/** GM of the Earth–Moon barycentre (what the Standish "Earth" row describes). */
export const GM_EMB = gmFromKm3s2(DE440_GM_KM3_S2.earth + DE440_GM_KM3_S2.moon);

const RADIUS: Record<string, number> = {
  Mercury: MEAN_RADIUS_KM.mercury,
  Venus: MEAN_RADIUS_KM.venus,
  Earth: MEAN_RADIUS_KM.earth,
  Mars: MEAN_RADIUS_KM.mars,
  Jupiter: MEAN_RADIUS_KM.jupiter,
  Saturn: MEAN_RADIUS_KM.saturn,
  Uranus: MEAN_RADIUS_KM.uranus,
  Neptune: MEAN_RADIUS_KM.neptune,
  Moon: MEAN_RADIUS_KM.moon,
  Pluto: MEAN_RADIUS_KM.pluto,
};

export const PLANET_COLORS: Record<string, string> = {
  Sun: '#ffd36b',
  Mercury: '#b9b1a8',
  Venus: '#f0d9a6',
  Earth: '#6fb6ff',
  Mars: '#ff7a52',
  Jupiter: '#e8b98a',
  Saturn: '#f2dd9a',
  Uranus: '#9fe6ee',
  Neptune: '#6d8cff',
  Moon: '#d8d8d8',
  Pluto: '#d9b38c',
};

/** Heliocentric ecliptic state of one planet at J2000 from the Standish elements. */
export function heliocentricState(el: StandishElements): { x: [number, number, number]; v: [number, number, number] } {
  const mu = GM_SUN + (el.name === 'Earth' ? GM_EMB : PLANET_GM[el.name]!);
  return stateFromElements(mu, {
    a: el.a,
    e: el.e,
    i: el.I * DEG,
    node: el.node * DEG,
    peri: (el.varpi - el.node) * DEG,
    M: (el.L - el.varpi) * DEG,
  });
}

const ORDER = ['Sun', 'Mercury', 'Venus', 'Earth', 'Moon', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune', 'Pluto'];

/**
 * The Sun, eight planets, the Moon and Pluto at J2000 from DE421,
 * barycentric, ecliptic J2000. The small momentum left by the bodies DE421
 * includes and this list leaves out (asteroids) is removed so the
 * barycentre stays put.
 */
export function solarSystemBodies(): BodyInit[] {
  const bodies: BodyInit[] = ORDER.map((name) => {
    const s = DE421_J2000[name.toLowerCase()]!;
    const sun = name === 'Sun';
    return {
      name,
      color: PLANET_COLORS[name]!,
      kind: sun ? 'star' : name === 'Moon' ? 'moon' : 'planet',
      mu: sun ? GM_SUN : PLANET_GM[name]!,
      radius: auFromKm(sun ? MEAN_RADIUS_KM.sun : RADIUS[name]!),
      x: s.x,
      v: s.v,
    };
  });
  return toBarycentric(bodies);
}

/** Moves a list of bodies so their centre of mass is at rest at the origin. */
export function toBarycentric(bodies: BodyInit[]): BodyInit[] {
  let m = 0;
  const cx = [0, 0, 0];
  const cv = [0, 0, 0];
  for (const b of bodies) {
    m += b.mu;
    for (let k = 0; k < 3; k++) {
      cx[k]! += b.mu * b.x[k]!;
      cv[k]! += b.mu * b.v[k]!;
    }
  }
  return bodies.map((b) => ({
    ...b,
    x: [b.x[0] - cx[0]! / m, b.x[1] - cx[1]! / m, b.x[2] - cx[2]! / m],
    v: [b.v[0] - cv[0]! / m, b.v[1] - cv[1]! / m, b.v[2] - cv[2]! / m],
  }));
}
