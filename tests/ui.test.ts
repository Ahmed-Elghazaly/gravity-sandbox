import { describe, expect, it } from 'vitest';
import { GM_EARTH, GM_JUPITER, GM_SUN } from '../src/physics/constants';
import * as fmt from '../src/ui/format';
import { FORMAT, MAX_BODIES, SceneFileError, parse, serialize } from '../src/ui/sceneFile';
import {
  ARROW_SPEED,
  DEFAULT_RADIUS,
  circularVelocity,
  colorFor,
  escapeSpeed,
  massFromRadius,
  nextName,
  radiusFromMass,
} from '../src/ui/sketch';
import { Trails } from '../src/ui/trails';
import { fromFrame, panBy, project, scaleBar, toFrame, unproject, zoomAt, type Camera } from '../src/ui/view';

describe('formatting', () => {
  it('writes scientific notation with a real minus and superscripts', () => {
    expect(fmt.sci(3.2e-14)).toBe('3.2 × 10⁻¹⁴');
    expect(fmt.sci(-4.56e-9, 2)).toBe('−4.56 × 10⁻⁹');
    expect(fmt.sci(0)).toBe('0');
    expect(fmt.sci(12.5)).toBe('13');
    expect(fmt.sci(Infinity)).toBe('—');
    expect(fmt.sci(9.96e-7)).toBe('1.0 × 10⁻⁶');
  });

  it('shows round-off energy errors as such', () => {
    expect(fmt.energyError(1e-18)).toBe('< 10⁻¹⁶');
    expect(fmt.energyError(-2.5e-13)).toBe('−2.5 × 10⁻¹³');
    expect(fmt.energyError(NaN)).toBe('—');
  });

  it('writes durations in natural units', () => {
    expect(fmt.duration(0)).toBe('0 days');
    expect(fmt.duration(0.5 / 1440)).toBe('0.5 minutes');
    expect(fmt.duration(0.25)).toBe('6 hours');
    expect(fmt.duration(1)).toBe('1 day');
    expect(fmt.duration(30)).toBe('30 days');
    expect(fmt.duration(91.3125)).toBe('3 months');
    expect(fmt.duration(365.25)).toBe('1 year');
    expect(fmt.duration(-4332.6)).toBe('−11.9 years');
    expect(fmt.duration(365.25 * 250)).toBe('250 years');
    expect(fmt.speedLabel(30)).toBe('30 days per second');
  });

  it('turns J2000 day numbers into dates', () => {
    expect(fmt.dateFromJ2000(0)).toBe('1 Jan 2000');
    expect(fmt.dateFromJ2000(366)).toBe('1 Jan 2001');
    expect(fmt.dateFromJ2000(218)).toBe('6 Aug 2000');
    expect(fmt.dateFromJ2000(-730_500)).toMatch(/^\d+ \w{3} 1 BC$|^\d+ \w{3} \d+ BC$/);
    expect(fmt.dateFromJ2000(1e20)).toBe('—');
  });

  it('picks mass units', () => {
    expect(fmt.mass(GM_SUN)).toBe('1 solar mass');
    expect(fmt.mass(2.5 * GM_SUN)).toBe('2.5 solar masses');
    expect(fmt.mass(GM_JUPITER)).toBe('1 Jupiter mass');
    expect(fmt.mass(GM_EARTH)).toBe('1 Earth mass');
    expect(fmt.mass(317.8 * GM_EARTH)).toBe('1 Jupiter mass');
    expect(fmt.mass(1500 * GM_JUPITER)).toBe('1.43 solar masses');
    expect(fmt.mass(0)).toBe('massless (a test particle)');
    expect(fmt.mass(3e-6 * GM_EARTH)).toBe('3.0 × 10⁻⁶ Earth masses');
  });

  it('writes distances and speeds', () => {
    expect(fmt.distance(1)).toBe('1.000 au');
    expect(fmt.distance(30.07)).toBe('30.1 au');
    expect(fmt.distance(0.00257)).toBe('384,467 km');
    expect(fmt.speed(0.0172)).toBe('29.8 km/s');
    expect(fmt.speed(0.001)).toBe('1.73 km/s');
    expect(fmt.degrees(Math.PI / 2)).toBe('90.0°');
  });
});

describe('camera', () => {
  const cam: Camera = { cx: 1, cy: 2, scale: 100, tilt: 0, width: 800, height: 600 };

  it('projects and unprojects consistently, tilted or not', () => {
    for (const tilt of [0, 0.6]) {
      const c = { ...cam, tilt };
      const [sx, sy] = project(c, 3, -1, 0);
      const [x, y] = unproject(c, sx, sy);
      expect(x).toBeCloseTo(3, 12);
      expect(y).toBeCloseTo(-1, 12);
    }
    expect(project(cam, 1, 2, 0)).toEqual([400, 300]);
    // Screen y points down.
    expect(project(cam, 1, 3, 0)[1]).toBe(200);
  });

  it('zooms about the pointer and clamps the zoom', () => {
    const z = zoomAt(cam, 100, 100, 2);
    const before = unproject(cam, 100, 100);
    const after = unproject(z, 100, 100);
    expect(after[0]).toBeCloseTo(before[0], 12);
    expect(after[1]).toBeCloseTo(before[1], 12);
    expect(z.scale).toBe(200);
    expect(zoomAt(cam, 0, 0, 1e-12).scale).toBe(0.5);
  });

  it('pans with the pointer', () => {
    const p = panBy(cam, 100, 50);
    expect(p.cx).toBeCloseTo(0, 12);
    expect(p.cy).toBeCloseTo(2.5, 12);
  });

  it('converts to and from a rotating frame', () => {
    const f = { ox: 1, oy: 1, oz: 0, angle: Math.PI / 2 };
    const t = toFrame(f, 1, 2, 3);
    expect(t[0]).toBeCloseTo(1, 12);
    expect(t[1]).toBeCloseTo(0, 12);
    const back = fromFrame(f, ...t);
    expect(back[0]).toBeCloseTo(1, 12);
    expect(back[1]).toBeCloseTo(2, 12);
    expect(back[2]).toBeCloseTo(3, 12);
  });

  it('chooses round scale-bar lengths', () => {
    expect(scaleBar(100).au).toBe(1);
    expect(scaleBar(100, 300).au).toBe(2);
    expect(scaleBar(1e6).au).toBe(0.0001);
  });
});

describe('sketching', () => {
  it('maps size to mass with a density per kind, and back', () => {
    expect(massFromRadius('star', 0.05)).toBeCloseTo(GM_SUN, 18);
    expect(massFromRadius('planet', 0.05) / GM_JUPITER).toBeCloseTo(1, 0);
    expect(massFromRadius('moon', 0.02) / GM_EARTH).toBeCloseTo(1, 0);
    expect(massFromRadius('probe', 1)).toBe(0);
    expect(radiusFromMass('planet', massFromRadius('planet', 0.031))).toBeCloseTo(0.031, 14);
    expect(radiusFromMass('probe', 0)).toBe(DEFAULT_RADIUS.probe);
  });

  it('reads a 1 au arrow as the Earth’s orbital speed', () => {
    expect(fmt.speed(ARROW_SPEED)).toBe('29.8 km/s');
  });

  it('gives circular orbits the right speed and sense', () => {
    const v = circularVelocity([2, 0, 0], [0, 0, 0], [0, 0, 0], 8);
    expect(v[0]).toBeCloseTo(0, 15);
    expect(v[1]).toBeCloseTo(2, 15);
    const cw = circularVelocity([2, 0, 0], [0, 0, 0], [0, 0.5, 0], 8, true);
    expect(cw[1]).toBeCloseTo(-1.5, 15);
    expect(circularVelocity([0, 0, 0], [0, 0, 0], [1, 2, 3], 1)).toEqual([1, 2, 3]);
    expect(escapeSpeed(8, 2)).toBeCloseTo(Math.sqrt(2) * 2, 15);
  });

  it('names new bodies without clashes', () => {
    expect(nextName('planet', new Set())).toBe('Aster');
    expect(nextName('planet', new Set(['Aster']))).toBe('Brume');
    const all = new Set(['Pebble', 'Wisp', 'Ash', 'Bead', 'Mote', 'Glint', 'Dew', 'Flint']);
    expect(nextName('moon', all)).toBe('Pebble 2');
    expect(colorFor('probe', 5)).toBe('#ffffff');
  });
});

describe('trails', () => {
  it('keeps the latest samples and lets bodies come and go', () => {
    const t = new Trails(3);
    const p: [number, number, number] = [0, 0, 0];
    t.record(0, [1, 2], new Float64Array([0, 0, 0, 10, 0, 0]));
    t.record(1, [1], new Float64Array([1, 0, 0]));
    t.record(2, [1, 3], new Float64Array([2, 0, 0, 30, 0, 0]));
    t.record(3, [1, 3], new Float64Array([3, 0, 0, 31, 0, 0]));
    expect(t.count).toBe(3);
    expect(t.time(0)).toBe(1);
    expect(t.get(1, 0, p)).toBe(true);
    expect(p[0]).toBe(1);
    expect(t.get(3, 0, p)).toBe(false);
    expect(t.get(3, 2, p)).toBe(true);
    expect(p[0]).toBe(31);
    // Body 2 is gone and its samples have aged out.
    expect(t.has(2)).toBe(false);
    expect(t.get(99, 0, p)).toBe(false);
    t.clear();
    expect(t.count).toBe(0);
  });
});

describe('saved systems', () => {
  const body = {
    name: 'A',
    color: '#123456',
    kind: 'planet' as const,
    mu: 1e-6,
    radius: 0.01,
    x: [1, 0, 0] as [number, number, number],
    v: [0, 0.01, 0] as [number, number, number],
  };

  it('round-trips', () => {
    const text = serialize({
      t: 5,
      scene: 'empty',
      integrator: 'rk4',
      collisions: 'bounce',
      restitution: 0.5,
      softening: 0.01,
      relativity: true,
      bodies: [body],
    });
    const s = parse(text);
    expect(s.format).toBe(FORMAT);
    expect(s.t).toBe(5);
    expect(s.integrator).toBe('rk4');
    expect(s.collisions).toBe('bounce');
    expect(s.relativity).toBe(true);
    expect(s.bodies[0]).toMatchObject({ name: 'A', mu: 1e-6, x: [1, 0, 0] });
  });

  it('rejects files that are not saved systems, with a reason', () => {
    expect(() => parse('not json')).toThrow(SceneFileError);
    expect(() => parse('{"format":"other"}')).toThrow(/not a saved system/);
    expect(() => parse(JSON.stringify({ format: FORMAT, version: 2, bodies: [body] }))).toThrow(/newer/);
    expect(() => parse(JSON.stringify({ format: FORMAT, version: 1, t: 0, bodies: [] }))).toThrow(/no bodies/);
    expect(() => parse(JSON.stringify({ format: FORMAT, version: 1, t: 0, bodies: [{ ...body, mu: 'x' }] }))).toThrow(
      /mass/,
    );
    expect(() => parse(JSON.stringify({ format: FORMAT, version: 1, t: 0, bodies: [{ ...body, x: [1, 2] }] }))).toThrow(
      /three numbers/,
    );
    const many = Array.from({ length: MAX_BODIES + 1 }, () => body);
    expect(() => parse(JSON.stringify({ format: FORMAT, version: 1, t: 0, bodies: many }))).toThrow(/more than/);
  });

  it('cleans up names, colours and unknown options', () => {
    const s = parse(
      JSON.stringify({
        format: FORMAT,
        version: 1,
        t: 0,
        integrator: 'magic',
        collisions: 'explode',
        restitution: 7,
        softening: -1,
        bodies: [{ ...body, name: 'x'.repeat(100), color: 'url(javascript:alert(1))', kind: 'dragon' }],
      }),
    );
    expect(s.integrator).toBe('ias15');
    expect(s.collisions).toBe('merge');
    expect(s.restitution).toBe(1);
    expect(s.softening).toBe(0);
    expect(s.bodies[0]!.name).toHaveLength(40);
    expect(s.bodies[0]!.color).toBe('#cccccc');
    expect(s.bodies[0]!.kind).toBe('planet');
  });
});
