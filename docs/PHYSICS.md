# The physics

Everything here is implemented in `src/physics/` and checked by the tests in `tests/`. For the checks and their numbers, see [ACCURACY.md](ACCURACY.md).

## Units

The simulation works in **astronomical units** (au, exactly 149 597 870.7 km, IAU 2012), **days** (86 400 s) and **gravitational parameters** μ = GM in au³/day².

GM is used instead of mass because it is what observations measure. The Sun's GM is known to about one part in 10¹⁰; G and the Sun's mass separately only to about 10⁻⁵. Masses come from JPL's DE440 ephemeris (Park et al. 2021), converted from km³/s². The Sun's is 2.959 122 082 8 × 10⁻⁴ au³/day².

Because every body carries μ instead of m, the energy, momentum and angular momentum computed internally are all G times the physical ones. That leaves every relative error unchanged.

The classic problems (figure-eight, Pythagorean) are usually stated with G = 1. The scenes scale them to stars of one solar mass and lengths in au, which makes their time unit 1/√(GM☉) = 58.132 days. The dynamics are identical up to that scale.

## Gravity

Each body i accelerates towards each other body j:

a_i = Σ_j μ_j (x_j − x_i) / (|x_j − x_i|² + ε²)^{3/2}

with **Plummer softening** ε (zero by default: exact Newtonian gravity). The potential energy uses the matching softened potential −μ_i μ_j / √(r² + ε²), so energy stays exactly conserved with softening on; it only blunts gravity at short range, as if the bodies were fuzzy clouds. The tests check that the acceleration is minus the gradient of that potential, with and without softening.

**Test particles** (probes, Trojan asteroids) have μ = 0: they feel gravity and exert none. Pairs of test particles are skipped entirely.

The sum is direct (O(N²)), which is exact and fast enough for the app's cap of 400 bodies.

## General relativity

Optional, and on in the Solar System scene: the first post-Newtonian (1PN) correction for one dominant body, in harmonic coordinates (Anderson et al. 1975; the form JPL's ephemerides reduce to when one body dominates):

a_GR = GM / (c² r³) · [ (4 GM / r − v²) r + 4 (r · v) v ]

where r and v are the body's position and velocity relative to the Sun, and GM is the pair's total. The correction is shared between the body and the Sun in proportion to their masses, so the relative acceleration is exactly a_GR and the total momentum is conserved.

It does two things. It turns Mercury's perihelion forward by 6πGM / (c² a (1 − e²)) per orbit, 42.98″ per century, the anomaly that general relativity explained in 1915. And it changes how fast a body goes round for a given starting state.

The second matters. A simpler stand-in, the potential −3(GM)² / (c² r²) (Nobili & Roxburgh 1986), gets the perihelion advance exactly right but makes Mercury's mean motion wrong by about 3 × 10⁻⁷. Started from JPL's ephemeris it puts Mercury 210″ off within 150 years. The form above puts it 0.03″ off.

The force depends on velocity, so the energy it conserves includes 1PN terms. For each body, weighted by the pair's reduced mass:

E_1PN = (1/c²) [ 3/8 v⁴ + 3/2 (GM/r) v² + 1/2 (GM/r)² ]

The app adds these to the Newtonian energy when relativity is on. For one planet and a star the total is conserved to round-off (tested: 4 × 10⁻¹⁵ over 415 orbits). With several planets the one-body correction is not exactly conservative, and the energy check is good to about 10⁻¹¹ over a century instead.

## IAS15

The default integrator is an independent implementation of **IAS15** (Rein & Spiegel, MNRAS 446, 1424, 2015), built on Everhart's RADAU (1985), with the step-size criterion of Pham, Rein & Spiegel (2024). It lives in `src/physics/ias15.ts`.

### One step

Over a step of length Δt, the acceleration of every body is written as a polynomial in the step fraction h ∈ [0, 1]:

a(h) = a₀ + b₀ h + b₁ h² + … + b₆ h⁷

Integrating twice in closed form gives the velocity and position at any h:

v(h) = v₀ + Δt h [ a₀ + Σ b_k h^{k+1} / (k + 2) ]
x(h) = x₀ + Δt h v₀ + (Δt h)² [ a₀/2 + Σ b_k h^{k+1} / ((k + 2)(k + 3)) ]

The coefficients are found from accelerations at the seven **Gauss–Radau nodes** h₁ … h₇ (plus h₀ = 0). These are the roots of P₇(2h − 1) + P₈(2h − 1), where P_n are Legendre polynomials; the tests check this to 10⁻¹⁴. With these nodes the method is of order 15.

The values at the nodes are turned into Newton divided differences g₁ … g₇:

a(h) − a₀ = g₁ h + g₂ h(h − h₁) + g₃ h(h − h₁)(h − h₂) + …

and the g's into b's by expanding those products. The expansion coefficients are computed at start-up from the nodes rather than copied from a table; the tests check that each Newton polynomial vanishes at the earlier nodes.

Because the positions at the nodes depend on the b's themselves, the step is a **predictor–corrector** loop: predict positions at each node, evaluate accelerations, update g and b, repeat. It stops when the change in b₆ falls below 10⁻¹⁶ of the largest acceleration (machine precision), or when it stops improving, or after 12 iterations.

### Choosing the step

After the iteration converges, the next step comes from the PRS23 criterion. For each body, from its acceleration and the polynomial's first two derivatives at the end of the step:

τ² = 2 |a|² / ( |ȧ|² + |ä| |a| )

and the next step is

Δt_next = Δt · min_bodies(τ) · (ε · 7!)^{1/7}, with ε = 10⁻⁹.

That keeps the neglected eighth-order term below round-off. Bodies with zero acceleration at the start of the step (an isolated body, or one exactly balanced between two others, like the middle star of the figure-eight at t = 0) carry no timescale information and are skipped; without that rule the step collapses to 10⁻²² in the figure-eight.

If the new step would be shorter than a quarter of the step just taken, the step is **rejected** and retried with the shorter one, starting from the converged polynomial rescaled to it. Steps may grow by at most a factor of four at a time.

For the next step's starting guess, the polynomial is re-expanded about the end of the step (a Taylor shift scaled by the ratio of steps). A better guess saves iterations; the converged result doesn't depend on it.

### Round-off

Positions, velocities and time are summed with **Kahan compensation**. Without it, adding a tiny increment to a large position loses bits every step and the energy error grows linearly; with it, the error is a random walk (Brouwer's law). The Solar System runs 1000 years with an energy error of 5 × 10⁻¹⁶.

### Velocity-dependent forces

With relativity on, the force depends on velocity, so the predictor also evaluates velocities at the nodes from the same polynomial.

## Fixed-step integrators

For comparison, the physics panel offers three fixed-step methods (`src/physics/integrators.ts`). Watch the energy chart.

- **Leapfrog** (drift–kick–drift), 2nd order, **symplectic**: it exactly conserves a slightly perturbed energy, so the true energy error oscillates and stays bounded forever.
- **Yoshida / Forest–Ruth**, 4th order, symplectic: three leapfrog steps with weights w₁ = 1/(2 − 2^{1/3}), w₀ = −2^{1/3} w₁, w₁.
- **Runge–Kutta** (classical RK4), 4th order, **not** symplectic: its energy error drifts steadily.

The tests measure their orders of convergence (2, 4 and 4) on a Kepler orbit, and that the symplectic methods stay bounded over 200 orbits while RK4 drifts.

With relativity on, the splitting methods use the velocity at the start of each kick, which costs them exact symplecticity at the level of the correction itself (10⁻⁸).

## Collisions

Every body with a radius can collide (`src/physics/collisions.ts`).

**Detection**: after each step, each pair's relative motion over the step is taken as the straight line from where it started to where it ended, and the pair collides if the closest point on that line is within the sum of the radii. A check at the end of the step only would miss fast fly-throughs. Contacts are handled in the order they happened.

**Merging** makes one body at the pair's centre of mass, with their total mass, total momentum and combined volume (r = (r₁³ + r₂³)^{1/3}). Mass, momentum and the centre of mass are conserved exactly. A test particle that hits something is absorbed without changing it. The heavier body keeps its name.

A merge changes the orbital energy: the relative motion's kinetic energy becomes heat, and the pair's mutual potential becomes part of the merged body's own gravity. Their orbital angular momentum becomes spin. None of that is simulated, so the simulation **books** it: the energy readout is

ΔE/E = (E(t) + E_booked − E(0)) / |E(0)|

and stays a pure measure of integration error through any number of crashes (tested to 10⁻¹²).

**Bouncing** applies an impulse along the line of centres, with a coefficient of restitution e (1 is elastic):

Δv_i = (1 + e) v_n · m_j / (m_i + m_j) n̂, Δv_j = −(1 + e) v_n · m_i / (m_i + m_j) n̂

where v_n < 0 is the approaching speed along n̂. Momentum and angular momentum are conserved; energy too when e = 1. With e < 1 the lost kinetic energy is booked as above.

## Orbits and elements

`src/physics/kepler.ts` converts between state vectors and orbital elements (elliptic and hyperbolic, any inclination, retrograde and circular cases), solves Kepler's equation (Halley's method from Danby's starting guess, converging for every eccentricity to full precision) and propagates two-body orbits exactly. The tests round-trip 500 random orbits.

The inspector shows each body's osculating orbit about its **primary**: the heavier body with the smallest Hill sphere containing it, r_H = d (m / 3M)^{1/3}. That is why the Moon is shown orbiting the Earth, even though the Sun pulls on it harder (`src/physics/hierarchy.ts`).

## The Solar System scene

**Starting states**: JPL's **DE421** ephemeris (Folkner, Williams & Boggs 2009), barycentric positions and velocities at J2000.0 (2000 January 1, 12:00 TDB), rotated from the ICRF to the mean ecliptic and equinox of J2000 with the obliquity 84 381.448″. `scripts/de421-reference.py` evaluates DE421's Chebyshev polynomials directly (with NumPy only) and writes `src/scenes/de421State.ts` and the test fixtures.

**Bodies**: the Sun, the eight planets, the Moon and Pluto. The asteroids are left out; the small momentum they carry in DE421 is removed so the barycentre stays put.

**Why not orbital elements?** JPL's published Keplerian elements (Standish, "Keplerian Elements for Approximate Positions of the Major Planets", Table 1) are **mean** elements: a fit that places each planet within arcminutes over 1800–2050. They are not the planets' instantaneous (osculating) orbits. Started as an N-body simulation, the fitted semi-major axes imply slightly wrong periods, and Saturn is about 8° off within a century. They are kept in `src/scenes/solarSystem.ts`, and the tests check that at J2000 they agree with DE421 to within their stated accuracy.

## The sketching rules

What you draw is what the body is: the drawn circle is its collision radius. Mass follows from size through a density for each kind (`src/ui/sketch.ts`), scaled so that:

- a star of radius 0.05 au has one solar mass,
- a planet of the same radius has about one Jupiter mass,
- a moon of radius 0.02 au has about one Earth mass,
- a probe is massless.

These are toy densities. At real densities anything big enough to draw at this scale would weigh as much as a galaxy. Mass and radius can be set exactly afterwards in the Body panel.

The velocity arrow reads 1 au of arrow as 1 au per 58.13 days, which is 29.8 km/s, the Earth's orbital speed: the natural speed unit when lengths are in au and masses in suns. The circular-orbit option sets the speed to √(G(M + m)/d) perpendicular to the line to the primary.

## Frames

The view can follow a body (everything drawn relative to it) or rotate with it (the picture also turns so that the body stays on a fixed line from its primary; this is how the Lagrange points stand still). New bodies and edited velocities are read in the same frame, including the frame's own rotation, so a probe drawn at rest in the rotating frame really does co-rotate.

## References

- Anderson, J. D., Esposito, P. B., Martin, W., Thornton, C. L. & Muhleman, D. O. (1975). _Astrophysical Journal_ 200, 221.
- Burrau, C. (1913). _Astronomische Nachrichten_ 195, 113.
- Chenciner, A. & Montgomery, R. (2000). _Annals of Mathematics_ 152, 881.
- Everhart, E. (1985). In _Dynamics of Comets: Their Origin and Evolution_, IAU Colloq. 83, 185.
- Folkner, W. M., Williams, J. G. & Boggs, D. H. (2009). _IPN Progress Report_ 42-178.
- Forest, E. & Ruth, R. D. (1990). _Physica D_ 43, 105; Yoshida, H. (1990). _Physics Letters A_ 150, 262.
- Holman, M. J. & Wiegert, P. A. (1999). _Astronomical Journal_ 117, 621.
- Nobili, A. M. & Roxburgh, I. W. (1986). In _Relativity in Celestial Mechanics and Astrometry_, IAU Symp. 114, 105.
- Park, R. S., Folkner, W. M., Williams, J. G. & Boggs, D. H. (2021). _Astronomical Journal_ 161, 105.
- Pham, D., Rein, H. & Spiegel, D. S. (2024). _Open Journal of Astrophysics_ 7.
- Rein, H. & Spiegel, D. S. (2015). _Monthly Notices of the RAS_ 446, 1424.
- Szebehely, V. & Peters, C. F. (1967). _Astronomical Journal_ 72, 876.
