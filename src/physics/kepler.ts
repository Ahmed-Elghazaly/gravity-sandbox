/**
 * Two-body (Keplerian) orbits: Kepler's equation, conversions between
 * orbital elements and state vectors, and exact two-body propagation.
 * Used to build scenes from published elements, to show a body's orbit in
 * the inspector and, in the tests, as the exact answer the integrators are
 * checked against.
 */

export type Vec3 = [number, number, number];

export interface Elements {
  /** Semi-major axis (negative for hyperbolic orbits). */
  a: number;
  /** Eccentricity. */
  e: number;
  /** Inclination (radians). */
  i: number;
  /** Longitude of the ascending node Ω (radians). */
  node: number;
  /** Argument of periapsis ω (radians). */
  peri: number;
  /** Mean anomaly M (radians). For hyperbolic orbits, the hyperbolic mean anomaly. */
  M: number;
}

const TAU = 2 * Math.PI;

/** Wraps an angle to [0, 2π). */
export function wrap(angle: number): number {
  const a = angle % TAU;
  return a < 0 ? a + TAU : a;
}

/**
 * Solves Kepler's equation M = E − e sin E for the eccentric anomaly E
 * (0 ≤ e < 1), by Newton–Raphson from a starting guess that converges for
 * every e (Danby's E₀ = M + 0.85 e·sign(sin M)), to full double precision.
 */
export function eccentricAnomaly(M: number, e: number): number {
  if (!(e >= 0 && e < 1)) throw new RangeError(`elliptic eccentricity must be in [0, 1), got ${e}`);
  const m = wrap(M + Math.PI) - Math.PI; // to [-π, π)
  let E = m + 0.85 * e * Math.sign(Math.sin(m) || 1);
  for (let k = 0; k < 50; k++) {
    const f = E - e * Math.sin(E) - m;
    const fp = 1 - e * Math.cos(E);
    const fpp = e * Math.sin(E);
    // Halley's step, cubically convergent.
    const d = -f / (fp - (0.5 * f * fpp) / fp);
    E += d;
    if (Math.abs(d) < 1e-15 * (1 + Math.abs(E))) break;
  }
  return E + (M - m);
}

/** Solves M = e sinh H − H for the hyperbolic anomaly H (e > 1). */
export function hyperbolicAnomaly(M: number, e: number): number {
  if (!(e > 1)) throw new RangeError(`hyperbolic eccentricity must be > 1, got ${e}`);
  let H = Math.asinh(M / e);
  if (Math.abs(M) > 6 * e) H = Math.sign(M) * Math.log((2 * Math.abs(M)) / e);
  for (let k = 0; k < 100; k++) {
    const f = e * Math.sinh(H) - H - M;
    const fp = e * Math.cosh(H) - 1;
    const fpp = e * Math.sinh(H);
    const d = -f / (fp - (0.5 * f * fpp) / fp);
    H += d;
    if (Math.abs(d) < 1e-15 * (1 + Math.abs(H))) break;
  }
  return H;
}

/** True anomaly from mean anomaly. */
export function trueAnomaly(M: number, e: number): number {
  if (e < 1) {
    const E = eccentricAnomaly(M, e);
    return 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
  }
  const H = hyperbolicAnomaly(M, e);
  return 2 * Math.atan(Math.sqrt((e + 1) / (e - 1)) * Math.tanh(H / 2));
}

/** Rotates a vector in the orbital plane (periapsis along x) into the reference frame. */
function toFrame(px: number, py: number, el: Elements): Vec3 {
  const cO = Math.cos(el.node);
  const sO = Math.sin(el.node);
  const cw = Math.cos(el.peri);
  const sw = Math.sin(el.peri);
  const ci = Math.cos(el.i);
  const si = Math.sin(el.i);
  return [
    (cO * cw - sO * sw * ci) * px + (-cO * sw - sO * cw * ci) * py,
    (sO * cw + cO * sw * ci) * px + (-sO * sw + cO * cw * ci) * py,
    sw * si * px + cw * si * py,
  ];
}

/** Position and velocity relative to the central body, for gravitational parameter mu. */
export function stateFromElements(mu: number, el: Elements): { x: Vec3; v: Vec3 } {
  const { a, e } = el;
  if (e === 1) throw new RangeError('parabolic orbits are not supported; use e slightly above or below 1');
  if ((e < 1 && !(a > 0)) || (e > 1 && !(a < 0))) throw new RangeError('a must be > 0 for e < 1 and < 0 for e > 1');
  let px: number;
  let py: number;
  let vx: number;
  let vy: number;
  if (e < 1) {
    const E = eccentricAnomaly(el.M, e);
    const cE = Math.cos(E);
    const sE = Math.sin(E);
    const sq = Math.sqrt(1 - e * e);
    px = a * (cE - e);
    py = a * sq * sE;
    // a·dE/dt, from dE/dt = n / (1 − e cos E).
    const aEdot = Math.sqrt(mu / a) / (1 - e * cE);
    vx = -sE * aEdot;
    vy = sq * cE * aEdot;
  } else {
    const H = hyperbolicAnomaly(el.M, e);
    const cH = Math.cosh(H);
    const sH = Math.sinh(H);
    const A = -a;
    const sq = Math.sqrt(e * e - 1);
    px = A * (e - cH);
    py = A * sq * sH;
    // |a|·dH/dt, from dH/dt = n / (e cosh H − 1).
    const aHdot = Math.sqrt(mu / A) / (e * cH - 1);
    vx = -sH * aHdot;
    vy = sq * cH * aHdot;
  }
  return { x: toFrame(px, py, el), v: toFrame(vx, vy, el) };
}

export interface OrbitInfo extends Elements {
  /** True anomaly ν (radians). */
  nu: number;
  /** Specific orbital energy v²/2 − μ/r. */
  energy: number;
  /** Periapsis distance. */
  periapsis: number;
  /** Apoapsis distance (Infinity if unbound). */
  apoapsis: number;
  /** Orbital period (Infinity if unbound). */
  period: number;
  /** Specific angular momentum vector. */
  h: Vec3;
}

/** Orbital elements of a body relative to a central body, from relative position and velocity. */
export function elementsFromState(mu: number, x: Vec3, v: Vec3): OrbitInfo {
  const r = Math.hypot(x[0], x[1], x[2]);
  const v2 = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
  const h: Vec3 = [x[1] * v[2] - x[2] * v[1], x[2] * v[0] - x[0] * v[2], x[0] * v[1] - x[1] * v[0]];
  const hn = Math.hypot(h[0], h[1], h[2]);
  const energy = v2 / 2 - mu / r;
  const a = -mu / (2 * energy);
  // Eccentricity vector e = (v × h)/μ − r̂.
  const ev: Vec3 = [
    (v[1] * h[2] - v[2] * h[1]) / mu - x[0] / r,
    (v[2] * h[0] - v[0] * h[2]) / mu - x[1] / r,
    (v[0] * h[1] - v[1] * h[0]) / mu - x[2] / r,
  ];
  const e = Math.hypot(ev[0], ev[1], ev[2]);
  const i = hn > 0 ? Math.acos(Math.max(-1, Math.min(1, h[2] / hn))) : 0;
  // Node vector n = ẑ × h.
  const nx = -h[1];
  const ny = h[0];
  const nn = Math.hypot(nx, ny);
  const planar = nn < 1e-14 * Math.max(hn, 1e-300);
  const node = planar ? 0 : wrap(Math.atan2(ny, nx));
  let peri: number;
  let nu: number;
  if (e < 1e-14) {
    // Circular: measure the anomaly from the node (or from x if also planar).
    peri = 0;
    if (planar) nu = wrap(Math.atan2(x[1], x[0]) * Math.sign(h[2] || 1));
    else nu = wrap(angleBetween([nx, ny, 0], x, h));
  } else {
    if (planar) peri = wrap(Math.atan2(ev[1], ev[0]) * Math.sign(h[2] || 1));
    else peri = wrap(angleBetween([nx, ny, 0], ev, h));
    nu = wrap(angleBetween(ev, x, h));
  }
  let M: number;
  if (e < 1) {
    const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));
    M = wrap(E - e * Math.sin(E));
  } else {
    const signed = nu > Math.PI ? nu - TAU : nu;
    const H = 2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(signed / 2));
    M = e * Math.sinh(H) - H;
  }
  const periapsis = (hn * hn) / mu / (1 + e);
  const bound = energy < 0;
  return {
    a,
    e,
    i,
    node,
    peri,
    M,
    nu,
    energy,
    periapsis,
    apoapsis: bound ? a * (1 + e) : Infinity,
    period: bound ? TAU * Math.sqrt((a * a * a) / mu) : Infinity,
    h,
  };
}

/** Signed angle from u to w, measured about axis (both perpendicular to it). */
function angleBetween(u: Vec3, w: Vec3, axis: Vec3): number {
  const cx = u[1] * w[2] - u[2] * w[1];
  const cy = u[2] * w[0] - u[0] * w[2];
  const cz = u[0] * w[1] - u[1] * w[0];
  const s = Math.hypot(cx, cy, cz) * Math.sign(cx * axis[0] + cy * axis[1] + cz * axis[2] || 1);
  const c = u[0] * w[0] + u[1] * w[1] + u[2] * w[2];
  return Math.atan2(s, c);
}

/** Exact two-body propagation of a relative state by time dt (elliptic or hyperbolic). */
export function propagate(mu: number, x: Vec3, v: Vec3, dt: number): { x: Vec3; v: Vec3 } {
  const el = elementsFromState(mu, x, v);
  const n = Math.sqrt(mu / Math.abs(el.a * el.a * el.a));
  return stateFromElements(mu, { ...el, M: el.M + n * dt });
}
