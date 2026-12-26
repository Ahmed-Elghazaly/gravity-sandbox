/**
 * Finds the probe's launch velocity for the gravity-assist scene.
 *
 * Run with `npm run find:assist`. For the launch date in ASSIST_LAUNCH, it
 * scans launch speeds and directions (relative to Earth, starting 0.01 au
 * out), then refines by coordinate search until the probe's closest
 * approach to Jupiter is 7 Jupiter radii on Jupiter's trailing side (which
 * adds energy) and the probe ends unbound from the Sun. It prints the
 * numbers to paste into src/scenes/scenes.ts.
 */
import { test } from 'vitest';
import { GM_SUN, MEAN_RADIUS_KM, auFromKm, KM_S_PER_AU_DAY } from '../src/physics/constants';
import { Simulation } from '../src/physics/simulation';
import { NBodySystem } from '../src/physics/system';
import { ASSIST_LAUNCH, assistPlanets } from '../src/scenes/scenes';

const RJ = auFromKm(MEAN_RADIUS_KM.jupiter);
const TARGET = 7;

function fly(speed: number, angle: number) {
  const planets = assistPlanets(ASSIST_LAUNCH.day);
  const e = planets[1]!;
  const dir = [Math.cos(angle), Math.sin(angle)] as const;
  const sys = NBodySystem.from([
    ...planets,
    {
      name: 'Probe',
      color: '#fff',
      kind: 'probe',
      mu: 0,
      radius: 0,
      x: [e.x[0] + 0.01 * dir[0], e.x[1] + 0.01 * dir[1], e.x[2]],
      v: [e.v[0] + speed * dir[0], e.v[1] + speed * dir[1], e.v[2]],
    },
  ]);
  const sim = new Simulation(sys, {
    integrator: 'ias15',
    dt: 1,
    collisions: 'none',
    restitution: 1,
    softening: 0,
    relativitySource: null,
    c2: 1,
  });
  let closest = Infinity;
  let trailing = false;
  while (sim.t < 365.25 * 4) {
    sim.step();
    const rx = sys.x[9]! - sys.x[6]!;
    const ry = sys.x[10]! - sys.x[7]!;
    const d = Math.hypot(rx, ry);
    if (d < closest) {
      closest = d;
      // Behind Jupiter: the offset points against Jupiter's velocity.
      trailing = rx * sys.v[6]! + ry * sys.v[7]! < 0;
    }
  }
  const rx = sys.x[9]! - sys.x[0]!;
  const ry = sys.x[10]! - sys.x[1]!;
  const vx = sys.v[9]! - sys.v[0]!;
  const vy = sys.v[10]! - sys.v[1]!;
  const energy = 0.5 * (vx * vx + vy * vy) - GM_SUN / Math.hypot(rx, ry);
  return { closest: closest / RJ, trailing, escapes: energy > 0 };
}

function cost(speed: number, angle: number): number {
  const r = fly(speed, angle);
  return Math.abs(r.closest - TARGET) + (r.trailing ? 0 : 50) + (r.escapes ? 0 : 100);
}

test('find the launch', () => {
  const planets = assistPlanets(ASSIST_LAUNCH.day);
  const along = Math.atan2(planets[1]!.v[1], planets[1]!.v[0]);
  let best = { speed: 0, angle: 0, c: Infinity };
  for (let speed = 0.005; speed <= 0.0072; speed += 0.0002) {
    for (let da = -0.5; da <= 0.5; da += 0.05) {
      const r = fly(speed, along + da);
      if (r.closest < 400 && r.closest < best.c) best = { speed, angle: along + da, c: r.closest };
    }
  }
  let { speed, angle } = best;
  let step = [1e-4, 0.02];
  let c = cost(speed, angle);
  for (let k = 0; k < 120 && step[0]! > 1e-13; k++) {
    let improved = false;
    for (const [ds, da] of [
      [step[0]!, 0],
      [-step[0]!, 0],
      [0, step[1]!],
      [0, -step[1]!],
    ] as const) {
      const v = cost(speed + ds, angle + da);
      if (v < c) {
        c = v;
        speed += ds;
        angle += da;
        improved = true;
      }
    }
    if (!improved) step = [step[0]! / 2, step[1]! / 2];
  }
  const r = fly(speed, angle);
  console.log(
    JSON.stringify(
      {
        day: ASSIST_LAUNCH.day,
        dx: [0.01 * Math.cos(angle), 0.01 * Math.sin(angle), 0],
        dv: [speed * Math.cos(angle), speed * Math.sin(angle), 0],
        speedKmS: speed * KM_S_PER_AU_DAY,
        result: r,
      },
      null,
      1,
    ),
  );
}, 1_800_000);
