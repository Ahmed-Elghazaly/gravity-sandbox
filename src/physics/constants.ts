/**
 * Physical constants and unit conversions.
 *
 * The simulation works in astronomical units (au), days and gravitational
 * parameters GM (au³/day²). GM is used instead of mass because it is known far
 * more precisely than G or the masses on their own.
 */

/** The astronomical unit in km, exact by definition (IAU 2012 Resolution B2). */
export const KM_PER_AU = 149_597_870.7;
/** Seconds in a day. */
export const SECONDS_PER_DAY = 86_400;
/** Days in a Julian year. */
export const DAYS_PER_YEAR = 365.25;
/** Speed of light in km/s, exact by definition. */
export const C_KM_S = 299_792.458;
/** Speed of light in au/day. */
export const C_AU_DAY = (C_KM_S * SECONDS_PER_DAY) / KM_PER_AU;

/** Converts a GM in km³/s² to au³/day². */
export function gmFromKm3s2(gm: number): number {
  return (gm * SECONDS_PER_DAY * SECONDS_PER_DAY) / (KM_PER_AU * KM_PER_AU * KM_PER_AU);
}

/**
 * GM values from JPL's DE440 planetary ephemeris (Park et al. 2021,
 * Astronomical Journal 161:105, Table 8), in km³/s². Planet values are for the
 * whole system (planet plus its moons), which is what the Sun feels.
 */
export const DE440_GM_KM3_S2 = {
  sun: 132_712_440_041.279419,
  mercury: 22_031.868551,
  venus: 324_858.592,
  earth: 398_600.435507,
  moon: 4_902.800118,
  mars: 42_828.375816,
  jupiter: 126_712_764.1,
  saturn: 37_940_584.8418,
  uranus: 5_794_556.4,
  neptune: 6_836_527.10058,
  pluto: 975.5,
} as const;

/** GM of the Sun in au³/day² (about 2.959122e-4). */
export const GM_SUN = gmFromKm3s2(DE440_GM_KM3_S2.sun);
/** GM of Jupiter's system in au³/day². */
export const GM_JUPITER = gmFromKm3s2(DE440_GM_KM3_S2.jupiter);
/** GM of the Earth alone in au³/day². */
export const GM_EARTH = gmFromKm3s2(DE440_GM_KM3_S2.earth);

/**
 * Mean radii in km (Archinal et al. 2018, IAU Working Group on Cartographic
 * Coordinates and Rotational Elements: 2015; the Sun's is the IAU 2015 nominal
 * solar radius).
 */
export const MEAN_RADIUS_KM = {
  sun: 695_700,
  mercury: 2_439.4,
  venus: 6_051.8,
  earth: 6_371.0,
  moon: 1_737.4,
  mars: 3_389.5,
  jupiter: 69_911,
  saturn: 58_232,
  uranus: 25_362,
  neptune: 24_622,
  pluto: 1_188.3,
} as const;

/** Converts km to au. */
export function auFromKm(km: number): number {
  return km / KM_PER_AU;
}

/** km/s per au/day. */
export const KM_S_PER_AU_DAY = KM_PER_AU / SECONDS_PER_DAY;

/** Julian date of the J2000.0 epoch (2000 January 1, 12:00 TT). */
export const JD_J2000 = 2_451_545.0;
