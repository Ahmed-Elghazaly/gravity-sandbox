# Accuracy and validation

Every number on this page comes from a unit test in `tests/` that fails if it gets worse. Run them with `npm test`.

## Against REBOUND

[REBOUND](https://github.com/hannorein/rebound) (Rein & Liu 2012) is the standard N-body code in planetary dynamics, and its IAS15 is the reference implementation of the method. Perihelion's IAS15 is written independently from the papers. `scripts/rebound-fixtures.py` runs REBOUND 5.2.5 on five problems (G = 1) and saves the step sizes and states to `tests/fixtures/rebound.json`; `tests/ias15.test.ts` runs the same problems here.

| Problem                                             | First 12 steps  | States (relative difference)          | Steps taken (REBOUND / here) |
| --------------------------------------------------- | --------------- | ------------------------------------- | ---------------------------- |
| Kepler orbit, e = 0.5, 100 orbits                   | equal to ~10⁻¹² | 1.5 × 10⁻¹²                           | 5121 / 5121                  |
| Figure-eight, 1 and 10 periods                      | equal to ~10⁻¹² | 3.9 × 10⁻¹⁵, 3.4 × 10⁻¹³              | 944 / 944, 10 296 / 10 297   |
| Pythagorean problem to t = 5, 10, 15 (chaotic)      | equal to ~10⁻¹² | 2.3 × 10⁻¹⁴, 4.6 × 10⁻¹³, 1.6 × 10⁻¹² | 315, 614, 817 / same         |
| Star, two inclined planets and a moon, to t = 5, 20 | equal to ~10⁻¹² | 4.0 × 10⁻¹², 1.0 × 10⁻¹¹              | 1084 / 1084, 4329 / 4330     |
| Hyperbolic close encounter of equal masses          | equal to ~10⁻¹² | 2.1 × 10⁻¹⁴, 2.6 × 10⁻¹⁴              | 270, 303 / same              |

The tests require agreement to 5 × 10⁻¹¹ and at most two steps' difference. That two codes written separately choose the same step sizes to 11 significant figures shows the step-size criterion, the predictor–corrector and the rejection rule all match.

## Against JPL's ephemeris

`scripts/de421-reference.py` reads JPL's DE421 ephemeris (from the `de421` package on PyPI, which stores JPL's Chebyshev coefficients) and writes heliocentric positions at 1, 10, 50, 100 and 150 years after J2000 to `tests/fixtures/de421.json`. The Solar System scene, started from DE421 at J2000, is compared with them in `tests/solarSystem.test.ts`. Angles are the position error seen from the Sun.

With relativity on (as in the app):

| Body    | 1 yr   | 10 yr  | 50 yr  | 100 yr | 150 yr |
| ------- | ------ | ------ | ------ | ------ | ------ |
| Mercury | 0.000″ | 0.002″ | 0.010″ | 0.022″ | 0.033″ |
| Venus   | 0.000″ | 0.000″ | 0.001″ | 0.003″ | 0.004″ |
| Earth   | 0.000″ | 0.004″ | 0.017″ | 0.037″ | 0.026″ |
| Mars    | 0.000″ | 0.001″ | 0.015″ | 0.028″ | 0.034″ |
| Jupiter | 0.000″ | 0.000″ | 0.003″ | 0.007″ | 0.011″ |
| Saturn  | 0.000″ | 0.001″ | 0.000″ | 0.000″ | 0.001″ |
| Uranus  | 0.000″ | 0.000″ | 0.001″ | 0.002″ | 0.005″ |
| Neptune | 0.000″ | 0.000″ | 0.001″ | 0.002″ | 0.003″ |
| Pluto   | 0.000″ | 0.000″ | 0.001″ | 0.003″ | 0.005″ |
| Moon    | 0.027″ | 0.214″ | 1.11″  | 2.20″  | 3.52″  |

0.03″ is the width of a coin seen from 150 km. What remains comes from what the scene leaves out: the asteroids (Ceres and Vesta pull on Mars and the Earth), the Earth's and Sun's shapes, tides, and the many-body terms of relativity. The Moon is the most sensitive to all of them.

With relativity off, Mercury is 23.6″ off after 100 years and 40.7″ after 150, Venus 26.8″ and Earth 12.8″: Newton alone cannot keep up. The test checks that Mercury drifts by more than 10″ in a century without relativity while Jupiter stays within 0.5″.

## General relativity

`tests/solarSystem.test.ts` puts Mercury alone around the Sun with Standish's a and e and measures its perihelion over 415 orbits (about a century). The result, scaled to a century, is **42.9807″**, against **42.9805″** from 6πGM / (c² a (1 − e²)) per orbit. The energy, with the 1PN terms, is conserved to 4 × 10⁻¹⁵.

## Conservation

| Run                                                  | Energy error | Angular momentum error |
| ---------------------------------------------------- | ------------ | ---------------------- |
| Solar System, Newtonian, 100 years (28 622 steps)    | 1.2 × 10⁻¹⁵  | 1.8 × 10⁻¹⁶            |
| Solar System, Newtonian, 1000 years (286 195 steps)  | 4.9 × 10⁻¹⁶  | 1.8 × 10⁻¹⁶            |
| Solar System with relativity, 150 years              | 6.4 × 10⁻¹²  |                        |
| Kepler orbit, e = 0.9, 1000 orbits                   | < 10⁻¹³      |                        |
| Figure-eight, one period                             | < 10⁻¹⁴      |                        |
| Pythagorean problem to t = 70 (REBOUND: 1.0 × 10⁻¹⁰) | < 10⁻⁹       |                        |
| Planet formation, 300 years, 80+ merges              | < 10⁻¹¹      | (booked)               |

The Pythagorean problem is the hardest: its close encounters shrink the step by a factor of a million. REBOUND's own IAS15 ends that run with an energy error of 1.0 × 10⁻¹⁰.

With relativity on, the one-body correction is not exactly conservative when several planets pull on each other, so the energy check is good to about 10⁻¹¹ instead of round-off. With one planet it is round-off again.

## Classic results

| Check                                                                                                                                                                              | Test                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| The figure-eight returns to its start after its period of 6.32591398 time units, within 2 × 10⁻⁷ (the initial conditions are published to 8 digits)                                | `tests/scenes.test.ts` |
| Pythagorean problem at t = 70: masses 4 and 5 form a bound binary and mass 3 is unbound and more than 15 units away, as Szebehely & Peters (1967) found                            | `tests/scenes.test.ts` |
| Trojans: after 60 Jupiter orbits, every particle of both swarms is within 25° of L4 or L5; the particle that started near L1 has moved more than 20°                               | `tests/scenes.test.ts` |
| Gravity assist: closest approach 6.5–7.5 Jupiter radii, 450–600 days after launch; speed relative to Jupiter the same in and out within 2%; bound to the Sun before, unbound after | `tests/scenes.test.ts` |
| Two suns: the inner planet is thrown out within 20 years; the outer one stays                                                                                                      | `tests/scenes.test.ts` |
| Kepler's third law: T²/a³ = 4π²/GM for all three planets in the Kepler scene, to 10⁻⁵                                                                                              | `tests/scenes.test.ts` |
| Planet crash: the two worlds merge within 10 days of the planned moment, with mass conserved and momentum to 10⁻¹⁴                                                                 | `tests/scenes.test.ts` |
| Planet formation: 91 bodies become fewer than 12 within 300 years, mass conserved to 10⁻¹⁴                                                                                         | `tests/scenes.test.ts` |

## The building blocks

- **Kepler's equation** solved to 2 × 10⁻¹⁴ for 2000 random cases, including e = 0.999999, and the hyperbolic form for e up to 21.
- **Elements ↔ state** round-trips for 500 random elliptic and hyperbolic orbits to 10⁻¹¹; vis-viva and the third law to 15 digits; circular, planar and retrograde special cases.
- **Gravity** equals minus the gradient of the potential (finite differences, with and without softening); momentum Σ μ a = 0 to 10⁻¹⁴, relativity included.
- **Fixed-step integrators** converge at measured orders 2, 4 and 4.
- **Collisions**: fly-through detection, ordering, merging (mass, momentum, centre of mass, volume), bounces (normal velocity reversed; momentum and angular momentum kept), energy booking.

## What is not checked

- Agreement with DE421 is checked for 150 years, the span its fixtures cover; DE421 itself is valid 1900–2200.
- The full Einstein–Infeld–Hoffmann relativistic terms are not modelled, so agreement at the milliarcsecond level is not claimed.
- Nothing checks the rendering pixel by pixel; the browser tests check that every scene runs without errors and that the numbers the interface shows match the physics.
