/**
 * Saving and loading a system as JSON, so a drawn system can be kept and
 * shared. Loading checks everything: a file is untrusted input.
 */

import type { CollisionMode } from '../physics/collisions';
import type { IntegratorName } from '../physics/integrators';
import { GM_SUN } from '../physics/constants';
import type { BodyInit, BodyKind } from '../physics/system';

export const FORMAT = 'perihelion-system';
export const MAX_BODIES = 400;

export interface SavedSystem {
  format: typeof FORMAT;
  version: 1;
  /** Simulation time (days). */
  t: number;
  /** Scene it started from, for the date display. */
  scene: string;
  integrator: IntegratorName;
  collisions: CollisionMode;
  restitution: number;
  softening: number;
  relativity: boolean;
  /** Units: au, days, GM in au³/day² (mass in suns given for readability). */
  bodies: (BodyInit & { massSuns: number })[];
}

export function serialize(s: Omit<SavedSystem, 'format' | 'version' | 'bodies'> & { bodies: BodyInit[] }): string {
  return JSON.stringify(
    {
      format: FORMAT,
      version: 1,
      ...s,
      bodies: s.bodies.map((b) => ({ ...b, massSuns: b.mu / GM_SUN })),
    },
    null,
    1,
  );
}

const KINDS: readonly BodyKind[] = ['star', 'planet', 'moon', 'probe'];
const INTEGRATORS: readonly IntegratorName[] = ['ias15', 'yoshida4', 'leapfrog', 'rk4'];
const MODES: readonly CollisionMode[] = ['merge', 'bounce', 'none'];

export class SceneFileError extends Error {}

function num(v: unknown, what: string, min = -Infinity, max = Infinity): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max)
    throw new SceneFileError(`${what} is not a valid number`);
  return v;
}

function vec(v: unknown, what: string): [number, number, number] {
  if (!Array.isArray(v) || v.length !== 3) throw new SceneFileError(`${what} must have three numbers`);
  return [num(v[0], what, -1e7, 1e7), num(v[1], what, -1e7, 1e7), num(v[2], what, -1e7, 1e7)];
}

/** Parses and checks a saved system. Throws SceneFileError with a plain reason. */
export function parse(text: string): SavedSystem {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SceneFileError('the file is not JSON');
  }
  if (typeof raw !== 'object' || raw === null) throw new SceneFileError('the file is not a saved system');
  const o = raw as Record<string, unknown>;
  if (o.format !== FORMAT) throw new SceneFileError('the file is not a saved system');
  if (o.version !== 1) throw new SceneFileError('the file is from a newer version');
  if (!Array.isArray(o.bodies) || o.bodies.length === 0) throw new SceneFileError('the file has no bodies');
  if (o.bodies.length > MAX_BODIES) throw new SceneFileError(`the file has more than ${MAX_BODIES} bodies`);
  const bodies = o.bodies.map((b: unknown, i: number) => {
    if (typeof b !== 'object' || b === null) throw new SceneFileError(`body ${i + 1} is not valid`);
    const r = b as Record<string, unknown>;
    const name = typeof r.name === 'string' ? r.name.slice(0, 40) : `Body ${i + 1}`;
    const color = typeof r.color === 'string' && /^#[0-9a-f]{6}$/i.test(r.color) ? r.color : '#cccccc';
    const kind = KINDS.includes(r.kind as BodyKind) ? (r.kind as BodyKind) : 'planet';
    return {
      name,
      color,
      kind,
      mu: num(r.mu, `the mass of ${name}`, 0, 1e3),
      radius: num(r.radius, `the radius of ${name}`, 0, 100),
      x: vec(r.x, `the position of ${name}`),
      v: vec(r.v, `the velocity of ${name}`),
      massSuns: 0,
    };
  });
  return {
    format: FORMAT,
    version: 1,
    t: num(o.t, 'the time', -1e9, 1e9),
    scene: typeof o.scene === 'string' ? o.scene.slice(0, 40) : 'empty',
    integrator: INTEGRATORS.includes(o.integrator as IntegratorName) ? (o.integrator as IntegratorName) : 'ias15',
    collisions: MODES.includes(o.collisions as CollisionMode) ? (o.collisions as CollisionMode) : 'merge',
    restitution: typeof o.restitution === 'number' ? Math.min(1, Math.max(0, o.restitution)) : 1,
    softening: typeof o.softening === 'number' ? Math.min(1, Math.max(0, o.softening)) : 0,
    relativity: o.relativity === true,
    bodies,
  };
}
