/**
 * The preset scenes. Every scene works in astronomical units, days and GM
 * (au³/day²), like the rest of the app.
 *
 * The classic problems of celestial mechanics are usually stated in units
 * with G = 1. Here they are scaled to stars of one solar mass with lengths
 * in au, which makes their time unit 1/√(GM☉) = 58.13 days
 * (CLASSIC_TIME_UNIT_DAYS). The dynamics are identical up to that scale.
 */

import { GM_JUPITER, GM_SUN, MEAN_RADIUS_KM, auFromKm, gmFromKm3s2, DE440_GM_KM3_S2 } from '../physics/constants';
import { stateFromElements } from '../physics/kepler';
import { Simulation, type SimOptions } from '../physics/simulation';
import { NBodySystem, type BodyInit } from '../physics/system';
import { mulberry32 } from './random';
import { DE421_J2000 } from './de421State';
import { PLANET_COLORS, solarSystemBodies, toBarycentric } from './solarSystem';

/** The time unit of the G = 1 problems when lengths are au and masses are solar masses. */
export const CLASSIC_TIME_UNIT_DAYS = 1 / Math.sqrt(GM_SUN);
/** The velocity unit of the G = 1 problems in au/day. */
const CLASSIC_SPEED = Math.sqrt(GM_SUN);

export type SceneId =
  | 'solar-system'
  | 'figure-eight'
  | 'gravity-assist'
  | 'pythagorean'
  | 'trojans'
  | 'planet-crash'
  | 'accretion'
  | 'kepler'
  | 'binary-star'
  | 'empty';

export interface SceneView {
  /** Width of the view in au. */
  span: number;
  /** Centre of the view (au), if not the origin. */
  centre?: [number, number];
  /** Name of a body to follow, if any. */
  follow?: string;
  /** Frame to draw in. */
  frame?: 'inertial' | 'follow' | 'rotating';
  /** Tilt of the view away from straight down, in degrees. */
  tilt?: number;
}

export interface Scene {
  id: SceneId;
  title: string;
  /** One line for the scene list. */
  blurb: string;
  /** Paragraphs for the scene panel: what to watch for and what it shows. */
  about: string[];
  /** Where the numbers come from. */
  sources: string[];
  build(): BodyInit[];
  options: Partial<SimOptions> & { relativity?: boolean };
  view: SceneView;
  /** Simulated days per real second at the start. */
  speed: number;
  /** If set, the calendar date can be shown: days after J2000.0 at t = 0. */
  epoch?: number;
  /** Whether radii are true to life or enlarged so collisions can happen at this scale. */
  sizes: 'true' | 'enlarged';
  /** Name of a body whose equal-area sectors to draw (Kepler's second law). */
  areasFor?: string;
  /** Default trail length in samples. */
  trail?: number;
}

const SUN_RADIUS = auFromKm(MEAN_RADIUS_KM.sun);

function body(
  name: string,
  color: string,
  kind: BodyInit['kind'],
  mu: number,
  radius: number,
  x: readonly [number, number, number],
  v: readonly [number, number, number],
): BodyInit {
  return { name, color, kind, mu, radius, x, v };
}

/** A body on a Keplerian orbit around a central body at the origin at rest. */
function orbiting(
  name: string,
  color: string,
  kind: BodyInit['kind'],
  mu: number,
  radius: number,
  centralMu: number,
  el: { a: number; e?: number; i?: number; node?: number; peri?: number; M?: number },
): BodyInit {
  const s = stateFromElements(centralMu + mu, {
    a: el.a,
    e: el.e ?? 0,
    i: el.i ?? 0,
    node: el.node ?? 0,
    peri: el.peri ?? 0,
    M: el.M ?? 0,
  });
  return body(name, color, kind, mu, radius, s.x, s.v);
}

// ----- Figure-eight ---------------------------------------------------------

/**
 * Initial conditions of the figure-eight choreography found by C. Moore
 * (1993) and proved to exist by A. Chenciner & R. Montgomery (2000), as
 * computed by C. Simó: equal masses, G = 1, period 6.32591398.
 */
export const FIGURE_EIGHT = {
  x1: [0.97000436, -0.24308753] as const,
  v3: [-0.93240737, -0.86473146] as const,
  period: 6.32591398,
};

function figureEight(): BodyInit[] {
  const { x1, v3 } = FIGURE_EIGHT;
  const s = CLASSIC_SPEED;
  const colors = ['#ffcf6b', '#7fd1ff', '#ff8fb1'];
  return [
    body('Star A', colors[0]!, 'star', GM_SUN, SUN_RADIUS, [x1[0], x1[1], 0], [(-v3[0] / 2) * s, (-v3[1] / 2) * s, 0]),
    body(
      'Star B',
      colors[1]!,
      'star',
      GM_SUN,
      SUN_RADIUS,
      [-x1[0], -x1[1], 0],
      [(-v3[0] / 2) * s, (-v3[1] / 2) * s, 0],
    ),
    body('Star C', colors[2]!, 'star', GM_SUN, SUN_RADIUS, [0, 0, 0], [v3[0] * s, v3[1] * s, 0]),
  ];
}

// ----- Pythagorean three-body problem ---------------------------------------

/**
 * Burrau's problem (1913): masses 3, 4 and 5 at rest at the corners of a
 * 3-4-5 right triangle, each opposite the side of its own length. Solved
 * numerically by V. Szebehely & C. F. Peters (1967).
 */
export const PYTHAGOREAN = [
  { m: 3, x: [1, 3] },
  { m: 4, x: [-2, -1] },
  { m: 5, x: [1, -1] },
] as const;

function pythagorean(): BodyInit[] {
  const colors = ['#ff8f6b', '#ffe08a', '#8fc8ff'];
  return PYTHAGOREAN.map((p, i) =>
    body(`Mass ${p.m}`, colors[i]!, 'star', p.m * GM_SUN, 0, [p.x[0], p.x[1], 0], [0, 0, 0]),
  );
}

// ----- Gravity assist --------------------------------------------------------

/**
 * A probe launched from Earth at J2000 that flies past Jupiter on its
 * trailing side and leaves the Solar System, like Pioneer 10 and 11 and the
 * Voyagers did. Sun, Earth and Jupiter start from DE421 and are run forward
 * to a launch date when Jupiter is in the right place. The probe's launch
 * velocity relative to Earth was found by scripts/find-assist.search.ts,
 * which adjusts it until the probe passes behind Jupiter 7 Jupiter radii
 * from its centre.
 */
export const ASSIST_LAUNCH = {
  /** Launch date, in days after J2000 (6 August 2000, when Jupiter is about 100° ahead of Earth). */
  day: 218,
  /** Probe position relative to Earth (au), 0.01 au out, beyond Earth's sphere of influence. */
  dx: [0.0063572573826376905, 0.007719150119728116, 0] as [number, number, number],
  /** Probe velocity relative to Earth (au/day): 10.4 km/s. */
  dv: [0.003825391937773172, 0.004644892106321636, 0] as [number, number, number],
};

/** Sun, Earth (with the Moon's mass) and Jupiter from DE421 at J2000, run forward to the launch date. */
export function assistPlanets(day: number): BodyInit[] {
  const s = DE421_J2000;
  const earth = s.earth!;
  const moon = s.moon!;
  const gmE = gmFromKm3s2(DE440_GM_KM3_S2.earth);
  const gmM = gmFromKm3s2(DE440_GM_KM3_S2.moon);
  const f = gmM / (gmE + gmM);
  const emb = {
    x: [0, 1, 2].map((k) => earth.x[k]! * (1 - f) + moon.x[k]! * f) as [number, number, number],
    v: [0, 1, 2].map((k) => earth.v[k]! * (1 - f) + moon.v[k]! * f) as [number, number, number],
  };
  const bodies = toBarycentric([
    body('Sun', PLANET_COLORS.Sun!, 'star', GM_SUN, SUN_RADIUS, s.sun!.x, s.sun!.v),
    body('Earth', PLANET_COLORS.Earth!, 'planet', gmE + gmM, auFromKm(MEAN_RADIUS_KM.earth), emb.x, emb.v),
    body(
      'Jupiter',
      PLANET_COLORS.Jupiter!,
      'planet',
      GM_JUPITER,
      auFromKm(MEAN_RADIUS_KM.jupiter),
      s.jupiter!.x,
      s.jupiter!.v,
    ),
  ]);
  if (day === 0) return bodies;
  const sys = NBodySystem.from(bodies);
  const sim = new Simulation(sys, {
    integrator: 'ias15',
    dt: 1,
    collisions: 'none',
    restitution: 1,
    softening: 0,
    relativitySource: null,
    c2: 1,
  });
  sim.integrate(day);
  return sys.snapshots();
}

function gravityAssist(): BodyInit[] {
  const bodies = assistPlanets(ASSIST_LAUNCH.day);
  const e = bodies[1]!;
  bodies.push(
    body(
      'Probe',
      '#ffffff',
      'probe',
      0,
      0,
      [e.x[0] + ASSIST_LAUNCH.dx[0], e.x[1] + ASSIST_LAUNCH.dx[1], e.x[2] + ASSIST_LAUNCH.dx[2]],
      [e.v[0] + ASSIST_LAUNCH.dv[0], e.v[1] + ASSIST_LAUNCH.dv[1], e.v[2] + ASSIST_LAUNCH.dv[2]],
    ),
  );
  return bodies;
}

// ----- Trojans -------------------------------------------------------------

/** Sun and Jupiter on a circular orbit, with test particles near the Lagrange points. */
function trojans(): BodyInit[] {
  const a = 5.2026;
  const rand = mulberry32(5);
  const mt = GM_SUN + GM_JUPITER;
  // Two-body circular orbit about the barycentre.
  const n = Math.sqrt(mt / (a * a * a));
  const xs = (-GM_JUPITER / mt) * a;
  const xj = (GM_SUN / mt) * a;
  const out: BodyInit[] = [
    body('Sun', PLANET_COLORS.Sun!, 'star', GM_SUN, SUN_RADIUS, [xs, 0, 0], [0, n * xs, 0]),
    body(
      'Jupiter',
      PLANET_COLORS.Jupiter!,
      'planet',
      GM_JUPITER,
      auFromKm(MEAN_RADIUS_KM.jupiter),
      [xj, 0, 0],
      [0, n * xj, 0],
    ),
  ];
  /** A test particle rigidly co-rotating at radius r and angle phi (from Jupiter), plus a small kick. */
  const particle = (name: string, color: string, r: number, phi: number, dvr = 0, dvt = 0): BodyInit => {
    const c = Math.cos(phi);
    const sn = Math.sin(phi);
    // Position relative to the Sun at the given angle, measured from the barycentre.
    const px = xs + r * c;
    const py = r * sn;
    const vt = n * Math.hypot(px, py) + dvt;
    const ang = Math.atan2(py, px);
    return body(
      name,
      color,
      'probe',
      0,
      0,
      [px, py, 0],
      [-vt * Math.sin(ang) + dvr * Math.cos(ang), vt * Math.cos(ang) + dvr * Math.sin(ang), 0],
    );
  };
  for (let k = 0; k < 14; k++) {
    const dphi = (rand() - 0.5) * 0.5;
    const dr = (rand() - 0.5) * 0.06;
    out.push(particle(`Greek ${k + 1}`, '#9be7a8', a * (1 + dr * 0.1), Math.PI / 3 + dphi));
    out.push(particle(`Trojan ${k + 1}`, '#b6a8ff', a * (1 + dr * 0.1), -Math.PI / 3 - dphi));
  }
  out.push(particle('At L3', '#ff9f80', a * (1 + (5 / 12) * (GM_JUPITER / GM_SUN)), Math.PI));
  out.push(particle('Near L1', '#ffd480', a * (1 - Math.cbrt(GM_JUPITER / (3 * GM_SUN))), 0.002));
  return out;
}

// ----- Planet crash ---------------------------------------------------------

/** Days from the start of the scene to the crash. */
export const CRASH_DAY = 160;

/**
 * Two planets on crossing orbits that meet after CRASH_DAY days. Built
 * backwards: the two are placed overlapping at the meeting point with the
 * velocities of two different orbits through it, and the whole system is
 * run backwards in time to the start. Run forwards, they meet there.
 */
function planetCrash(): BodyInit[] {
  const star = body('Star', '#ffd36b', 'star', GM_SUN, 0.06, [0, 0, 0], [0, 0, 0]);
  const mBlue = 3e-5 * GM_SUN; // ten Earth masses
  const mRed = 1.5e-5 * GM_SUN; // five Earth masses
  // At the crash: both 1.1 au out along +x. Blue on a circular orbit, Red
  // crossing it 50° inward, a little slower.
  const r = 1.1;
  const vc = Math.sqrt((GM_SUN + mBlue) / r);
  const blue = body('Blue world', '#6fb6ff', 'planet', mBlue, 0.045, [r, 0, 0], [0, vc, 0]);
  const ang = (50 * Math.PI) / 180;
  const vr = 0.9 * vc;
  const red = body(
    'Red world',
    '#ff7a52',
    'planet',
    mRed,
    0.032,
    [r + 0.01, 0.005, 0],
    [-vr * Math.sin(ang), vr * Math.cos(ang), 0],
  );
  const moon = orbiting('Grey moon', '#cfcfcf', 'moon', 2e-5 * GM_SUN, 0.014, GM_SUN, { a: 2.0, e: 0.05, M: 2.0 });
  const sys = NBodySystem.from(toBarycentric([star, blue, red, moon]));
  const sim = new Simulation(sys, {
    integrator: 'ias15',
    dt: -1,
    collisions: 'none',
    restitution: 1,
    softening: 0,
    relativitySource: null,
    c2: 1,
  });
  sim.integrate(-CRASH_DAY);
  return sys.snapshots();
}

// ----- Accretion ------------------------------------------------------------

function accretion(): BodyInit[] {
  const rand = mulberry32(42);
  const out: BodyInit[] = [body('Young star', '#ffe08a', 'star', GM_SUN, 0.05, [0, 0, 0], [0, 0, 0])];
  const N = 90;
  for (let k = 0; k < N; k++) {
    const a = 0.6 + 1.9 * Math.sqrt(rand());
    const mass = (0.5 + 2 * rand()) * 3e-6 * GM_SUN * 8; // a few to twenty Earth masses
    const radius = 0.012 * Math.cbrt(mass / (24e-6 * GM_SUN));
    const hue = Math.round(20 + 40 * rand());
    out.push(
      orbiting(`Planetesimal ${k + 1}`, `hsl(${hue} 55% 68%)`, 'planet', mass, radius, GM_SUN, {
        a,
        e: 0.08 * rand(),
        peri: 2 * Math.PI * rand(),
        M: 2 * Math.PI * rand(),
      }),
    );
  }
  return toBarycentric(out);
}

// ----- Kepler's laws ---------------------------------------------------------

function kepler(): BodyInit[] {
  const gmE = gmFromKm3s2(DE440_GM_KM3_S2.earth);
  return toBarycentric([
    body('Sun', PLANET_COLORS.Sun!, 'star', GM_SUN, SUN_RADIUS, [0, 0, 0], [0, 0, 0]),
    orbiting('Inner', '#b9b1a8', 'planet', gmE, auFromKm(6371), GM_SUN, { a: 0.6, e: 0.1, peri: 0.4, M: 1 }),
    orbiting('Eccentric', '#6fb6ff', 'planet', gmE, auFromKm(6371), GM_SUN, { a: 1.5, e: 0.6, peri: 0, M: 0 }),
    orbiting('Outer', '#ff7a52', 'planet', gmE, auFromKm(6371), GM_SUN, { a: 2.4, e: 0.05, peri: 3, M: 4 }),
  ]);
}

// ----- Binary star -----------------------------------------------------------

function binaryStar(): BodyInit[] {
  const m1 = GM_SUN;
  const m2 = 0.7 * GM_SUN;
  const s = stateFromElements(m1 + m2, { a: 0.3, e: 0.3, i: 0, node: 0, peri: 0, M: Math.PI });
  // Place the pair about their barycentre.
  const f1 = m2 / (m1 + m2);
  const f2 = m1 / (m1 + m2);
  const bodies: BodyInit[] = [
    body(
      'Star A',
      '#ffd36b',
      'star',
      m1,
      SUN_RADIUS * 1.0,
      [-f1 * s.x[0], -f1 * s.x[1], 0],
      [-f1 * s.v[0], -f1 * s.v[1], 0],
    ),
    body(
      'Star B',
      '#ff9a6b',
      'star',
      m2,
      SUN_RADIUS * 0.75,
      [f2 * s.x[0], f2 * s.x[1], 0],
      [f2 * s.v[0], f2 * s.v[1], 0],
    ),
  ];
  const planet = (name: string, color: string, a: number, M: number): BodyInit =>
    orbiting(name, color, 'planet', gmFromKm3s2(DE440_GM_KM3_S2.earth), auFromKm(6371), m1 + m2, { a, M });
  bodies.push(planet('Safe world', '#6fe0b0', 1.2, 0.5));
  bodies.push(planet('Doomed world', '#ff6f91', 0.55, 3.0));
  return toBarycentric(bodies);
}

// ----- Empty -----------------------------------------------------------------

function empty(): BodyInit[] {
  return [body('Sun', PLANET_COLORS.Sun!, 'star', GM_SUN, 0.05, [0, 0, 0], [0, 0, 0])];
}

export const SCENES: readonly Scene[] = [
  {
    id: 'solar-system',
    title: 'The Solar System',
    blurb: 'The real planets from 1 January 2000, matching NASA JPL’s ephemeris.',
    about: [
      'The Sun, the eight planets, the Moon and Pluto, starting where they really were at noon on 1 January 2000 and moving under their mutual gravity, with Einstein’s correction to the Sun’s pull.',
      'Started from JPL’s DE421 ephemeris, this simulation stays within about 0.04 arcseconds of it for 150 years for every planet: the width of a coin seen from 100 km away. Turn relativity off and Mercury drifts ahead by 43 arcseconds a century, the famous anomaly that general relativity explained in 1915.',
      'Sizes are true to scale, so the planets are far smaller than a pixel: their markers are enlarged on screen only. Zoom into the Earth and follow it to see the Moon.',
    ],
    sources: [
      'Starting positions and velocities: JPL DE421 ephemeris (Folkner, Williams & Boggs 2009).',
      'Masses (GM): JPL DE440 (Park et al. 2021).',
      'Radii: IAU Working Group on Cartographic Coordinates and Rotational Elements (Archinal et al. 2018).',
      'Relativity: first post-Newtonian correction for the Sun (Anderson et al. 1975).',
    ],
    build: solarSystemBodies,
    options: { collisions: 'merge', relativity: true },
    view: { span: 4 },
    speed: 30,
    epoch: 0,
    sizes: 'true',
    trail: 1500,
  },
  {
    id: 'figure-eight',
    title: 'Figure-eight',
    blurb: 'Three equal stars chasing each other along one figure-eight.',
    about: [
      'Three equal stars, no centre: each follows the same figure-eight path, one third of a period behind the next. It was found by Cris Moore in 1993 and proved to exist by Alain Chenciner and Richard Montgomery in 2000.',
      'With these one-solar-mass stars and lengths in au, one lap takes 367.7 days. It is one of the few three-body orbits that is stable: nudge a star a little and it keeps dancing.',
    ],
    sources: ['Initial conditions: C. Simó, as given by Chenciner & Montgomery, Annals of Mathematics 152 (2000).'],
    build: figureEight,
    options: { collisions: 'merge' },
    view: { span: 3.2 },
    speed: 60,
    sizes: 'true',
    trail: 900,
  },
  {
    id: 'gravity-assist',
    title: 'Gravity assist',
    blurb: 'A probe steals speed from Jupiter and leaves the Solar System.',
    about: [
      'A probe leaves Earth too slowly to escape the Sun. It coasts out to Jupiter, swings behind it about seven Jupiter radii from its centre, and comes out fast enough to leave the Solar System for good, as Pioneer 10 and 11 and the two Voyagers did.',
      'Relative to Jupiter the probe arrives and leaves at the same speed; it only turns. Relative to the Sun, the turn adds Jupiter’s own motion, and the probe gains energy while Jupiter loses an unmeasurably small amount. Select the probe to watch its speed and orbit change.',
    ],
    sources: [
      'Sun, Earth and Jupiter at J2000: JPL DE421; masses from DE440.',
      'Launch velocity: found by scripts/find-assist.mjs for this demonstration; not a real mission.',
    ],
    build: gravityAssist,
    options: { collisions: 'merge' },
    view: { span: 13, centre: [-0.8, 2.6] },
    speed: 120,
    epoch: ASSIST_LAUNCH.day,
    sizes: 'true',
    trail: 3000,
  },
  {
    id: 'pythagorean',
    title: 'Pythagorean problem',
    blurb: 'Three stars at rest on a 3-4-5 triangle: chaos, then an escape.',
    about: [
      'Masses of 3, 4 and 5 suns start at rest at the corners of a right triangle with sides 3, 4 and 5 au. Ernst Burrau posed it in 1913; it took until 1967, and a computer, for Victor Szebehely and Frederick Peters to follow it to the end.',
      'The stars fall together and swing through a series of extremely close encounters. Eventually the two heaviest pair up into a tight binary and the lightest is flung away, never to return. The stars are treated as points: the closest passes are far closer than real stars could go.',
      'This is a hard test for any integrator. Watch the energy readout stay near 10⁻¹³ while the step size shrinks by a factor of a million at each close pass.',
    ],
    sources: [
      'E. Burrau, Astronomische Nachrichten 195 (1913).',
      'V. Szebehely & C. F. Peters, Astronomical Journal 72, 876 (1967).',
    ],
    build: pythagorean,
    options: { collisions: 'none' },
    view: { span: 12 },
    speed: 200,
    sizes: 'true',
    trail: 2500,
  },
  {
    id: 'trojans',
    title: 'Trojans',
    blurb: 'Asteroids sharing Jupiter’s orbit, 60° ahead and behind.',
    about: [
      'Joseph-Louis Lagrange showed in 1772 that a small body can share a planet’s orbit at five special points. Two of them, 60° ahead of and behind the planet (L4 and L5), are stable. Jupiter has thousands of real asteroids there, called the Greeks and the Trojans.',
      'Here are two swarms of test particles near L4 and L5, one particle at L3 opposite Jupiter and one near L1 between Jupiter and the Sun. Switch the view to rotate with Jupiter: the swarms wander in tadpole-shaped loops but stay, while the particle near L1 soon drifts away.',
    ],
    sources: [
      'Jupiter’s mass: JPL DE440. Its orbit here is made exactly circular, with the semi-major axis of the real one.',
    ],
    build: trojans,
    options: { collisions: 'merge' },
    view: { span: 15, follow: 'Jupiter', frame: 'rotating' },
    speed: 4000,
    sizes: 'true',
    trail: 600,
  },
  {
    id: 'planet-crash',
    title: 'Planet crash',
    blurb: 'Two worlds on crossing orbits meet head-on.',
    about: [
      'Two planets on crossing orbits. When they touch they merge: the new body keeps their total mass and momentum, so the centre of mass carries on as if nothing happened, while the energy of the impact is turned into heat.',
      'The energy readout accounts for that heat separately, so it keeps measuring only the integrator’s error. Switch collisions to bounce in the physics panel to see them rebound instead.',
      'Sizes here are enlarged hundreds of times so that crashes happen at this scale.',
    ],
    sources: ['An invented system.'],
    build: planetCrash,
    options: { collisions: 'merge' },
    view: { span: 5 },
    speed: 40,
    sizes: 'enlarged',
    trail: 1500,
  },
  {
    id: 'accretion',
    title: 'Planet formation',
    blurb: 'Ninety planetesimals collide and merge into a few planets.',
    about: [
      'A young star with a ring of ninety planetesimals. Their orbits cross, they pull on each other, and when two touch they merge. Over a few hundred years of simulated time the ring clears into a handful of larger planets on spaced-out orbits.',
      'Real planet formation takes millions of years with far smaller bodies. Here the planetesimals are enlarged so collisions happen quickly enough to watch, but the gravity and the merging conserve mass and momentum exactly.',
    ],
    sources: ['Random initial orbits (seeded, so every run starts the same).'],
    build: accretion,
    options: { collisions: 'merge' },
    view: { span: 6.5 },
    speed: 400,
    sizes: 'enlarged',
    trail: 400,
  },
  {
    id: 'kepler',
    title: 'Kepler’s laws',
    blurb: 'Ellipses, equal areas in equal times, and T² ∝ a³.',
    about: [
      'Johannes Kepler’s three laws, from Tycho Brahe’s observations of Mars: planets move on ellipses with the Sun at one focus; a line from the Sun to a planet sweeps out equal areas in equal times; and the square of the period grows as the cube of the orbit’s size.',
      'The shaded wedges each take the same time to sweep: long and thin near the Sun where the planet is fast, short and wide far out where it is slow. Select a planet to see its period and semi-major axis; T²/a³ comes out the same for all three.',
    ],
    sources: ['An invented system with Earth-mass planets around the Sun.'],
    build: kepler,
    options: { collisions: 'merge' },
    view: { span: 6.5 },
    speed: 40,
    sizes: 'true',
    areasFor: 'Eccentric',
    trail: 1500,
  },
  {
    id: 'binary-star',
    title: 'Two suns',
    blurb: 'Planets around a binary star: one stable, one not.',
    about: [
      'A planet can orbit both stars of a close binary, like Kepler-16b, if it stays far enough out. Holman and Wiegert (1999) found the boundary at about two to four times the stars’ separation, depending on their masses and orbit.',
      'The outer planet circles at four times the binary’s separation and stays. The inner one, at under twice it, is shaken by the stars and sooner or later thrown out or into one of them.',
    ],
    sources: ['M. J. Holman & P. A. Wiegert, Astronomical Journal 117, 621 (1999).'],
    build: binaryStar,
    options: { collisions: 'merge' },
    view: { span: 3.6 },
    speed: 40,
    sizes: 'true',
    trail: 1500,
  },
  {
    id: 'empty',
    title: 'Empty sky',
    blurb: 'Just a sun. Draw your own system.',
    about: [
      'A single sun, ready for your own planets. Pick a kind of body, press and drag to set its size, then drag again to set its speed and direction. The dotted line shows where it will go before you let go.',
      'Turn on “Circular orbit” to have the speed set for you. Sizes here are enlarged so that crashes can happen.',
    ],
    sources: ['The Sun’s mass: JPL DE440.'],
    build: empty,
    options: { collisions: 'merge' },
    view: { span: 5 },
    speed: 30,
    sizes: 'enlarged',
    trail: 1500,
  },
];

export function sceneById(id: string): Scene | undefined {
  return SCENES.find((s) => s.id === id);
}
