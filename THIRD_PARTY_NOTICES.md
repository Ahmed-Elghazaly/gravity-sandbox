# Third-party notices

Perihelion's own code is MIT-licensed (see [LICENSE](LICENSE)). It has no runtime dependencies: nothing from anyone else's code is shipped in the build.

## Data

- **Planetary positions and velocities at J2000.0** (`src/scenes/de421State.ts`, `tests/fixtures/de421.json`): computed from JPL's **DE421** ephemeris (W. M. Folkner, J. G. Williams & D. H. Boggs, _The Planetary and Lunar Ephemeris DE 421_, IPN Progress Report 42-178, 2009), as packaged in the `de421` Python package (B. Rhodes). JPL ephemerides are a product of the Jet Propulsion Laboratory, California Institute of Technology, for NASA. Only derived numbers are included, not the ephemeris file.
- **Masses (GM)** (`src/physics/constants.ts`): JPL's **DE440** (R. S. Park, W. M. Folkner, J. G. Williams & D. H. Boggs, _Astronomical Journal_ 161, 105, 2021).
- **Keplerian elements** (`src/scenes/solarSystem.ts`): E. M. Standish, _Keplerian Elements for Approximate Positions of the Major Planets_, JPL Solar System Dynamics, Table 1. Used for a cross-check, not to start the simulation.
- **Radii**: B. A. Archinal et al., _Report of the IAU Working Group on Cartographic Coordinates and Rotational Elements: 2015_ (Celestial Mechanics and Dynamical Astronomy 130, 22, 2018), and the IAU 2015 nominal solar radius.
- **Figure-eight initial conditions**: C. Simó, as given by A. Chenciner & R. Montgomery, _Annals of Mathematics_ 152, 881 (2000).
- **Pythagorean problem**: C. Burrau (1913); V. Szebehely & C. F. Peters, _Astronomical Journal_ 72, 876 (1967).
- **Constants**: the astronomical unit (IAU 2012 Resolution B2) and the speed of light are exact by definition.

## Methods

- **IAS15** (`src/physics/ias15.ts`) is an original implementation of the method of H. Rein & D. S. Spiegel (_MNRAS_ 446, 1424, 2015), after E. Everhart (1985), with the step-size criterion of D. Pham, H. Rein & D. S. Spiegel (_Open Journal of Astrophysics_ 7, 2024). No code from REBOUND (GPL-3.0) is included; REBOUND was run separately to produce reference results (`scripts/rebound-fixtures.py`, `tests/fixtures/rebound.json`).
- **Relativistic correction**: J. D. Anderson et al., _Astrophysical Journal_ 200, 221 (1975).
- **Yoshida / Forest–Ruth** coefficients: H. Yoshida, _Physics Letters A_ 150, 262 (1990); E. Forest & R. D. Ruth, _Physica D_ 43, 105 (1990).

All artwork (bodies, the logo, the icon) is drawn in code for this project.

## Development tools

Vite, TypeScript, Vitest, Playwright, ESLint, typescript-eslint, Prettier and their dependencies build and test the project and are not shipped; their licences are in their packages under `node_modules`. The reference scripts use Python, NumPy, the `de421` package and REBOUND 5.2.5, none of which are shipped.
