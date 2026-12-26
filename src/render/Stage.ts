/**
 * Draws the scene on a 2D canvas: stars in the background, trails, orbits,
 * bodies, labels, the sketch being drawn, and its predicted path.
 */

import type { Elements } from '../physics/kepler';
import { stateFromElements } from '../physics/kepler';
import type { NBodySystem } from '../physics/system';
import { mulberry32 } from '../scenes/random';
import type { Trails } from '../ui/trails';
import { type Camera, type Frame, project, scaleBar, toFrame } from '../ui/view';
import { distance } from '../ui/format';

export interface Overlay {
  selected: number | null;
  hovered: number | null;
  /** Velocity arrow to draw: body id and its velocity in frame axes (au/day). */
  arrow: { id: number; vx: number; vy: number } | null;
  /** Arrow scale: au of arrow per au/day of speed. */
  arrowScale: number;
  /** Osculating orbit to draw for the selected body: elements about a primary at a position. */
  orbit: { mu: number; el: Elements; primary: readonly [number, number, number] } | null;
  /** Equal-area wedges (Kepler's second law). */
  areas: {
    mu: number;
    el: Elements;
    primary: readonly [number, number, number];
    wedges: number;
    current: number;
  } | null;
  sketch: SketchDrawing | null;
  preview: PreviewPath | null;
  showTrails: boolean;
  showLabels: boolean;
  enlarged: boolean;
}

export interface SketchDrawing {
  /** Frame coordinates of the body's centre. */
  x: number;
  y: number;
  radius: number;
  color: string;
  /** Arrow tip in frame coordinates, if aiming. */
  tip: [number, number] | null;
  label: string;
}

export interface PreviewPath {
  /** Points in frame coordinates. */
  points: Float64Array;
  count: number;
  /** How it ended. */
  end: 'running' | 'crash' | 'escape' | 'done';
}

const TAU = Math.PI * 2;

export class Stage {
  private readonly ctx: CanvasRenderingContext2D;
  private stars: { x: number; y: number; r: number; a: number }[] = [];
  private dpr = 1;
  private readonly tmp: [number, number, number] = [0, 0, 0];

  constructor(readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('2D canvas is not available');
    this.ctx = ctx;
  }

  resize(width: number, height: number, dpr: number): void {
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
    const rand = mulberry32(7);
    const n = Math.round((width * height) / 2600);
    this.stars = Array.from({ length: n }, () => ({
      x: rand() * width,
      y: rand() * height,
      r: rand() < 0.08 ? 1.3 : 0.7,
      a: 0.15 + rand() * 0.45,
    }));
  }

  /** Marker radius in px: the true size if it is larger, else a minimum by kind and mass. */
  markerRadius(sys: NBodySystem, i: number, cam: Camera, enlarged: boolean): number {
    const trueR = sys.radius[i]! * cam.scale;
    const kind = sys.meta[i]!.kind;
    if (enlarged && trueR >= 1.2) return trueR;
    const mu = sys.mu[i]!;
    let min: number;
    if (kind === 'star') min = 6 + Math.max(0, Math.min(4, Math.log10(mu / 2.959e-4) * 2 + 1));
    else if (kind === 'probe') min = 2.5;
    else if (kind === 'moon') min = 2.2;
    else min = 2.8 + Math.max(0, Math.min(3.2, Math.log10(mu / 8.9e-10 + 1) * 0.9));
    return Math.max(trueR, min);
  }

  draw(sys: NBodySystem, trails: Trails, cam: Camera, frame: Frame, frameAt: (k: number) => Frame, o: Overlay): void {
    const ctx = this.ctx;
    const { width, height } = cam;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // Background.
    const g = ctx.createLinearGradient(0, 0, 0, height);
    g.addColorStop(0, '#060912');
    g.addColorStop(1, '#0b1224');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#ffffff';
    for (const s of this.stars) {
      ctx.globalAlpha = s.a;
      ctx.fillRect(s.x, s.y, s.r, s.r);
    }
    ctx.globalAlpha = 1;

    if (o.areas) this.drawAreas(cam, frame, o.areas);
    if (o.showTrails) this.drawTrails(sys, trails, cam, frameAt);
    if (o.orbit) this.drawOrbit(cam, frame, o.orbit);
    if (o.preview) this.drawPreview(cam, o.preview);

    // Bodies, lightest first so stars sit on top of their planets' markers.
    const order = Array.from({ length: sys.n }, (_, i) => i).sort((a, b) => sys.mu[a]! - sys.mu[b]!);
    const labelled = new Set<number>();
    const heavy = order.filter((i) => sys.mu[i]! > 0).slice(-14);
    for (const i of heavy) labelled.add(i);
    for (const i of order) {
      const f = toFrame(frame, sys.x[3 * i]!, sys.x[3 * i + 1]!, sys.x[3 * i + 2]!);
      const [px, py] = project(cam, f[0], f[1], f[2]);
      const r = this.markerRadius(sys, i, cam, o.enlarged);
      if (px < -r - 50 || px > width + r + 50 || py < -r - 50 || py > height + r + 50) continue;
      const m = sys.meta[i]!;
      this.drawBody(px, py, r, m.color, m.kind);
      const id = m.id;
      if (id === o.selected || id === o.hovered) {
        ctx.strokeStyle = id === o.selected ? '#ffffff' : 'rgba(255,255,255,0.5)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(px, py, r + 5, 0, TAU);
        ctx.stroke();
      }
      if (o.showLabels && (labelled.has(i) || id === o.selected || id === o.hovered) && sys.n <= 40) {
        this.label(px + r + 5, py - r - 2, m.name, id === o.selected);
      } else if (id === o.selected || id === o.hovered) {
        this.label(px + r + 5, py - r - 2, m.name, true);
      }
      if (o.arrow?.id === id) {
        const tip = project(cam, f[0] + o.arrow.vx * o.arrowScale, f[1] + o.arrow.vy * o.arrowScale, f[2]);
        this.arrow(px, py, tip[0], tip[1], '#9ad1ff', true);
      }
    }
    if (o.sketch) this.drawSketch(cam, o.sketch);
    this.drawScale(cam);
  }

  private drawBody(x: number, y: number, r: number, color: string, kind: string): void {
    const ctx = this.ctx;
    if (kind === 'star') {
      const glow = ctx.createRadialGradient(x, y, r * 0.3, x, y, r * 3.2);
      glow.addColorStop(0, hexA(color, 0.55));
      glow.addColorStop(1, hexA(color, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(x, y, r * 3.2, 0, TAU);
      ctx.fill();
    }
    if (kind === 'probe') {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x, y - r - 1.5);
      ctx.lineTo(x + r + 1.5, y);
      ctx.lineTo(x, y + r + 1.5);
      ctx.lineTo(x - r - 1.5, y);
      ctx.closePath();
      ctx.fill();
      return;
    }
    const grad = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r);
    grad.addColorStop(0, lighten(color));
    grad.addColorStop(1, color);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }

  private label(x: number, y: number, text: string, strong: boolean): void {
    const ctx = this.ctx;
    ctx.font = `${strong ? 600 : 500} 12px system-ui, -apple-system, 'Segoe UI', sans-serif`;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(6,9,18,0.85)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = strong ? '#ffffff' : 'rgba(220,230,255,0.78)';
    ctx.fillText(text, x, y);
  }

  private drawTrails(sys: NBodySystem, trails: Trails, cam: Camera, frameAt: (k: number) => Frame): void {
    const ctx = this.ctx;
    const n = trails.count;
    if (n < 2) return;
    // Frames for every sample (shared by all bodies).
    const frames: Frame[] = [];
    for (let k = 0; k < n; k++) frames.push(frameAt(k));
    ctx.lineWidth = 1.25;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const chunk = Math.max(8, Math.ceil(n / 24));
    const xs = new Float64Array(n);
    const ys = new Float64Array(n);
    const ok = new Uint8Array(n);
    for (let i = 0; i < sys.n; i++) {
      const m = sys.meta[i]!;
      if (!trails.has(m.id)) continue;
      for (let k = 0; k < n; k++) {
        ok[k] = trails.get(m.id, k, this.tmp) ? 1 : 0;
        if (!ok[k]) continue;
        const f = toFrame(frames[k]!, this.tmp[0], this.tmp[1], this.tmp[2]);
        const p = project(cam, f[0], f[1], f[2]);
        xs[k] = p[0];
        ys[k] = p[1];
      }
      const base = m.kind === 'probe' ? 0.9 : 0.75;
      for (let start = 0; start < n - 1; start += chunk) {
        const end = Math.min(n - 1, start + chunk);
        ctx.strokeStyle = hexA(m.color, base * (0.08 + 0.92 * (end / (n - 1)) ** 1.6));
        ctx.beginPath();
        let open = false;
        for (let k = start; k < end; k++) {
          if (!ok[k] || !ok[k + 1]) {
            open = false;
            continue;
          }
          if (!open) {
            ctx.moveTo(xs[k]!, ys[k]!);
            open = true;
          }
          // Catmull–Rom through the samples, as cubic Béziers: smooth where steps are long.
          const k0 = k > 0 && ok[k - 1] ? k - 1 : k;
          const k3 = k + 2 < n && ok[k + 2] ? k + 2 : k + 1;
          const c1x = xs[k]! + (xs[k + 1]! - xs[k0]!) / 6;
          const c1y = ys[k]! + (ys[k + 1]! - ys[k0]!) / 6;
          const c2x = xs[k + 1]! - (xs[k3]! - xs[k]!) / 6;
          const c2y = ys[k + 1]! - (ys[k3]! - ys[k]!) / 6;
          ctx.bezierCurveTo(c1x, c1y, c2x, c2y, xs[k + 1]!, ys[k + 1]!);
        }
        ctx.stroke();
      }
    }
  }

  /** Points along an osculating ellipse (or a hyperbola's arc), in frame coordinates. */
  private conic(
    mu: number,
    el: Elements,
    primary: readonly [number, number, number],
    frame: Frame,
    cam: Camera,
    M0: number,
    M1: number,
    steps: number,
  ): [number, number][] {
    const pts: [number, number][] = [];
    for (let k = 0; k <= steps; k++) {
      const M = M0 + ((M1 - M0) * k) / steps;
      const s = stateFromElements(mu, { ...el, M });
      const f = toFrame(frame, primary[0] + s.x[0], primary[1] + s.x[1], primary[2] + s.x[2]);
      pts.push(project(cam, f[0], f[1], f[2]));
    }
    return pts;
  }

  private drawOrbit(cam: Camera, frame: Frame, orbit: NonNullable<Overlay['orbit']>): void {
    const ctx = this.ctx;
    const { mu, el, primary } = orbit;
    let pts: [number, number][];
    if (el.e < 1) pts = this.conic(mu, el, primary, frame, cam, 0, TAU, 180);
    else {
      // Hyperbola: the arc around periapsis out to about 20 periapsis distances.
      const H = Math.acosh(Math.min(1e6, 1 + 20 / el.e));
      const Mmax = el.e * Math.sinh(H) - H;
      pts = this.conic(mu, el, primary, frame, cam, -Mmax, Mmax, 160);
    }
    ctx.setLineDash([4, 5]);
    ctx.strokeStyle = 'rgba(180,205,255,0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const [k, p] of pts.entries()) {
      if (k === 0) ctx.moveTo(p[0], p[1]);
      else ctx.lineTo(p[0], p[1]);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private drawAreas(cam: Camera, frame: Frame, a: NonNullable<Overlay['areas']>): void {
    if (a.el.e >= 1) return;
    const ctx = this.ctx;
    const fc = toFrame(frame, a.primary[0], a.primary[1], a.primary[2]);
    const centre = project(cam, fc[0], fc[1], fc[2]);
    for (let w = 0; w < a.wedges; w++) {
      const M0 = (TAU * w) / a.wedges;
      const pts = this.conic(a.mu, a.el, a.primary, frame, cam, M0, M0 + TAU / a.wedges, 24);
      ctx.fillStyle =
        w === a.current ? 'rgba(111,182,255,0.30)' : w % 2 === 0 ? 'rgba(111,182,255,0.10)' : 'rgba(111,182,255,0.05)';
      ctx.beginPath();
      ctx.moveTo(centre[0], centre[1]);
      for (const p of pts) ctx.lineTo(p[0], p[1]);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(111,182,255,0.25)';
      ctx.lineWidth = 0.75;
      ctx.stroke();
    }
  }

  private drawPreview(cam: Camera, p: PreviewPath): void {
    if (p.count < 2) return;
    const ctx = this.ctx;
    ctx.setLineDash([2, 5]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.beginPath();
    let last: [number, number] = [0, 0];
    for (let k = 0; k < p.count; k++) {
      const q = project(cam, p.points[3 * k]!, p.points[3 * k + 1]!, p.points[3 * k + 2]!);
      if (k === 0) ctx.moveTo(q[0], q[1]);
      else ctx.lineTo(q[0], q[1]);
      last = q;
    }
    ctx.stroke();
    ctx.setLineDash([]);
    if (p.end === 'crash') {
      ctx.strokeStyle = '#ff6f6f';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(last[0] - 6, last[1] - 6);
      ctx.lineTo(last[0] + 6, last[1] + 6);
      ctx.moveTo(last[0] + 6, last[1] - 6);
      ctx.lineTo(last[0] - 6, last[1] + 6);
      ctx.stroke();
    }
  }

  private drawSketch(cam: Camera, s: SketchDrawing): void {
    const ctx = this.ctx;
    const [px, py] = project(cam, s.x, s.y, 0);
    const r = Math.max(3, s.radius * cam.scale);
    ctx.fillStyle = hexA(s.color, 0.35);
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, TAU);
    ctx.fill();
    ctx.stroke();
    if (s.tip) {
      const t = project(cam, s.tip[0], s.tip[1], 0);
      this.arrow(px, py, t[0], t[1], '#ffffff', false);
    }
    this.label(px + r + 6, py + r + 14, s.label, true);
  }

  private arrow(x0: number, y0: number, x1: number, y1: number, color: string, handle: boolean): void {
    const ctx = this.ctx;
    const len = Math.hypot(x1 - x0, y1 - y0);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    if (len > 6) {
      const ux = (x1 - x0) / len;
      const uy = (y1 - y0) / len;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 - 9 * ux + 5 * uy, y1 - 9 * uy - 5 * ux);
      ctx.lineTo(x1 - 9 * ux - 5 * uy, y1 - 9 * uy + 5 * ux);
      ctx.closePath();
      ctx.fill();
    }
    if (handle) {
      ctx.beginPath();
      ctx.arc(x1, y1, 6, 0, TAU);
      ctx.strokeStyle = 'rgba(154,209,255,0.7)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  private drawScale(cam: Camera): void {
    const ctx = this.ctx;
    const bar = scaleBar(cam.scale);
    const x = 16;
    const y = cam.height - 18;
    ctx.strokeStyle = 'rgba(220,230,255,0.7)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y - 5);
    ctx.lineTo(x, y);
    ctx.lineTo(x + bar.px, y);
    ctx.lineTo(x + bar.px, y - 5);
    ctx.stroke();
    ctx.font = '500 11px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = 'rgba(220,230,255,0.85)';
    ctx.fillText(distance(bar.au), x + 4, y - 8);
  }
}

function hexA(hex: string, a: number): string {
  if (hex.startsWith('hsl')) return hex.replace(/\)$/, ` / ${a.toFixed(3)})`);
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a.toFixed(3)})`;
}

function lighten(hex: string): string {
  if (hex.startsWith('hsl')) return hex.replace(/(\d+)%\)$/, (_, l: string) => `${Math.min(95, Number(l) + 18)}%)`);
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) => Math.round(c + (255 - c) * 0.45);
  return `rgb(${f((n >> 16) & 255)},${f((n >> 8) & 255)},${f(n & 255)})`;
}
