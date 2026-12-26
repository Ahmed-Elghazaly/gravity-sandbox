import { NBodySystem, type BodyInit } from '../src/physics/system';
import { Simulation, type SimOptions } from '../src/physics/simulation';

export const BASE: SimOptions = {
  integrator: 'ias15',
  dt: 0.01,
  collisions: 'none',
  restitution: 1,
  softening: 0,
  relativitySource: null,
  c2: 1,
};

/** Bodies in G = 1 units: mu = m. */
export function g1(
  bodies: readonly { m: number; x: readonly number[]; v: readonly number[]; r?: number }[],
): BodyInit[] {
  return bodies.map((b, i) => ({
    name: `b${i}`,
    color: '#fff',
    kind: b.m > 0 ? 'planet' : 'probe',
    mu: b.m,
    radius: b.r ?? 0,
    x: [b.x[0]!, b.x[1]!, b.x[2] ?? 0],
    v: [b.v[0]!, b.v[1]!, b.v[2] ?? 0],
  }));
}

export function sim(bodies: BodyInit[], options: Partial<SimOptions> = {}): Simulation {
  return new Simulation(NBodySystem.from(bodies), { ...BASE, ...options });
}

export function maxAbsDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]! - b[i]!));
  return m;
}

/** Interleaved [x,y,z,vx,vy,vz] per body from a simulation. */
export function stateOf(s: Simulation): number[][] {
  const sys = s.system;
  return sys.meta.map((_, i) => [
    sys.x[3 * i]!,
    sys.x[3 * i + 1]!,
    sys.x[3 * i + 2]!,
    sys.v[3 * i]!,
    sys.v[3 * i + 1]!,
    sys.v[3 * i + 2]!,
  ]);
}
