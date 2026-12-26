/**
 * Gravitational accelerations and the matching energy.
 *
 * Newtonian gravity with optional Plummer softening ε:
 *
 *   a_i = Σ_j μ_j (x_j − x_i) / (|x_j − x_i|² + ε²)^{3/2}
 *
 * whose potential is −μ_i μ_j / √(r² + ε²), so energy stays exactly
 * conserved with softening on (the energy below uses the same potential).
 *
 * Optional general relativity, as the first post-Newtonian correction for
 * one dominant body (the Sun), in harmonic coordinates (the form used by
 * JPL's ephemerides in the one-body limit; Anderson et al. 1975):
 *
 *   a_GR = GM / (c² r³) · [ (4GM/r − v²) r + 4 (r·v) v ]
 *
 * with r and v relative to the Sun. It gives Mercury its extra 43″ per
 * century of perihelion advance and, unlike simpler potential-only stand-ins,
 * also the right orbital periods for a given starting state. The reaction on
 * the Sun keeps total momentum conserved. It depends on velocity, so the
 * conserved energy gains the matching 1PN terms (see relativisticEnergy).
 */

export interface ForceModel {
  /** Plummer softening length squared (au²). 0 for exact Newtonian gravity. */
  softening2: number;
  /** Index of the body that sources the relativistic term, or −1 for none. */
  grSource: number;
  /** Speed of light squared in the simulation's units (au²/day²). */
  c2: number;
}

export const NEWTONIAN: ForceModel = { softening2: 0, grSource: -1, c2: 1 };

/**
 * Writes the acceleration of every body into out (length 3n).
 * Test particles (μ = 0) feel gravity but pull nothing; pairs of test
 * particles are skipped entirely.
 */
export function accelerations(
  n: number,
  x: Float64Array,
  v: Float64Array,
  mu: Float64Array,
  model: ForceModel,
  out: Float64Array,
): void {
  out.fill(0, 0, 3 * n);
  const eps2 = model.softening2;
  for (let i = 0; i < n; i++) {
    const mi = mu[i]!;
    const xi = x[3 * i]!;
    const yi = x[3 * i + 1]!;
    const zi = x[3 * i + 2]!;
    let axi = 0;
    let ayi = 0;
    let azi = 0;
    for (let j = i + 1; j < n; j++) {
      const mj = mu[j]!;
      if (mi === 0 && mj === 0) continue;
      const dx = x[3 * j]! - xi;
      const dy = x[3 * j + 1]! - yi;
      const dz = x[3 * j + 2]! - zi;
      const r2 = dx * dx + dy * dy + dz * dz + eps2;
      if (r2 === 0) continue;
      const inv = 1 / (r2 * Math.sqrt(r2));
      const fi = mj * inv;
      axi += fi * dx;
      ayi += fi * dy;
      azi += fi * dz;
      const fj = mi * inv;
      out[3 * j] = out[3 * j]! - fj * dx;
      out[3 * j + 1] = out[3 * j + 1]! - fj * dy;
      out[3 * j + 2] = out[3 * j + 2]! - fj * dz;
    }
    out[3 * i] = out[3 * i]! + axi;
    out[3 * i + 1] = out[3 * i + 1]! + ayi;
    out[3 * i + 2] = out[3 * i + 2]! + azi;
  }
  const s = model.grSource;
  if (s >= 0 && s < n) addRelativity(n, x, v, mu, s, model.c2, out);
}

/** Adds the 1PN correction around source s (see the header). */
function addRelativity(
  n: number,
  x: Float64Array,
  v: Float64Array,
  mu: Float64Array,
  s: number,
  c2: number,
  out: Float64Array,
): void {
  const ms = mu[s]!;
  for (let i = 0; i < n; i++) {
    if (i === s) continue;
    const rx = x[3 * i]! - x[3 * s]!;
    const ry = x[3 * i + 1]! - x[3 * s + 1]!;
    const rz = x[3 * i + 2]! - x[3 * s + 2]!;
    const vx = v[3 * i]! - v[3 * s]!;
    const vy = v[3 * i + 1]! - v[3 * s + 1]!;
    const vz = v[3 * i + 2]! - v[3 * s + 2]!;
    const r2 = rx * rx + ry * ry + rz * rz;
    if (r2 === 0) continue;
    const r = Math.sqrt(r2);
    const v2 = vx * vx + vy * vy + vz * vz;
    const rv = rx * vx + ry * vy + rz * vz;
    // GM of the pair, so that each Sun–planet pair moves exactly as a test
    // particle around GM_total (the one-body limit of the 1PN equations).
    const mt = ms + mu[i]!;
    const k = mt / (c2 * r2 * r);
    const A = k * ((4 * mt) / r - v2);
    const B = 4 * k * rv;
    const ax = A * rx + B * vx;
    const ay = A * ry + B * vy;
    const az = A * rz + B * vz;
    // Shared so that the relative acceleration is exactly a_GR and the
    // momentum change of the pair is zero.
    const wi = ms / (ms + mu[i]!);
    const ws = mu[i]! / (ms + mu[i]!);
    out[3 * i] = out[3 * i]! + wi * ax;
    out[3 * i + 1] = out[3 * i + 1]! + wi * ay;
    out[3 * i + 2] = out[3 * i + 2]! + wi * az;
    out[3 * s] = out[3 * s]! - ws * ax;
    out[3 * s + 1] = out[3 * s + 1]! - ws * ay;
    out[3 * s + 2] = out[3 * s + 2]! - ws * az;
  }
}

/**
 * Newtonian potential energy times G (μ-weighted), consistent with the
 * softened gravity in accelerations().
 * Because every body carries μ = G·m instead of m, all the energies and
 * momenta here are G times the physical ones, which leaves relative errors
 * unchanged.
 */
export function potentialEnergy(n: number, x: Float64Array, mu: Float64Array, model: ForceModel): number {
  let pe = 0;
  const eps2 = model.softening2;
  for (let i = 0; i < n; i++) {
    const mi = mu[i]!;
    if (mi === 0) continue;
    for (let j = i + 1; j < n; j++) {
      const mj = mu[j]!;
      if (mj === 0) continue;
      const dx = x[3 * j]! - x[3 * i]!;
      const dy = x[3 * j + 1]! - x[3 * i + 1]!;
      const dz = x[3 * j + 2]! - x[3 * i + 2]!;
      const r2 = dx * dx + dy * dy + dz * dz + eps2;
      if (r2 === 0) continue;
      pe -= (mi * mj) / Math.sqrt(r2);
    }
  }
  return pe;
}

export function kineticEnergy(n: number, v: Float64Array, mu: Float64Array): number {
  let ke = 0;
  for (let i = 0; i < n; i++) {
    const vx = v[3 * i]!;
    const vy = v[3 * i + 1]!;
    const vz = v[3 * i + 2]!;
    ke += 0.5 * mu[i]! * (vx * vx + vy * vy + vz * vz);
  }
  return ke;
}

/** Total μ-weighted momentum. */
export function momentum(n: number, v: Float64Array, mu: Float64Array): [number, number, number] {
  const p: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) p[k]! += mu[i]! * v[3 * i + k]!;
  return p;
}

/** Total μ-weighted angular momentum about the origin. */
export function angularMomentum(
  n: number,
  x: Float64Array,
  v: Float64Array,
  mu: Float64Array,
): [number, number, number] {
  let lx = 0;
  let ly = 0;
  let lz = 0;
  for (let i = 0; i < n; i++) {
    const m = mu[i]!;
    const px = x[3 * i]!;
    const py = x[3 * i + 1]!;
    const pz = x[3 * i + 2]!;
    const vx = v[3 * i]!;
    const vy = v[3 * i + 1]!;
    const vz = v[3 * i + 2]!;
    lx += m * (py * vz - pz * vy);
    ly += m * (pz * vx - px * vz);
    lz += m * (px * vy - py * vx);
  }
  return [lx, ly, lz];
}

/**
 * The 1PN terms of the conserved energy for the relativistic correction
 * around source s (test-particle limit, harmonic coordinates), μ-weighted:
 *
 *   Σ μ_i/c² · ( 3/8 v⁴ + 3/2 GM v²/r + 1/2 (GM/r)² )
 *
 * with r, v relative to the source, weighted by each pair's reduced mass to
 * match how accelerations() shares the correction. Added to the Newtonian
 * energy, this is what the relativistic equations of motion conserve (up to
 * the coupling between the planets' own pulls and the correction, which is
 * of order 10⁻¹¹ of the energy and below).
 */
export function relativisticEnergy(
  n: number,
  x: Float64Array,
  v: Float64Array,
  mu: Float64Array,
  model: ForceModel,
): number {
  const s = model.grSource;
  if (s < 0 || s >= n) return 0;
  const ms = mu[s]!;
  let e = 0;
  for (let i = 0; i < n; i++) {
    if (i === s || mu[i] === 0) continue;
    const rx = x[3 * i]! - x[3 * s]!;
    const ry = x[3 * i + 1]! - x[3 * s + 1]!;
    const rz = x[3 * i + 2]! - x[3 * s + 2]!;
    const vx = v[3 * i]! - v[3 * s]!;
    const vy = v[3 * i + 1]! - v[3 * s + 1]!;
    const vz = v[3 * i + 2]! - v[3 * s + 2]!;
    const r = Math.hypot(rx, ry, rz);
    if (r === 0) continue;
    const v2 = vx * vx + vy * vy + vz * vz;
    const u = (ms + mu[i]!) / r;
    const reduced = (mu[i]! * ms) / (mu[i]! + ms);
    e += (reduced / model.c2) * ((3 / 8) * v2 * v2 + 1.5 * u * v2 + 0.5 * u * u);
  }
  return e;
}
