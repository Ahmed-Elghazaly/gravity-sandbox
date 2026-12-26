/**
 * Which body does each body orbit? Needed to show a moon's orbit around its
 * planet rather than around the Sun, which pulls on the Moon harder than the
 * Earth does but is not what it circles.
 *
 * Rule: a body's primary is the heavier body with the smallest Hill sphere
 * that contains it, r_H = d·(m / 3M)^(1/3), where d is that body's distance
 * from its own primary of mass M. Bodies inside no Hill sphere orbit the
 * heaviest body. This is the usual hierarchical rule of thumb; it is only
 * used for display, never by the physics.
 */

export function primaries(n: number, x: Float64Array, mu: Float64Array): Int32Array {
  const out = new Int32Array(n).fill(-1);
  if (n === 0) return out;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => mu[b]! - mu[a]! || a - b);
  const heaviest = order[0]!;
  const hill = new Float64Array(n).fill(Infinity);
  for (const i of order) {
    if (i === heaviest) continue;
    let best = heaviest;
    let bestHill = Infinity;
    for (const j of order) {
      if (j === i) continue;
      if (!(mu[j]! > mu[i]!)) break; // order is by mass: no heavier bodies left
      if (j === heaviest) continue;
      const h = hill[j]!;
      if (!(h < bestHill)) continue;
      const d = dist(x, i, j);
      if (d < h) {
        best = j;
        bestHill = h;
      }
    }
    out[i] = mu[best]! > 0 ? best : -1;
    // This body's own Hill sphere, for lighter bodies to fall into.
    const p = out[i];
    if (p >= 0 && mu[i]! > 0) hill[i] = dist(x, i, p) * Math.cbrt(mu[i]! / (3 * mu[p]!));
  }
  return out;
}

function dist(x: Float64Array, i: number, j: number): number {
  return Math.hypot(x[3 * i]! - x[3 * j]!, x[3 * i + 1]! - x[3 * j + 1]!, x[3 * i + 2]! - x[3 * j + 2]!);
}
