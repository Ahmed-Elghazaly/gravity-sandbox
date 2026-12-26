/**
 * Turning a sketch into a body: size → radius and mass, arrow → velocity.
 *
 * Sizes are what you draw: the drawn circle is the body's collision radius.
 * Mass follows from size through a density for each kind of body, scaled so
 * that a star of radius 0.05 au has one solar mass, a planet of that radius
 * about one Jupiter mass and a moon of radius 0.02 au about one Earth mass. These are enlarged, toy
 * densities: at true densities anything big enough to draw would weigh as
 * much as a galaxy. Mass and radius can be changed exactly afterwards.
 *
 * The velocity arrow is read so that an arrow 1 au long is 1 au per
 * 58.13 days (29.8 km/s, the Earth's orbital speed), the natural speed unit
 * when lengths are in au and masses in suns.
 */

import { GM_SUN } from '../physics/constants';
import { CLASSIC_TIME_UNIT_DAYS } from '../scenes/scenes';
import type { BodyKind } from '../physics/system';

export const REFERENCE_RADIUS = 0.05;

/** Mass of a body of REFERENCE_RADIUS of each kind, in suns. */
export const DENSITY: Record<BodyKind, number> = {
  star: 1,
  planet: 0.001,
  moon: 0.00005,
  probe: 0,
};

/** Default drawn radius (au) when the size gesture is just a tap. */
export const DEFAULT_RADIUS: Record<BodyKind, number> = {
  star: 0.05,
  planet: 0.03,
  moon: 0.012,
  probe: 0.002,
};

export function massFromRadius(kind: BodyKind, radius: number): number {
  return GM_SUN * DENSITY[kind] * (radius / REFERENCE_RADIUS) ** 3;
}

/** Inverse of massFromRadius, for when the user sets a mass. */
export function radiusFromMass(kind: BodyKind, mu: number): number {
  const d = DENSITY[kind];
  if (d === 0) return DEFAULT_RADIUS.probe;
  return REFERENCE_RADIUS * Math.cbrt(mu / (GM_SUN * d));
}

/** Converts an arrow length (au, in the view) to a speed (au/day). */
export const ARROW_SPEED = 1 / CLASSIC_TIME_UNIT_DAYS;

/**
 * Velocity for a circular orbit about a primary: speed √(G(M + m)/d),
 * perpendicular to the line to the primary, turning counterclockwise
 * (seen from above) unless clockwise is asked for.
 */
export function circularVelocity(
  pos: readonly [number, number, number],
  primaryPos: readonly [number, number, number],
  primaryVel: readonly [number, number, number],
  muTotal: number,
  clockwise = false,
): [number, number, number] {
  const dx = pos[0] - primaryPos[0];
  const dy = pos[1] - primaryPos[1];
  const d = Math.hypot(dx, dy, pos[2] - primaryPos[2]);
  if (d === 0 || muTotal <= 0) return [primaryVel[0], primaryVel[1], primaryVel[2]];
  const v = Math.sqrt(muTotal / d);
  const ph = Math.hypot(dx, dy) || 1;
  const s = clockwise ? -1 : 1;
  return [primaryVel[0] - (s * v * dy) / ph, primaryVel[1] + (s * v * dx) / ph, primaryVel[2]];
}

/** Escape speed √(2G(M + m)/d) from a primary at distance d. */
export function escapeSpeed(muTotal: number, d: number): number {
  return Math.sqrt((2 * muTotal) / d);
}

const NAMES: Record<BodyKind, readonly string[]> = {
  star: ['Nova', 'Vega', 'Altair', 'Lyra', 'Cygna', 'Hesper', 'Solis', 'Ember'],
  planet: [
    'Aster',
    'Brume',
    'Cinder',
    'Dune',
    'Ember',
    'Fjord',
    'Gale',
    'Halo',
    'Iris',
    'Juno',
    'Kestrel',
    'Lumen',
    'Moss',
    'Nimbus',
    'Opal',
    'Pyre',
    'Quill',
    'Rune',
    'Sable',
    'Tarn',
  ],
  moon: ['Pebble', 'Wisp', 'Ash', 'Bead', 'Mote', 'Glint', 'Dew', 'Flint'],
  probe: ['Probe'],
};

/** A name for the next body of a kind that isn't already taken. */
export function nextName(kind: BodyKind, taken: ReadonlySet<string>): string {
  const list = NAMES[kind];
  for (let round = 1; round < 1000; round++) {
    for (const n of list) {
      const name = round === 1 ? n : `${n} ${round}`;
      if (!taken.has(name)) return name;
    }
  }
  return `${list[0]} ${Date.now()}`;
}

export const KIND_COLORS: Record<BodyKind, readonly string[]> = {
  star: ['#ffd36b', '#ffb36b', '#ffe9a8', '#a8c8ff', '#ff8f6b'],
  planet: ['#6fb6ff', '#7fe0b0', '#ff7a52', '#e0b0ff', '#ffd07a', '#9fe6ee', '#ff9fc0'],
  moon: ['#d8d8d8', '#c8bba8', '#a8b8c8'],
  probe: ['#ffffff'],
};

export function colorFor(kind: BodyKind, index: number): string {
  const list = KIND_COLORS[kind];
  return list[index % list.length]!;
}
