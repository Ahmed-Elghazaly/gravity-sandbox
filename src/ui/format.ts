/** Plain-language formatting of the numbers the app shows. */

import { DAYS_PER_YEAR, GM_EARTH, GM_JUPITER, GM_SUN, KM_PER_AU, KM_S_PER_AU_DAY } from '../physics/constants';

const MINUS = '−';

/** A number with a real minus sign. */
function sign(s: string): string {
  return s.replace(/^-/, MINUS);
}

/** Scientific notation like "3.2 × 10⁻¹⁴". */
export function sci(value: number, digits = 1): string {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  const exp = Math.floor(Math.log10(Math.abs(value)));
  const mant = value / 10 ** exp;
  let m = mant.toFixed(digits);
  let e = exp;
  if (Math.abs(Number(m)) >= 10) {
    m = (mant / 10).toFixed(digits);
    e += 1;
  }
  if (e >= -2 && e <= 3) return sign(value.toPrecision(digits + 1));
  return `${sign(m)} × 10${superscript(e)}`;
}

const SUP: Record<string, string> = {
  '-': '⁻',
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
};
function superscript(n: number): string {
  return String(n)
    .split('')
    .map((c) => SUP[c] ?? c)
    .join('');
}

/** The relative energy error as a short readout. Below 10⁻¹⁵ is shown as such (round-off). */
export function energyError(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const a = Math.abs(value);
  if (a < 1e-16) return '< 10⁻¹⁶';
  return sci(value, 1);
}

/** A duration in days as "4.2 days", "3 months", "12.5 years". */
export function duration(days: number): string {
  const d = Math.abs(days);
  const s = days < 0 ? MINUS : '';
  const unit = (value: number, one: string, many: string) => {
    const text = round(value);
    return `${s}${text} ${text === '1' ? one : many}`;
  };
  if (d === 0) return '0 days';
  if (d < 1 / 24) return unit(d * 1440, 'minute', 'minutes');
  if (d < 1) return unit(d * 24, 'hour', 'hours');
  if (d < 60) return unit(d, 'day', 'days');
  if (d < DAYS_PER_YEAR) return unit(d / (DAYS_PER_YEAR / 12), 'month', 'months');
  return unit(d / DAYS_PER_YEAR, 'year', 'years');
}

function round(x: number): string {
  if (x >= 100) return Math.round(x).toLocaleString('en');
  if (x >= 10) return x.toFixed(1).replace(/\.0$/, '');
  return x.toFixed(2).replace(/\.?0+$/, '');
}

/** Simulation speed (simulated days per real second) as "1 month per second". */
export function speedLabel(daysPerSecond: number): string {
  return `${duration(daysPerSecond)} per second`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * The calendar date t days after J2000.0 (2000 January 1, 12:00). Simulation
 * time is TDB, which runs within 2 ms of TT, about a minute from UTC; at the
 * precision of a date that difference never shows.
 */
export function dateFromJ2000(days: number): string {
  const ms = Date.UTC(2000, 0, 1, 12) + days * 86_400_000;
  if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) return '—';
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const year = y < 1 ? `${1 - y} BC` : String(y);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${year}`;
}

/** A mass given as GM, in the most natural unit. */
export function mass(mu: number): string {
  if (mu === 0) return 'massless (a test particle)';
  const unit = (value: number, one: string, many: string) => {
    const text = trim(value);
    return `${text} ${text === '1' ? one : many}`;
  };
  if (mu >= 0.08 * GM_SUN) return unit(mu / GM_SUN, 'solar mass', 'solar masses');
  if (mu >= 0.05 * GM_JUPITER) return unit(mu / GM_JUPITER, 'Jupiter mass', 'Jupiter masses');
  return unit(mu / GM_EARTH, 'Earth mass', 'Earth masses');
}

function trim(x: number): string {
  if (x >= 1000) return Math.round(x).toLocaleString('en');
  if (x >= 100) return x.toFixed(0);
  if (x >= 10) return String(Number(x.toFixed(1)));
  if (x >= 0.01) return String(Number(x.toFixed(2)));
  return sci(x, 1);
}

/** A distance in au, with km for small ones. */
export function distance(au: number): string {
  const a = Math.abs(au);
  if (a < 0.01) return `${Math.round(a * KM_PER_AU).toLocaleString('en')} km`;
  return `${a < 10 ? a.toFixed(3) : a.toFixed(1)} au`;
}

/** A speed in au/day, shown in km/s. */
export function speed(auPerDay: number): string {
  const kms = Math.abs(auPerDay) * KM_S_PER_AU_DAY;
  return `${kms < 10 ? kms.toFixed(2) : kms.toFixed(1)} km/s`;
}

/** An angle in radians, in degrees. */
export function degrees(rad: number): string {
  return `${((rad * 180) / Math.PI).toFixed(1)}°`;
}
