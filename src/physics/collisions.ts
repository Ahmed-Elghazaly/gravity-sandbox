/**
 * Collisions between bodies of finite size.
 *
 * Detection: after every step, each pair's relative motion over the step is
 * taken as a straight line from its start to its end, and the pair collides
 * if the closest approach on that line comes within the sum of the radii.
 * This catches fast fly-throughs that a check at the end of the step alone
 * would miss.
 *
 * Resolution, one of:
 * - merge: the bodies become one, at their centre of mass, with their total
 *   mass and momentum and the combined volume. Mass, momentum and the
 *   centre of mass are conserved exactly; the kinetic energy of the relative
 *   motion and the orbital angular momentum of the pair go into heat and
 *   spin, which are not simulated, so the simulation books them separately.
 * - bounce: hard spheres with a coefficient of restitution (1 = elastic),
 *   applying an impulse along the line of centres. Momentum and angular
 *   momentum are conserved; energy too when elastic.
 * - none: bodies pass through each other (gravity is then softened only by
 *   the softening length).
 */

export type CollisionMode = 'merge' | 'bounce' | 'none';

export interface Contact {
  i: number;
  j: number;
  /** Fraction of the step at which the bodies were closest. */
  s: number;
}

/**
 * Pairs that touched during the step from xStart to x, sorted by when they
 * touched. Only pairs where both bodies have a radius are tested.
 */
export function findContacts(n: number, xStart: Float64Array, x: Float64Array, radius: Float64Array): Contact[] {
  const out: Contact[] = [];
  for (let i = 0; i < n; i++) {
    const ri = radius[i]!;
    if (ri <= 0) continue;
    for (let j = i + 1; j < n; j++) {
      const rj = radius[j]!;
      if (rj <= 0) continue;
      const R = ri + rj;
      // Relative position at the start (p) and its change over the step (d).
      const px = xStart[3 * j]! - xStart[3 * i]!;
      const py = xStart[3 * j + 1]! - xStart[3 * i + 1]!;
      const pz = xStart[3 * j + 2]! - xStart[3 * i + 2]!;
      const dx = x[3 * j]! - x[3 * i]! - px;
      const dy = x[3 * j + 1]! - x[3 * i + 1]! - py;
      const dz = x[3 * j + 2]! - x[3 * i + 2]! - pz;
      const dd = dx * dx + dy * dy + dz * dz;
      let s = dd > 0 ? -(px * dx + py * dy + pz * dz) / dd : 0;
      if (s < 0) s = 0;
      else if (s > 1) s = 1;
      const cx = px + s * dx;
      const cy = py + s * dy;
      const cz = pz + s * dz;
      if (cx * cx + cy * cy + cz * cz < R * R) out.push({ i, j, s });
    }
  }
  out.sort((a, b) => a.s - b.s);
  return out;
}

/**
 * Bounces bodies i and j (impulse along the line of centres at their current
 * positions) if they are approaching. Returns true if an impulse was applied.
 */
export function bounce(
  i: number,
  j: number,
  x: Float64Array,
  v: Float64Array,
  mu: Float64Array,
  restitution: number,
): boolean {
  const nx = x[3 * j]! - x[3 * i]!;
  const ny = x[3 * j + 1]! - x[3 * i + 1]!;
  const nz = x[3 * j + 2]! - x[3 * i + 2]!;
  const len = Math.hypot(nx, ny, nz);
  if (len === 0) return false;
  const ux = nx / len;
  const uy = ny / len;
  const uz = nz / len;
  const vn = (v[3 * j]! - v[3 * i]!) * ux + (v[3 * j + 1]! - v[3 * i + 1]!) * uy + (v[3 * j + 2]! - v[3 * i + 2]!) * uz;
  if (vn >= 0) return false; // separating already
  const mi = mu[i]!;
  const mj = mu[j]!;
  if (mi === 0 && mj === 0) return false;
  // Impulse per unit "G-mass", J = (1 + e) vn mi mj / (mi + mj).
  const wi = mi === 0 ? 1 : mj === 0 ? 0 : mj / (mi + mj);
  const wj = mj === 0 ? 1 : mi === 0 ? 0 : mi / (mi + mj);
  const k = (1 + restitution) * vn;
  v[3 * i] = v[3 * i]! + k * wi * ux;
  v[3 * i + 1] = v[3 * i + 1]! + k * wi * uy;
  v[3 * i + 2] = v[3 * i + 2]! + k * wi * uz;
  v[3 * j] = v[3 * j]! - k * wj * ux;
  v[3 * j + 1] = v[3 * j + 1]! - k * wj * uy;
  v[3 * j + 2] = v[3 * j + 2]! - k * wj * uz;
  return true;
}

export interface MergeResult {
  mu: number;
  radius: number;
  x: [number, number, number];
  v: [number, number, number];
  /** Index of the body that survives (the heavier; the lower index on a tie). */
  keep: number;
  /** Index of the body that is absorbed. */
  absorb: number;
}

/**
 * The single body that results from merging i and j. Test particles that hit
 * a massive body are absorbed without changing it.
 */
export function merged(
  i: number,
  j: number,
  x: Float64Array,
  v: Float64Array,
  mu: Float64Array,
  radius: Float64Array,
): MergeResult {
  const mi = mu[i]!;
  const mj = mu[j]!;
  const keepI = mi > mj || (mi === mj && radius[i]! >= radius[j]!);
  const keep = keepI ? i : j;
  const absorb = keepI ? j : i;
  const m = mi + mj;
  const pos: [number, number, number] = [0, 0, 0];
  const vel: [number, number, number] = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    if (m > 0) {
      pos[k] = (mi * x[3 * i + k]! + mj * x[3 * j + k]!) / m;
      vel[k] = (mi * v[3 * i + k]! + mj * v[3 * j + k]!) / m;
    } else {
      pos[k] = x[3 * keep + k]!;
      vel[k] = v[3 * keep + k]!;
    }
  }
  // Volume is conserved, except that a test particle adds no volume.
  const ri = radius[i]!;
  const rj = radius[j]!;
  let r: number;
  if (mi === 0 && mj > 0) r = rj;
  else if (mj === 0 && mi > 0) r = ri;
  else r = Math.cbrt(ri * ri * ri + rj * rj * rj);
  return { mu: m, radius: r, x: pos, v: vel, keep, absorb };
}
