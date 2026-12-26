# Perihelion

**Draw your own solar system and watch real gravity take over.** Sketch a star, a planet or a moon, drag to set its speed, and see where it will go before you let go. Then watch it orbit, crash, merge or get slung out by a close pass, solved by the same 15th-order integrator astronomers use for the real Solar System.

![The real Solar System on 10 October 2000, with Earth selected: its orbit, distance, speed, period and Kepler's T²/a³ in the side panel](docs/images/hero.jpg)

The physics is the real thing, and the app proves it as it runs. A live readout shows how far the total energy has drifted, which for gravity should be zero: it sits at 10⁻¹⁶ to 10⁻¹³, the limit of the computer's arithmetic. The Solar System scene starts from NASA JPL's DE421 ephemeris and **stays within 0.04 arcseconds of it for 150 years**, for every planet and Pluto.

|                                                                                                                                        |                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| ![Drawing a planet: the size is set, the arrow sets its velocity, and a dotted line shows its future path](docs/images/drawing.jpg)    | ![A probe swinging past Jupiter, gaining enough speed to leave the Solar System](docs/images/gravity-assist.jpg) |
| ![Trojan asteroids in tadpole orbits near Jupiter's L4 and L5 points, drawn in a frame rotating with Jupiter](docs/images/trojans.jpg) | ![Planet formation: a ring of planetesimals merging into a few planets](docs/images/accretion.jpg)               |

**Try it:** [live site](https://ahmed-elghazaly.github.io/gravity-sandbox/) · run it locally (below) · or deploy your own copy to GitHub Pages with the included workflow.

---

## Contents

- [What you can do](#what-you-can-do)
- [The scenes](#the-scenes)
- [How to draw](#how-to-draw)
- [Quick start](#quick-start)
- [How the physics works, in one minute](#how-the-physics-works-in-one-minute)
- [How we know it is right](#how-we-know-it-is-right)
- [Engineering highlights](#engineering-highlights)
- [Tech stack and why](#tech-stack-and-why)
- [Project layout](#project-layout)
- [Scripts](#scripts)
- [Testing](#testing)
- [Browser support](#browser-support)
- [Accessibility](#accessibility)
- [Limitations and ideas](#limitations-and-ideas)
- [Licence](#licence)

Deep dives: [Physics](docs/PHYSICS.md) · [Accuracy and validation](docs/ACCURACY.md) · [Architecture](docs/ARCHITECTURE.md)

---

## What you can do

- **Draw bodies.** Pick a star, planet, moon or massless probe, press and drag to size it, drag again to aim it. A dotted line shows its predicted path, integrated ahead with the full simulation, and marks a crash with an ✕.
- **Snap to a circular orbit**, so you only choose which way round.
- **Watch crashes.** Touching bodies merge (mass and momentum conserved, volume added), bounce (with adjustable bounciness), or pass through.
- **Inspect any body**: what it orbits, distance, speed against escape speed, eccentricity, period, closest and farthest points, tilt, and T²/a³ compared with Earth's. Change its mass and size, make its orbit circular, delete it.
- **Edit while paused**: drag a body to move it, drag the tip of its velocity arrow to change its speed.
- **Change frames**: centre of mass, follow any body (the Moon's loops around a moving Earth), or rotate with a body (the Lagrange points stand still).
- **Compare integrators**: IAS15, Yoshida's 4th-order symplectic method, leapfrog and classical Runge–Kutta, with a live chart of the energy error. Turn on softening or general relativity.
- **Undo** every edit, **save** a system as JSON and open it again, **save a picture** as PNG.

## The scenes

| Scene               | What it shows                                                                                  | Source                                            |
| ------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| The Solar System    | Sun, 8 planets, the Moon and Pluto from 1 January 2000, with relativity                        | JPL DE421 states, DE440 masses                    |
| Figure-eight        | Three equal stars on one figure-eight, a stable three-body choreography                        | Moore (1993); Chenciner & Montgomery (2000); Simó |
| Gravity assist      | A probe launched from Earth passes 7 Jupiter radii behind Jupiter and leaves the Solar System  | DE421 planets; launch found by a search script    |
| Pythagorean problem | Masses 3, 4, 5 at rest on a 3-4-5 triangle: chaos, a binary, an escape                         | Burrau (1913); Szebehely & Peters (1967)          |
| Trojans             | Asteroids in tadpole orbits around Jupiter's L4 and L5; an unstable one near L1 drifts off     | Lagrange (1772); Jupiter's mass from DE440        |
| Planet crash        | Two worlds on crossing orbits meet; the impact energy is booked as heat                        | Built backwards from the moment of impact         |
| Planet formation    | 90 planetesimals merge into a handful of planets within 300 years                              | Seeded random ring                                |
| Kepler's laws       | Equal areas in equal times, drawn as wedges; T²/a³ the same for every planet                   | Kepler (1609, 1619)                               |
| Two suns            | Planets around a binary star: one beyond the stability limit, one inside it that is thrown out | Holman & Wiegert (1999)                           |
| Empty sky           | A sun and nothing else: draw your own                                                          |                                                   |

## How to draw

1. Pick **Star**, **Planet**, **Moon** or **Probe** under the picture (or press 1–4).
2. Press where it should be and drag outwards to set its size. Bigger is heavier; the label shows the mass.
3. Drag again, or just move the mouse, to aim. The arrow is its velocity (1 au of arrow is 29.8 km/s, the Earth's orbital speed); the dotted line is where it will go. Let go, or click, to launch.

Tick **Circular orbit** (C) to have the speed set for you. Press **Esc** to cancel, **Ctrl+Z** to undo. Drag empty space to pan; scroll or pinch to zoom; double-click a body to follow it. All the keys are in the help.

![The physics panel with Runge–Kutta selected: the energy error climbs steadily, unlike IAS15's](docs/images/physics.jpg)

## Quick start

```sh
npm install
npm run dev
```

Then open the printed localhost address. There are no runtime dependencies and nothing is fetched from anywhere else: the ephemeris data is built in.

## How the physics works, in one minute

- **Units**: astronomical units, days and gravitational parameters GM (au³/day²). GM is what is known precisely; G and masses separately are not. Masses come from JPL's DE440 ephemeris.
- **Gravity**: every body pulls on every other with Newton's law. Optional Plummer softening blunts it at short range, with the matching softened potential so energy is still conserved exactly. Probes are test particles: they feel gravity and exert none.
- **Integrator**: [IAS15](docs/PHYSICS.md#ias15) (Rein & Spiegel 2015), a 15th-order Gauss–Radau method with adaptive steps chosen to keep the error below round-off, the step criterion of Pham, Rein & Spiegel (2024), and compensated summation so round-off grows only as a random walk. It follows close encounters a million times shorter than the orbits around them.
- **Relativity**: the first post-Newtonian correction for the Sun, in the form JPL's ephemerides reduce to for one dominant body. It gives Mercury its famous extra 43″ of perihelion advance per century and the right orbital periods.
- **Collisions**: detected along each step's path, not only at its end, so fast fly-throughs aren't missed. Merges conserve mass, momentum and centre of mass exactly; the energy and spin they take out are booked separately, so the energy check still measures only integration error.

The full story, with equations, is in [docs/PHYSICS.md](docs/PHYSICS.md).

## How we know it is right

Every claim below is checked by the unit tests ([docs/ACCURACY.md](docs/ACCURACY.md) has the numbers and how to reproduce them).

| Check                                                              | Result                                                                                         |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Same step sizes and states as REBOUND 5.2.5's IAS15, five problems | Step sequences equal to 11 significant figures; states agree to 10⁻¹⁵–10⁻¹¹ (chaotic ones too) |
| Solar System against JPL DE421, 150 years, relativity on           | Every planet and Pluto within 0.034″; the Moon within 3.5″                                     |
| Same, relativity off                                               | Mercury 41″ off after 150 years: the relativistic anomaly, reproduced                          |
| Mercury's perihelion advance                                       | 42.9807″ per century against 42.9805″ predicted by general relativity                          |
| Energy, Solar System without relativity, 1000 years                | 5 × 10⁻¹⁶ (angular momentum 2 × 10⁻¹⁶)                                                         |
| Kepler orbit, e = 0.9, 1000 orbits                                 | Energy 10⁻¹³; back at periapsis to 10⁻⁸                                                        |
| Figure-eight after one period                                      | Returns to its start within 2 × 10⁻⁷ (the published 8-digit initial conditions)                |
| Pythagorean problem to t = 70                                      | Masses 4 and 5 bound, mass 3 escapes, as Szebehely & Peters found                              |
| Fixed-step integrators                                             | Measured orders 2, 4, 4; symplectic energy bounded, Runge–Kutta drifting                       |
| Gravity assist                                                     | Flyby at 7.0 Jupiter radii; speed relative to Jupiter the same in and out (< 2%)               |

## Engineering highlights

- **An independent IAS15** in TypeScript, written from the papers, that picks the same step sizes as the reference C implementation to 11 significant figures. The Gauss–Radau nodes are checked against the Legendre polynomials and the Newton-basis coefficients are derived in code, not copied.
- **JPL ephemeris without a library**: [`scripts/de421-reference.py`](scripts/de421-reference.py) evaluates DE421's Chebyshev polynomials directly (NumPy only), rotates them to the ecliptic and writes both the starting states and the 150-year test fixtures.
- **A finding worth knowing**: JPL's widely used Keplerian elements (Standish) are mean elements fitted over 250 years, not instantaneous orbits. Started as an N-body simulation they drift by degrees within a century, so the scene starts from the ephemeris instead and the tests show the two agree at J2000 within the elements' stated accuracy. Likewise, a potential-only stand-in for relativity gets the perihelion advance right but Mercury's period wrong (by 250″ in 150 years against DE421); the full one-body 1PN form gets both.
- **Honest energy accounting**: inelastic collisions take energy out on purpose, so the simulation books it separately and the readout stays a pure measure of integration error. With relativity on, the conserved energy includes the 1PN terms.
- **Predictions that are the real thing**: the dotted path while aiming is a clone of the whole simulation integrated ahead in small time slices, so it bends around other planets and stops at the crash it predicts.
- **Scenes built from physics**: the planet crash is built by placing two planets at the impact point and running time backwards; the gravity-assist launch was found by a search (`npm run find:assist`).
- **Frames**: trails store every body's positions at shared sample times, so they can be redrawn relative to any body, or in a rotating frame, without losing history.

## Tech stack and why

- **TypeScript, strict**, with `noUncheckedIndexedAccess`: physics code full of array indexing is where off-by-ones hide.
- **No framework, Canvas 2D**: a few hundred bodies, trails and overlays draw comfortably at 60 fps, and the bundle is about 30 kB gzipped.
- **Vite** for the dev server and build; one extra build mode makes a copy that runs inside a sandboxed frame (such as a Claude artifact).
- **Vitest** for the physics and helpers (104 tests, 99.6% of lines), **Playwright** for the browser (14 tests).
- **Python only at build time**, to read JPL's ephemeris and to run REBOUND for reference results. Neither ships.

## Project layout

```
src/
  physics/      constants, bodies, forces, IAS15, fixed-step integrators, Kepler orbits,
                collisions, the simulation and its conservation bookkeeping, orbit hierarchy
  scenes/       the ten scenes, Solar System data (DE421 states, Standish elements), seeded random
  render/       the canvas renderer and the energy chart
  ui/           the app, camera and frames, sketching, trails, formatting, saving and loading
tests/          unit tests, with REBOUND and DE421 fixtures
e2e/            Playwright browser tests
scripts/        DE421 reader, REBOUND fixtures, gravity-assist search, README screenshots
docs/           physics, accuracy, architecture, screenshots
```

## Scripts

| Command                     | What it does                                                                                 |
| --------------------------- | -------------------------------------------------------------------------------------------- |
| `npm run dev`               | Dev server                                                                                   |
| `npm run build`             | Production build in `dist/`                                                                  |
| `npm run build:artifact`    | Build for a sandboxed frame in `dist-artifact/` (relative paths, no own CSP)                 |
| `npm run check`             | Types, lint, formatting, unit tests with coverage thresholds (what CI runs)                  |
| `npm run test:e2e`          | Builds and runs the browser tests                                                            |
| `npm run find:assist`       | Searches for the gravity-assist launch velocity                                              |
| `npm run reference:de421`   | Regenerates the DE421 states and fixtures (needs the `de421` package's data, see the script) |
| `npm run reference:rebound` | Regenerates the REBOUND fixtures (needs `pip install rebound==5.2.5`)                        |
| `npm run screenshots`       | Retakes the README screenshots from a running `vite preview`                                 |

## Testing

```sh
npm run check        # types, lint, formatting, 104 unit tests
npm run test:e2e     # 14 browser tests (set CHROMIUM_PATH to use your own Chromium)
```

The browser tests load every scene with no console errors and no outside requests, draw planets with the mouse, check the inspector's numbers for Earth and the Moon, watch Runge–Kutta drift, crash and bounce planets, save and reopen a system, check the phone layout, and run the app in a sandboxed frame.

## Browser support

Current Chrome, Edge, Firefox and Safari, on desktop and phones. It needs ES2022 and Canvas 2D; nothing else. The layout stacks below 900 px wide, with the tools inside the picture.

## Accessibility

- Every control is a real button, select or input with a label; the tools are a radio group; the panels are tabs.
- Everything can be done from the keyboard, including picking bodies from the list in the Body panel; shortcuts are listed in the help.
- The canvas has a live description (scene, number of bodies, running or paused, selection); collisions are announced in a polite live region.
- Starts paused when the system asks for reduced motion.
- Colour is never the only signal: bodies carry names, and the energy readout is a number.

## Limitations and ideas

- **Direct summation** is O(N²): fine up to a few hundred bodies, which is the app's cap. A Barnes–Hut tree would allow thousands.
- **Relativity** is the one-body (Sun) 1PN correction. JPL uses the full Einstein–Infeld–Hoffmann N-body form; the difference is far below the 0.04″ agreement here. With relativity on, the energy check is good to about 10⁻¹¹ rather than round-off, because the one-body form is not exactly conservative with several planets.
- **Missing physics** in the Solar System: asteroids, the Earth's and Sun's shapes, tides. They explain the Moon's 3.5″ in 150 years.
- **Merging** is perfect and instant; real impacts throw off debris. Spin is booked, not simulated.
- **Ideas**: WHFast for very long runs, a Barnes–Hut mode, comets from the JPL small-body database, a 3D view.

## Licence

MIT, see [LICENSE](LICENSE). Data and method sources are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
