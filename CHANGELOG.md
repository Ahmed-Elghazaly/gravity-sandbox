# Changelog

## 1.0.0 (2026-12-20)

First release.

- Newtonian N-body gravity with optional Plummer softening and the Sun's first post-Newtonian correction.
- An independent IAS15 integrator (15th order, adaptive, compensated summation) that matches REBOUND 5.2.5's step sizes to 11 significant figures; leapfrog, Yoshida 4th-order and Runge–Kutta for comparison.
- Collisions detected along each step: merge (mass, momentum, centre of mass and volume conserved), bounce with restitution, or pass through, with the energy they take out booked so the energy check stays honest.
- Ten scenes: the real Solar System from JPL DE421 (within 0.04″ for 150 years), figure-eight, gravity assist, Pythagorean problem, Trojans, planet crash, planet formation, Kepler's laws, two suns, empty sky.
- Drawing tools for stars, planets, moons and probes, with a live predicted path and a circular-orbit option; editing of position, velocity, mass and size; undo.
- Inspector with each body's orbit about its primary; follow and rotating frames; trails; Kepler's equal-area wedges; live energy-error chart.
- Save and open systems as JSON; save pictures as PNG.
- Keyboard, touch and screen-reader support; reduced motion; runs inside sandboxed frames.
- 104 unit tests, 14 Playwright browser tests, GitHub Actions CI and a GitHub Pages deploy.
