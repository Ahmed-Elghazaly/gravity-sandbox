/**
 * The application: wires the simulation, the canvas, the tools and the
 * panels together. Physics lives in src/physics and is tested on its own;
 * this file handles input, the animation loop and the interface.
 */

import { C_AU_DAY, GM_EARTH, GM_JUPITER, GM_SUN, MEAN_RADIUS_KM, auFromKm } from '../physics/constants';
import type { CollisionMode } from '../physics/collisions';
import { elementsFromState } from '../physics/kepler';
import { primaries } from '../physics/hierarchy';
import { INTEGRATOR_LABELS, type IntegratorName } from '../physics/integrators';
import { Simulation, type SimEvent, type SimOptions } from '../physics/simulation';
import { NBodySystem, type BodyInit, type BodyKind, type BodySnapshot } from '../physics/system';
import { drawEnergyChart, EnergyHistory } from '../render/EnergyChart';
import { Stage, type Overlay, type PreviewPath, type SketchDrawing } from '../render/Stage';
import { SCENES, sceneById, type Scene } from '../scenes/scenes';
import { detectHostDownloads, saveFile } from './downloads';
import * as fmt from './format';
import { parse, serialize, SceneFileError, MAX_BODIES } from './sceneFile';
import {
  ARROW_SPEED,
  DEFAULT_RADIUS,
  circularVelocity,
  colorFor,
  escapeSpeed,
  massFromRadius,
  nextName,
  radiusFromMass,
} from './sketch';
import { Trails } from './trails';
import {
  IDENTITY_FRAME,
  fromFrame,
  panBy,
  project,
  toFrame,
  unproject,
  zoomAt,
  type Camera,
  type Frame,
  type FrameMode,
} from './view';

/** Simulated days per real second. */
export const SPEEDS = [1 / 24, 0.25, 1, 2, 5, 10, 20, 30, 60, 120, 200, 365.25, 1000, 2000, 4000, 10_000, 36_525];

/** Real milliseconds per frame the physics may use before the simulation falls behind. */
const BUDGET_MS = 12;
const PREVIEW_BUDGET_MS = 6;
const PREVIEW_MAX_POINTS = 2400;

type Tool = 'select' | BodyKind;

interface Sketch {
  phase: 'sizing' | 'aiming';
  kind: BodyKind;
  /** Centre in frame coordinates. */
  cx: number;
  cy: number;
  radius: number;
  /** Arrow tip in frame coordinates. */
  tip: [number, number] | null;
  color: string;
  name: string;
  pointerId: number | null;
  wasRunning: boolean;
}

type Drag =
  | { kind: 'pan'; id: number; x: number; y: number; moved: boolean; downOnBody: number | null }
  | { kind: 'move'; id: number; body: number; moved: boolean; x: number; y: number }
  | { kind: 'velocity'; id: number; body: number };

interface Preview {
  sim: Simulation;
  candidateId: number;
  points: Float64Array;
  count: number;
  end: PreviewPath['end'];
  horizon: number;
  stride: number;
  steps: number;
  primaryId: number | null;
  startDistance: number;
}

export interface SavedState {
  scene: string;
}

export class App {
  private scene: Scene = SCENES[0]!;
  private sim!: Simulation;
  private running = true;
  private speedIndex = 8;
  private cam: Camera = { cx: 0, cy: 0, scale: 100, tilt: 0, width: 800, height: 600 };
  private frameMode: FrameMode = 'inertial';
  private frameBody: number | null = null;
  private framePrimary: number | null = null;
  private selected: number | null = null;
  private hovered: number | null = null;
  private tool: Tool = 'select';
  private circular = false;
  private showTrails = true;
  private sketch: Sketch | null = null;
  private preview: Preview | null = null;
  private drag: Drag | null = null;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinch: { dist: number; cx: number; cy: number } | null = null;
  private trails = new Trails(1500);
  private readonly energy = new EnergyHistory(600);
  private readonly undoStack: { bodies: BodySnapshot[]; t: number }[] = [];
  private readonly stage: Stage;
  private readonly canvas: HTMLCanvasElement;
  private lastFrame = 0;
  private lastPanel = 0;
  private lastEnergySample = -Infinity;
  private eventsSeen = 0;
  private stepsThisSecond = 0;
  private stepsPerSecond = 0;
  private lastRateAt = 0;
  private slow = false;
  private dpr = 1;
  private colorIndex = 0;
  private readonly reducedMotion: boolean;

  constructor(saved?: SavedState) {
    this.canvas = byIdAs('scene', HTMLCanvasElement);
    this.stage = new Stage(this.canvas);
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    detectHostDownloads();
    this.buildStaticUi();
    this.bindInput();
    const fromHash = decodeURIComponent(location.hash.slice(1));
    const start = sceneById(fromHash) ?? sceneById(saved?.scene ?? '') ?? SCENES[0]!;
    this.resize();
    this.loadScene(start);
    if (this.reducedMotion) this.setRunning(false);
    new ResizeObserver(() => {
      this.resize();
    }).observe(byId('canvas-wrap'));
    addEventListener('hashchange', () => {
      const s = sceneById(decodeURIComponent(location.hash.slice(1)));
      if (s && s.id !== this.scene.id) this.loadScene(s);
    });
    requestAnimationFrame((t) => {
      this.frame(t);
    });
  }

  saveState(): SavedState {
    return { scene: this.scene.id };
  }

  // ----- Scenes ------------------------------------------------------------

  private loadScene(
    scene: Scene,
    bodies?: BodyInit[],
    t = 0,
    options?: Partial<SimOptions>,
    relativity?: boolean,
  ): void {
    this.scene = scene;
    const sys = NBodySystem.from(bodies ?? scene.build());
    const rel = relativity ?? scene.options.relativity ?? false;
    const opts: SimOptions = {
      integrator: 'ias15',
      dt: 1,
      collisions: scene.options.collisions ?? 'merge',
      restitution: 1,
      softening: 0,
      relativitySource: null,
      c2: C_AU_DAY * C_AU_DAY,
      ...options,
    };
    this.sim = new Simulation(sys, opts);
    this.sim.t = t;
    if (rel) this.setRelativity(true);
    this.trails = new Trails(Math.max(200, Math.min(scene.trail ?? 1500, Math.round(150_000 / Math.max(1, sys.n)))));
    this.energy.clear();
    this.lastEnergySample = -Infinity;
    this.eventsSeen = 0;
    this.undoStack.length = 0;
    this.selected = null;
    this.hovered = null;
    this.cancelSketch();
    this.frameMode = 'inertial';
    this.frameBody = null;
    this.cam = {
      ...this.cam,
      cx: scene.view.centre?.[0] ?? 0,
      cy: scene.view.centre?.[1] ?? 0,
      tilt: ((scene.view.tilt ?? 0) * Math.PI) / 180,
      scale: this.cam.width / scene.view.span,
    };
    byIdAs('frame', HTMLSelectElement).value = 'inertial';
    if (scene.view.follow) {
      const i = sys.meta.findIndex((m) => m.name === scene.view.follow);
      if (i >= 0) this.setFrame(scene.view.frame ?? 'follow', sys.meta[i]!.id);
    }
    this.speedIndex = nearestSpeed(scene.speed);
    byIdAs('speed', HTMLSelectElement).value = String(this.speedIndex);
    if (location.hash.slice(1) !== scene.id) {
      try {
        history.replaceState(null, '', `#${scene.id}`);
      } catch {
        // Some sandboxed frames refuse history changes; the scene still loads.
      }
    }
    document.title = `${scene.title} · Perihelion`;
    this.renderSceneTab();
    this.syncPhysicsControls();
    this.renderBodyTab();
    this.updateUndo();
  }

  private restart(): void {
    this.loadScene(this.scene);
  }

  // ----- Animation loop ----------------------------------------------------

  private frame(now: number): void {
    const dtReal = Math.min(100, this.lastFrame === 0 ? 16 : now - this.lastFrame);
    this.lastFrame = now;
    if (this.running && !this.sketch) this.advance((SPEEDS[this.speedIndex]! * dtReal) / 1000);
    this.handleEvents();
    this.advancePreview();
    this.render();
    if (now - this.lastPanel > 250) {
      this.lastPanel = now;
      this.updatePanels(now);
    }
    requestAnimationFrame((t) => {
      this.frame(t);
    });
  }

  private advance(days: number): void {
    const target = this.sim.t + days;
    const t0 = performance.now();
    let steps = 0;
    const integ = this.sim.integrator;
    while (this.sim.t < target) {
      // Land exactly on the frame's time, then let IAS15 carry on with its own step.
      const remaining = target - this.sim.t;
      const planned = integ.dt;
      if (planned > remaining) {
        integ.dt = remaining;
        this.sim.step();
        if (integ.name !== 'ias15' || integ.dt > planned) integ.dt = planned;
      } else {
        this.sim.step();
      }
      steps++;
      this.recordTrail();
      if ((steps & 7) === 0 && performance.now() - t0 > BUDGET_MS) break;
    }
    this.slow = this.sim.t < target;
    this.stepsThisSecond += steps;
    this.sampleEnergy();
  }

  private stepOnce(): void {
    this.setRunning(false);
    this.sim.step();
    this.recordTrail();
    this.sampleEnergy(true);
    this.handleEvents();
    this.updatePanels(performance.now(), true);
  }

  private recordTrail(): void {
    const sys = this.sim.system;
    // At most a few samples per frame per scale of motion: skip if nothing moved a pixel.
    this.trails.record(
      this.sim.t,
      sys.meta.map((m) => m.id),
      sys.x,
    );
  }

  private sampleEnergy(force = false): void {
    const span = SPEEDS[this.speedIndex]! / 20;
    if (!force && this.sim.t - this.lastEnergySample < span) return;
    this.lastEnergySample = this.sim.t;
    const e = this.sim.conservation().relativeEnergyError;
    if (Number.isFinite(e)) this.energy.push(this.sim.t, e);
  }

  private handleEvents(): void {
    const ev = this.sim.events;
    while (this.eventsSeen < ev.length) {
      const e = ev[this.eventsSeen++]!;
      this.toast(describeEvent(e), true);
      if (e.type === 'merge') {
        if (this.selected === e.absorbed) this.selected = e.survivor;
        if (this.frameBody === e.absorbed) this.frameBody = e.survivor;
        this.renderBodyTab();
      }
    }
  }

  // ----- Frames --------------------------------------------------------------

  private setFrame(mode: FrameMode, bodyId: number | null): void {
    if (mode !== 'inertial' && bodyId === null) mode = 'inertial';
    this.frameMode = mode;
    this.frameBody = mode === 'inertial' ? null : bodyId;
    this.framePrimary = null;
    if (mode === 'rotating' && bodyId !== null) {
      const sys = this.sim.system;
      const p = primaries(sys.n, sys.x, sys.mu);
      const i = sys.indexOf(bodyId);
      const pi = i >= 0 ? p[i]! : -1;
      this.framePrimary = pi >= 0 ? sys.meta[pi]!.id : null;
      if (this.framePrimary === null) this.frameMode = 'follow';
    }
    byIdAs('frame', HTMLSelectElement).value = this.frameMode;
    this.cam = { ...this.cam, cx: 0, cy: 0 };
    if (this.frameMode === 'rotating') {
      // Centre the view on the primary so the whole orbit shows.
      const f = this.frameOf(this.sim.system);
      const sys = this.sim.system;
      const ip = this.framePrimary === null ? -1 : sys.indexOf(this.framePrimary);
      if (ip >= 0) {
        const c = toFrame(f, sys.x[3 * ip]!, sys.x[3 * ip + 1]!, sys.x[3 * ip + 2]!);
        this.cam = { ...this.cam, cx: c[0], cy: c[1] };
      }
    }
  }

  /** The current frame for a system (the live one or a preview copy). */
  private frameOf(sys: NBodySystem): Frame {
    if (this.frameMode === 'inertial' || this.frameBody === null) return IDENTITY_FRAME;
    const i = sys.indexOf(this.frameBody);
    if (i < 0) return IDENTITY_FRAME;
    const f: Frame = { ox: sys.x[3 * i]!, oy: sys.x[3 * i + 1]!, oz: sys.x[3 * i + 2]!, angle: 0 };
    if (this.frameMode === 'rotating' && this.framePrimary !== null) {
      const p = sys.indexOf(this.framePrimary);
      if (p >= 0) f.angle = Math.atan2(sys.x[3 * i + 1]! - sys.x[3 * p + 1]!, sys.x[3 * i]! - sys.x[3 * p]!);
    }
    return f;
  }

  private readonly t3: [number, number, number] = [0, 0, 0];
  private readonly t3b: [number, number, number] = [0, 0, 0];

  /** The frame at trail sample k. */
  private frameAtSample(k: number): Frame {
    if (this.frameMode === 'inertial' || this.frameBody === null) return IDENTITY_FRAME;
    if (!this.trails.get(this.frameBody, k, this.t3)) return this.frameOf(this.sim.system);
    const f: Frame = { ox: this.t3[0], oy: this.t3[1], oz: this.t3[2], angle: 0 };
    if (
      this.frameMode === 'rotating' &&
      this.framePrimary !== null &&
      this.trails.get(this.framePrimary, k, this.t3b)
    ) {
      f.angle = Math.atan2(this.t3[1] - this.t3b[1], this.t3[0] - this.t3b[0]);
    }
    return f;
  }

  /** Velocity of the frame at a world point (au/day), and its rotation rate. */
  private frameMotion(sys: NBodySystem, wx: number, wy: number): { vx: number; vy: number; vz: number; omega: number } {
    if (this.frameMode === 'inertial' || this.frameBody === null) return { vx: 0, vy: 0, vz: 0, omega: 0 };
    const i = sys.indexOf(this.frameBody);
    if (i < 0) return { vx: 0, vy: 0, vz: 0, omega: 0 };
    let vx = sys.v[3 * i]!;
    let vy = sys.v[3 * i + 1]!;
    const vz = sys.v[3 * i + 2]!;
    let omega = 0;
    if (this.frameMode === 'rotating' && this.framePrimary !== null) {
      const p = sys.indexOf(this.framePrimary);
      if (p >= 0) {
        const rx = sys.x[3 * i]! - sys.x[3 * p]!;
        const ry = sys.x[3 * i + 1]! - sys.x[3 * p + 1]!;
        const ux = sys.v[3 * i]! - sys.v[3 * p]!;
        const uy = sys.v[3 * i + 1]! - sys.v[3 * p + 1]!;
        omega = (rx * uy - ry * ux) / (rx * rx + ry * ry);
        // A point fixed in the rotating frame moves with ω ẑ × (x − x_F).
        const dx = wx - sys.x[3 * i]!;
        const dy = wy - sys.x[3 * i + 1]!;
        vx += -omega * dy;
        vy += omega * dx;
      }
    }
    return { vx, vy, vz, omega };
  }

  /** A body's velocity in frame axes (what its arrow shows). */
  private velocityInFrame(sys: NBodySystem, i: number, frame: Frame): [number, number] {
    const m = this.frameMotion(sys, sys.x[3 * i]!, sys.x[3 * i + 1]!);
    const ux = sys.v[3 * i]! - m.vx;
    const uy = sys.v[3 * i + 1]! - m.vy;
    const c = Math.cos(frame.angle);
    const s = Math.sin(frame.angle);
    return [c * ux + s * uy, -s * ux + c * uy];
  }

  /** World velocity from a velocity in frame axes at a world point. */
  private velocityFromFrame(
    sys: NBodySystem,
    frame: Frame,
    wx: number,
    wy: number,
    fvx: number,
    fvy: number,
  ): [number, number, number] {
    const m = this.frameMotion(sys, wx, wy);
    const c = Math.cos(frame.angle);
    const s = Math.sin(frame.angle);
    return [m.vx + c * fvx - s * fvy, m.vy + s * fvx + c * fvy, m.vz];
  }

  // ----- Rendering -----------------------------------------------------------

  private render(): void {
    const sys = this.sim.system;
    const frame = this.frameOf(sys);
    let arrow: Overlay['arrow'] = null;
    const showArrowFor = this.selected;
    if (!this.running && showArrowFor !== null && !this.sketch) {
      const i = sys.indexOf(showArrowFor);
      if (i >= 0) {
        const [vx, vy] = this.velocityInFrame(sys, i, frame);
        arrow = { id: showArrowFor, vx, vy };
      }
    }
    const overlay: Overlay = {
      selected: this.selected,
      hovered: this.hovered,
      arrow,
      arrowScale: 1 / ARROW_SPEED,
      orbit: this.orbitOverlay(),
      areas: this.areasOverlay(),
      sketch: this.sketchDrawing(),
      preview: this.preview ? { points: this.preview.points, count: this.preview.count, end: this.preview.end } : null,
      showTrails: this.showTrails,
      showLabels: true,
      enlarged: this.scene.sizes === 'enlarged',
    };
    this.stage.draw(sys, this.trails, this.cam, frame, (k) => this.frameAtSample(k), overlay);
  }

  /** The selected body's osculating orbit about its primary. */
  private orbitInfo(id: number): { i: number; p: number; mu: number; el: ReturnType<typeof elementsFromState> } | null {
    const sys = this.sim.system;
    const i = sys.indexOf(id);
    if (i < 0) return null;
    const p = primaries(sys.n, sys.x, sys.mu)[i]!;
    if (p < 0) return null;
    const mu = sys.mu[p]! + sys.mu[i]!;
    const el = elementsFromState(
      mu,
      [sys.x[3 * i]! - sys.x[3 * p]!, sys.x[3 * i + 1]! - sys.x[3 * p + 1]!, sys.x[3 * i + 2]! - sys.x[3 * p + 2]!],
      [sys.v[3 * i]! - sys.v[3 * p]!, sys.v[3 * i + 1]! - sys.v[3 * p + 1]!, sys.v[3 * i + 2]! - sys.v[3 * p + 2]!],
    );
    if (!Number.isFinite(el.a) || !Number.isFinite(el.e)) return null;
    return { i, p, mu, el };
  }

  private orbitOverlay(): Overlay['orbit'] {
    if (this.selected === null || this.sketch) return null;
    const o = this.orbitInfo(this.selected);
    if (!o) return null;
    // A rotating frame would smear a fixed ellipse; skip it there.
    if (this.frameMode === 'rotating') return null;
    const sys = this.sim.system;
    return { mu: o.mu, el: o.el, primary: [sys.x[3 * o.p]!, sys.x[3 * o.p + 1]!, sys.x[3 * o.p + 2]!] };
  }

  private areasOverlay(): Overlay['areas'] {
    const name = this.scene.areasFor;
    if (!name || this.frameMode === 'rotating') return null;
    const sys = this.sim.system;
    const i = sys.meta.findIndex((m) => m.name === name);
    if (i < 0) return null;
    const o = this.orbitInfo(sys.meta[i]!.id);
    if (!o || o.el.e >= 1) return null;
    const wedges = 12;
    const current = Math.floor((o.el.M / (2 * Math.PI)) * wedges) % wedges;
    return {
      mu: o.mu,
      el: o.el,
      primary: [sys.x[3 * o.p]!, sys.x[3 * o.p + 1]!, sys.x[3 * o.p + 2]!],
      wedges,
      current,
    };
  }

  private sketchDrawing(): SketchDrawing | null {
    const s = this.sketch;
    if (!s) return null;
    let label = `${s.name} · ${fmt.mass(this.sketchMass(s))}`;
    if (s.tip) {
      const v = this.sketchVelocity(s);
      if (v) {
        const sys = this.sim.system;
        const w = fromFrame(this.frameOf(sys), s.cx, s.cy, 0);
        const ref = this.frameMotion(sys, w[0], w[1]);
        label += ` · ${fmt.speed(Math.hypot(v[0] - ref.vx, v[1] - ref.vy))}`;
      }
    }
    return { x: s.cx, y: s.cy, radius: s.radius, color: s.color, tip: s.tip, label };
  }

  // ----- Sketching -----------------------------------------------------------

  private sketchMass(s: Sketch): number {
    return massFromRadius(s.kind, s.radius);
  }

  /** Primary (index) for a body at world point w with mass mu. */
  private primaryFor(w: readonly [number, number, number], mu: number): number {
    const sys = this.sim.system;
    const n = sys.n + 1;
    const x = new Float64Array(3 * n);
    x.set(sys.x);
    x.set(w, 3 * sys.n);
    const m = new Float64Array(n);
    m.set(sys.mu);
    m[sys.n] = mu;
    return primaries(n, x, m)[sys.n]!;
  }

  /** World velocity for the current sketch arrow (or circular orbit). */
  private sketchVelocity(s: Sketch): [number, number, number] | null {
    const sys = this.sim.system;
    const frame = this.frameOf(sys);
    const w = fromFrame(frame, s.cx, s.cy, 0);
    if (this.circular) {
      const p = this.primaryFor(w, this.sketchMass(s));
      if (p >= 0) {
        // Direction: counterclockwise unless the arrow points the other way round.
        let clockwise = false;
        if (s.tip) {
          const pf = toFrame(frame, sys.x[3 * p]!, sys.x[3 * p + 1]!, sys.x[3 * p + 2]!);
          const rx = s.cx - pf[0];
          const ry = s.cy - pf[1];
          const ax = s.tip[0] - s.cx;
          const ay = s.tip[1] - s.cy;
          clockwise = rx * ay - ry * ax < 0;
        }
        return circularVelocity(
          w,
          [sys.x[3 * p]!, sys.x[3 * p + 1]!, sys.x[3 * p + 2]!],
          [sys.v[3 * p]!, sys.v[3 * p + 1]!, sys.v[3 * p + 2]!],
          sys.mu[p]! + this.sketchMass(s),
          clockwise,
        );
      }
    }
    const tip = s.tip ?? [s.cx, s.cy];
    return this.velocityFromFrame(sys, frame, w[0], w[1], (tip[0] - s.cx) * ARROW_SPEED, (tip[1] - s.cy) * ARROW_SPEED);
  }

  private sketchBody(s: Sketch): BodyInit {
    const sys = this.sim.system;
    const w = fromFrame(this.frameOf(sys), s.cx, s.cy, 0);
    const v = this.sketchVelocity(s) ?? [0, 0, 0];
    return { name: s.name, color: s.color, kind: s.kind, mu: this.sketchMass(s), radius: s.radius, x: w, v };
  }

  private startSketch(kind: BodyKind, fx: number, fy: number, pointerId: number): void {
    if (this.sim.system.n >= MAX_BODIES) {
      this.toast(`That’s the most this app can follow at once (${MAX_BODIES} bodies).`);
      return;
    }
    const taken = new Set(this.sim.system.meta.map((m) => m.name));
    this.sketch = {
      phase: 'sizing',
      kind,
      cx: fx,
      cy: fy,
      radius: 0,
      tip: null,
      color: colorFor(kind, this.colorIndex++),
      name: nextName(kind, taken),
      pointerId,
      wasRunning: this.running,
    };
    this.setHint('Drag outwards to set the size, then let go.');
  }

  private finishSizing(): void {
    const s = this.sketch;
    if (!s) return;
    const minPx = 4;
    if (s.radius * this.cam.scale < minPx) s.radius = Math.max(DEFAULT_RADIUS[s.kind], minPx / this.cam.scale);
    if (s.kind === 'probe') s.radius = Math.min(s.radius, DEFAULT_RADIUS.probe);
    s.phase = 'aiming';
    s.pointerId = null;
    s.tip = null;
    this.setHint(
      this.circular
        ? 'Point which way round it should go, then click or let go to launch. Esc cancels.'
        : 'Drag (or move the mouse) to aim: longer is faster. Click or let go to launch. Esc cancels.',
    );
    this.restartPreview();
  }

  private commitSketch(): void {
    const s = this.sketch;
    if (!s) return;
    this.pushUndo();
    const body = this.sketchBody(s);
    const id = this.sim.addBody(body);
    this.sketch = null;
    this.preview = null;
    this.setHint(null);
    this.selected = id;
    this.energy.clear();
    this.renderBodyTab();
    this.toast(`${body.name} added: ${fmt.mass(body.mu)}.`);
    if (s.wasRunning) this.setRunning(true);
  }

  private cancelSketch(): void {
    const s = this.sketch;
    this.sketch = null;
    this.preview = null;
    this.setHint(null);
    if (s?.wasRunning) this.setRunning(true);
  }

  // ----- Preview ---------------------------------------------------------------

  private restartPreview(): void {
    const s = this.sketch;
    if (!s || s.phase !== 'aiming') {
      this.preview = null;
      return;
    }
    const sim = this.sim.clone();
    sim.setOptions({ collisions: this.sim.options.collisions === 'none' ? 'none' : 'merge' });
    const body = this.sketchBody(s);
    const candidateId = sim.addBody(body);
    const p = this.primaryFor(body.x, body.mu);
    const sys = this.sim.system;
    let horizon = 365.25 * 5;
    let startDistance = Infinity;
    let primaryId: number | null = null;
    if (p >= 0) {
      primaryId = sys.meta[p]!.id;
      const mu = sys.mu[p]! + body.mu;
      const rel: [number, number, number] = [
        body.x[0] - sys.x[3 * p]!,
        body.x[1] - sys.x[3 * p + 1]!,
        body.x[2] - sys.x[3 * p + 2]!,
      ];
      const vel: [number, number, number] = [
        body.v[0] - sys.v[3 * p]!,
        body.v[1] - sys.v[3 * p + 1]!,
        body.v[2] - sys.v[3 * p + 2]!,
      ];
      startDistance = Math.hypot(...rel);
      const el = elementsFromState(mu, rel, vel);
      horizon = Number.isFinite(el.period)
        ? Math.min(el.period * 1.02, 365.25 * 400)
        : (4 * this.cam.width) / this.cam.scale / Math.max(1e-6, Math.hypot(...vel));
    }
    this.preview = {
      sim,
      candidateId,
      points: new Float64Array(3 * PREVIEW_MAX_POINTS),
      count: 0,
      end: 'running',
      horizon: sim.t + Math.max(1, Math.min(horizon, 365.25 * 2000)),
      stride: 1,
      steps: 0,
      primaryId,
      startDistance,
    };
    this.addPreviewPoint();
  }

  private addPreviewPoint(): boolean {
    const p = this.preview!;
    const sys = p.sim.system;
    const i = sys.indexOf(p.candidateId);
    if (i < 0) return false;
    if (p.count >= PREVIEW_MAX_POINTS) {
      // Thin out: keep every other point and sample half as often from now on.
      for (let k = 0; k < PREVIEW_MAX_POINTS / 2; k++) p.points.copyWithin(3 * k, 6 * k, 6 * k + 3);
      p.count = PREVIEW_MAX_POINTS / 2;
      p.stride *= 2;
    }
    const f = toFrame(this.frameOf(sys), sys.x[3 * i]!, sys.x[3 * i + 1]!, sys.x[3 * i + 2]!);
    p.points.set(f, 3 * p.count);
    p.count++;
    return true;
  }

  private advancePreview(): void {
    const p = this.preview;
    if (!p || p.end !== 'running') return;
    const t0 = performance.now();
    while (performance.now() - t0 < PREVIEW_BUDGET_MS) {
      const before = p.sim.events.length;
      p.sim.step();
      p.steps++;
      if (p.sim.events.length > before) {
        const hit = p.sim.events
          .slice(before)
          .some((e) => e.type === 'merge' && (e.absorbed === p.candidateId || e.survivor === p.candidateId));
        if (hit) {
          const sys = p.sim.system;
          if (sys.indexOf(p.candidateId) >= 0) this.addPreviewPoint();
          else {
            // The candidate was absorbed: end the line at the body it hit.
            const e = p.sim.events[p.sim.events.length - 1] as Extract<SimEvent, { type: 'merge' }>;
            const j = sys.indexOf(e.survivor);
            if (j >= 0) {
              const f = toFrame(this.frameOf(sys), sys.x[3 * j]!, sys.x[3 * j + 1]!, sys.x[3 * j + 2]!);
              if (p.count < PREVIEW_MAX_POINTS) p.points.set(f, 3 * p.count++);
            }
          }
          p.end = 'crash';
          return;
        }
      }
      if (p.steps % p.stride === 0 && !this.addPreviewPoint()) {
        p.end = 'done';
        return;
      }
      if (p.sim.t >= p.horizon) {
        p.end = 'done';
        return;
      }
      if (p.primaryId !== null) {
        const sys = p.sim.system;
        const i = sys.indexOf(p.candidateId);
        const j = sys.indexOf(p.primaryId);
        if (i >= 0 && j >= 0) {
          const d = Math.hypot(sys.x[3 * i]! - sys.x[3 * j]!, sys.x[3 * i + 1]! - sys.x[3 * j + 1]!);
          if (d > Math.max(60 * p.startDistance, (6 * this.cam.width) / this.cam.scale)) {
            p.end = 'escape';
            return;
          }
        }
      }
    }
  }

  // ----- Input ---------------------------------------------------------------

  private bindInput(): void {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      this.onPointerDown(e);
    });
    c.addEventListener('pointermove', (e) => {
      this.onPointerMove(e);
    });
    c.addEventListener('pointerup', (e) => {
      this.onPointerUp(e);
    });
    c.addEventListener('pointercancel', (e) => {
      this.onPointerUp(e, true);
    });
    c.addEventListener('pointerleave', () => {
      if (this.drag === null) this.hovered = null;
    });
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const r = c.getBoundingClientRect();
        const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
        this.cam = zoomAt(this.cam, e.clientX - r.left, e.clientY - r.top, factor);
      },
      { passive: false },
    );
    c.addEventListener('dblclick', (e) => {
      const p = this.localPoint(e);
      const hit = this.hitTest(p[0], p[1]);
      if (hit !== null) {
        this.selected = hit;
        this.setFrame('follow', hit);
        this.renderBodyTab();
      }
    });
    c.addEventListener('contextmenu', (e) => {
      if (this.sketch) e.preventDefault();
    });
    addEventListener('keydown', (e) => {
      this.onKey(e);
    });
  }

  private localPoint(e: { clientX: number; clientY: number }): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  /** The body under a screen point, if any (generous on touch). */
  private hitTest(sx: number, sy: number, slop = 8): number | null {
    const sys = this.sim.system;
    const frame = this.frameOf(sys);
    let best: number | null = null;
    let bestD = Infinity;
    for (let i = 0; i < sys.n; i++) {
      const f = toFrame(frame, sys.x[3 * i]!, sys.x[3 * i + 1]!, sys.x[3 * i + 2]!);
      const [px, py] = project(this.cam, f[0], f[1], f[2]);
      const r = this.stage.markerRadius(sys, i, this.cam, this.scene.sizes === 'enlarged');
      const d = Math.hypot(px - sx, py - sy);
      if (d <= r + slop && d - r < bestD) {
        bestD = d - r;
        best = sys.meta[i]!.id;
      }
    }
    return best;
  }

  /** Screen position of the selected body's arrow tip (when paused). */
  private arrowTip(id: number): [number, number] | null {
    if (this.running) return null;
    const sys = this.sim.system;
    const i = sys.indexOf(id);
    if (i < 0) return null;
    const frame = this.frameOf(sys);
    const f = toFrame(frame, sys.x[3 * i]!, sys.x[3 * i + 1]!, sys.x[3 * i + 2]!);
    const [vx, vy] = this.velocityInFrame(sys, i, frame);
    return project(this.cam, f[0] + vx / ARROW_SPEED, f[1] + vy / ARROW_SPEED, f[2]);
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.canvas.focus({ preventScroll: true });
    const [sx, sy] = this.localPoint(e);
    this.pointers.set(e.pointerId, { x: sx, y: sy });
    this.canvas.setPointerCapture(e.pointerId);
    if (this.pointers.size === 2) {
      // Second finger: switch to pinch, abandoning any one-finger action.
      if (this.sketch?.phase === 'sizing') this.cancelSketch();
      this.drag = null;
      const [a, b] = [...this.pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
      this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      return;
    }
    if (this.pointers.size > 2) return;
    const [fx, fy] = unproject(this.cam, sx, sy);
    if (this.sketch?.phase === 'aiming') {
      this.sketch.pointerId = e.pointerId;
      this.sketch.tip = [fx, fy];
      this.restartPreview();
      return;
    }
    if (this.tool !== 'select') {
      this.startSketch(this.tool, fx, fy, e.pointerId);
      return;
    }
    // Select tool: velocity handle, body, or empty space.
    if (this.selected !== null) {
      const tip = this.arrowTip(this.selected);
      if (tip && Math.hypot(tip[0] - sx, tip[1] - sy) < 14) {
        this.pushUndo();
        this.drag = { kind: 'velocity', id: e.pointerId, body: this.selected };
        return;
      }
    }
    const hit = this.hitTest(sx, sy, e.pointerType === 'touch' ? 14 : 8);
    if (hit !== null) {
      this.select(hit);
      if (!this.running) {
        this.drag = { kind: 'move', id: e.pointerId, body: hit, moved: false, x: sx, y: sy };
        return;
      }
    }
    this.drag = { kind: 'pan', id: e.pointerId, x: sx, y: sy, moved: false, downOnBody: hit };
  }

  private onPointerMove(e: PointerEvent): void {
    const [sx, sy] = this.localPoint(e);
    const prev = this.pointers.get(e.pointerId);
    if (prev) this.pointers.set(e.pointerId, { x: sx, y: sy });
    if (this.pinch && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      this.cam = panBy(this.cam, cx - this.pinch.cx, cy - this.pinch.cy);
      if (this.pinch.dist > 0) this.cam = zoomAt(this.cam, cx, cy, dist / this.pinch.dist);
      this.pinch = { dist, cx, cy };
      return;
    }
    const [fx, fy] = unproject(this.cam, sx, sy);
    const s = this.sketch;
    if (s) {
      if (s.phase === 'sizing' && s.pointerId === e.pointerId) {
        s.radius = Math.hypot(fx - s.cx, fy - s.cy);
      } else if (
        s.phase === 'aiming' &&
        (s.pointerId === e.pointerId || (s.pointerId === null && e.pointerType === 'mouse'))
      ) {
        s.tip = [fx, fy];
        this.restartPreview();
      }
      return;
    }
    const d = this.drag;
    if (d && d.id === e.pointerId) {
      if (d.kind === 'pan') {
        if (!d.moved && Math.hypot(sx - d.x, sy - d.y) < 4) return;
        d.moved = true;
        this.cam = panBy(this.cam, sx - d.x, sy - d.y);
        d.x = sx;
        d.y = sy;
      } else if (d.kind === 'move') {
        if (!d.moved) {
          if (Math.hypot(sx - d.x, sy - d.y) < 4) return;
          d.moved = true;
          this.pushUndo();
        }
        this.moveBody(d.body, fx, fy);
      } else {
        this.setBodyVelocityFromTip(d.body, fx, fy);
      }
      return;
    }
    if (e.pointerType === 'mouse' && this.tool === 'select') {
      const h = this.hitTest(sx, sy);
      if (h !== this.hovered) this.hovered = h;
      const tip = this.selected !== null ? this.arrowTip(this.selected) : null;
      this.canvas.style.cursor =
        tip && Math.hypot(tip[0] - sx, tip[1] - sy) < 14 ? 'crosshair' : h !== null ? 'pointer' : 'grab';
    }
  }

  private onPointerUp(e: PointerEvent, cancelled = false): void {
    this.pointers.delete(e.pointerId);
    if (this.pinch) {
      if (this.pointers.size < 2) this.pinch = null;
      return;
    }
    const s = this.sketch;
    if (s) {
      if (cancelled) {
        if (s.phase === 'sizing') this.cancelSketch();
        return;
      }
      if (s.phase === 'sizing' && s.pointerId === e.pointerId) this.finishSizing();
      else if (s.phase === 'aiming' && s.pointerId === e.pointerId) this.commitSketch();
      return;
    }
    const d = this.drag;
    if (d && d.id === e.pointerId) {
      if (d.kind === 'pan' && !d.moved && d.downOnBody === null) this.select(null);
      if (d.kind === 'move' && d.moved) this.afterEdit();
      if (d.kind === 'velocity') this.afterEdit();
      this.drag = null;
    }
  }

  private onKey(e: KeyboardEvent): void {
    const target = e.target as HTMLElement | null;
    const typing =
      target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA');
    if (typing && e.key !== 'Escape') return;
    if (byIdAs('help', HTMLDialogElement).open) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      this.undo();
      return;
    }
    if (mod || e.altKey) return;
    switch (e.key) {
      case ' ':
        e.preventDefault();
        this.setRunning(!this.running);
        break;
      case '.':
        this.stepOnce();
        break;
      case '+':
      case '=':
        this.setSpeed(this.speedIndex + 1);
        break;
      case '-':
      case '_':
        this.setSpeed(this.speedIndex - 1);
        break;
      case 'Escape':
        if (this.sketch) this.cancelSketch();
        else this.select(null);
        break;
      case 's':
      case 'S':
        this.setTool('select');
        break;
      case '1':
        this.setTool('star');
        break;
      case '2':
        this.setTool('planet');
        break;
      case '3':
        this.setTool('moon');
        break;
      case '4':
        this.setTool('probe');
        break;
      case 'c':
      case 'C':
        this.setCircular(!this.circular);
        break;
      case 't':
      case 'T':
        this.setTrails(!this.showTrails);
        break;
      case 'f':
      case 'F':
        if (this.selected !== null) this.setFrame(this.frameMode === 'inertial' ? 'follow' : 'inertial', this.selected);
        break;
      case '0':
        this.fitView();
        break;
      case 'r':
      case 'R':
        this.restart();
        break;
      case 'Delete':
      case 'Backspace':
        if (this.selected !== null) this.deleteBody(this.selected);
        break;
      case '?':
        this.openHelp();
        break;
      case 'ArrowLeft':
        this.cam = panBy(this.cam, 60, 0);
        break;
      case 'ArrowRight':
        this.cam = panBy(this.cam, -60, 0);
        break;
      case 'ArrowUp':
        this.cam = panBy(this.cam, 0, 60);
        break;
      case 'ArrowDown':
        this.cam = panBy(this.cam, 0, -60);
        break;
      case '[':
        this.cam = zoomAt(this.cam, this.cam.width / 2, this.cam.height / 2, 1 / 1.25);
        break;
      case ']':
        this.cam = zoomAt(this.cam, this.cam.width / 2, this.cam.height / 2, 1.25);
        break;
      default:
        return;
    }
  }

  // ----- Editing -------------------------------------------------------------

  private pushUndo(): void {
    this.undoStack.push({ bodies: this.sim.system.snapshots(), t: this.sim.t });
    if (this.undoStack.length > 40) this.undoStack.shift();
    this.updateUndo();
  }

  private undo(): void {
    const last = this.undoStack.pop();
    if (!last) return;
    this.cancelSketch();
    this.sim.system.replaceAll(last.bodies);
    this.sim.t = last.t;
    this.afterEdit();
    this.trails.clear();
    if (this.selected !== null && this.sim.system.indexOf(this.selected) < 0) this.selected = null;
    this.updateUndo();
    this.renderBodyTab();
    this.toast('Undone.');
  }

  private updateUndo(): void {
    byIdAs('undo', HTMLButtonElement).disabled = this.undoStack.length === 0;
  }

  /** After the user changed bodies: new conservation baselines. */
  private afterEdit(): void {
    this.sim.rebaseline(true);
    this.energy.clear();
    this.lastEnergySample = -Infinity;
    if (this.sim.options.relativitySource !== null) this.setRelativity(true);
    this.renderBodyTab();
  }

  private moveBody(id: number, fx: number, fy: number): void {
    const sys = this.sim.system;
    const i = sys.indexOf(id);
    if (i < 0) return;
    const frame = this.frameOf(sys);
    const f = toFrame(frame, sys.x[3 * i]!, sys.x[3 * i + 1]!, sys.x[3 * i + 2]!);
    const w = fromFrame(frame, fx, fy, f[2]);
    sys.x[3 * i] = w[0];
    sys.x[3 * i + 1] = w[1];
    sys.x[3 * i + 2] = w[2];
    sys.version++;
  }

  private setBodyVelocityFromTip(id: number, fx: number, fy: number): void {
    const sys = this.sim.system;
    const i = sys.indexOf(id);
    if (i < 0) return;
    const frame = this.frameOf(sys);
    const f = toFrame(frame, sys.x[3 * i]!, sys.x[3 * i + 1]!, sys.x[3 * i + 2]!);
    const v = this.velocityFromFrame(
      sys,
      frame,
      sys.x[3 * i]!,
      sys.x[3 * i + 1]!,
      (fx - f[0]) * ARROW_SPEED,
      (fy - f[1]) * ARROW_SPEED,
    );
    sys.v[3 * i] = v[0];
    sys.v[3 * i + 1] = v[1];
    sys.version++;
  }

  private deleteBody(id: number): void {
    const sys = this.sim.system;
    const i = sys.indexOf(id);
    if (i < 0) return;
    this.pushUndo();
    const name = sys.meta[i]!.name;
    this.sim.removeBody(id);
    if (this.selected === id) this.selected = null;
    if (this.frameBody === id || this.framePrimary === id) this.setFrame('inertial', null);
    this.afterEdit();
    this.toast(`${name} deleted.`);
  }

  private circularize(id: number): void {
    const o = this.orbitInfo(id);
    if (!o) return;
    this.pushUndo();
    const sys = this.sim.system;
    const { i, p } = o;
    // Keep the sense of rotation it already has.
    const clockwise = o.el.h[2] < 0;
    const v = circularVelocity(
      [sys.x[3 * i]!, sys.x[3 * i + 1]!, sys.x[3 * i + 2]!],
      [sys.x[3 * p]!, sys.x[3 * p + 1]!, sys.x[3 * p + 2]!],
      [sys.v[3 * p]!, sys.v[3 * p + 1]!, sys.v[3 * p + 2]!],
      o.mu,
      clockwise,
    );
    sys.v.set(v, 3 * i);
    sys.version++;
    this.afterEdit();
  }

  private select(id: number | null): void {
    this.selected = id;
    if (id !== null) this.showTab('body');
    this.renderBodyTab();
  }

  // ----- Controls --------------------------------------------------------------

  private setRunning(on: boolean): void {
    this.running = on;
    const b = byIdAs('play', HTMLButtonElement);
    b.textContent = on ? 'Pause' : 'Play';
    b.setAttribute('aria-pressed', String(!on));
  }

  private setSpeed(index: number): void {
    this.speedIndex = Math.max(0, Math.min(SPEEDS.length - 1, index));
    byIdAs('speed', HTMLSelectElement).value = String(this.speedIndex);
  }

  private setTool(tool: Tool): void {
    if (this.sketch) this.cancelSketch();
    this.tool = tool;
    for (const b of document.querySelectorAll<HTMLButtonElement>('.tool'))
      b.setAttribute('aria-checked', String(b.dataset.tool === tool));
    this.canvas.style.cursor = tool === 'select' ? 'grab' : 'crosshair';
    this.setHint(tool === 'select' ? null : `Press where the ${tool} should go and drag outwards to set its size.`);
  }

  private setCircular(on: boolean): void {
    this.circular = on;
    byIdAs('circular', HTMLInputElement).checked = on;
    if (this.sketch?.phase === 'aiming') this.restartPreview();
  }

  private setTrails(on: boolean): void {
    this.showTrails = on;
    byIdAs('trails', HTMLInputElement).checked = on;
  }

  private setRelativity(on: boolean): void {
    const sys = this.sim.system;
    let heaviest = -1;
    for (let i = 0; i < sys.n; i++) if (heaviest < 0 || sys.mu[i]! > sys.mu[heaviest]!) heaviest = i;
    const id = on && heaviest >= 0 && sys.mu[heaviest]! > 0 ? sys.meta[heaviest]!.id : null;
    if (id !== this.sim.options.relativitySource) {
      this.sim.setOptions({ relativitySource: id });
      this.energy.clear();
    }
    byIdAs('relativity', HTMLInputElement).checked = id !== null;
  }

  private fitView(): void {
    const sys = this.sim.system;
    if (sys.n === 0) return;
    const frame = this.frameOf(sys);
    // Ignore bodies far beyond the rest (escapees) by using the 5th–95th percentile when many.
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < sys.n; i++) {
      const f = toFrame(frame, sys.x[3 * i]!, sys.x[3 * i + 1]!, sys.x[3 * i + 2]!);
      xs.push(f[0]);
      ys.push(f[1]);
    }
    xs.sort((a, b) => a - b);
    ys.sort((a, b) => a - b);
    const lo = sys.n > 10 ? Math.floor(sys.n * 0.03) : 0;
    const hi = sys.n - 1 - lo;
    const minX = xs[lo]!;
    const maxX = xs[hi]!;
    const minY = ys[lo]!;
    const maxY = ys[hi]!;
    const span = Math.max(maxX - minX, ((maxY - minY) * this.cam.width) / this.cam.height, 1e-4);
    this.cam = { ...this.cam, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, scale: this.cam.width / (span * 1.25) };
  }

  private resize(): void {
    const wrap = byId('canvas-wrap');
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    if (w === 0 || h === 0) return;
    this.dpr = Math.min(2, devicePixelRatio || 1);
    const oldW = this.cam.width;
    this.stage.resize(w, h, this.dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    // Keep the same span of space across the width.
    this.cam = { ...this.cam, width: w, height: h, scale: (this.cam.scale * w) / (oldW || w) };
    const chart = byIdAs('energy-chart', HTMLCanvasElement);
    const cw = chart.clientWidth || 280;
    chart.width = Math.round(cw * this.dpr);
    chart.height = Math.round(110 * this.dpr);
  }

  private setHint(text: string | null): void {
    const h = byId('sketch-hint');
    h.hidden = text === null;
    h.textContent = text ?? '';
  }

  private lastMergeToast: { node: HTMLElement; count: number; at: number } | null = null;

  private toast(text: string, merge = false): void {
    const box = byId('toasts');
    // Many collisions close together (planet formation) share one line.
    const now = performance.now();
    const last = this.lastMergeToast;
    if (merge && last && now - last.at < 2500 && last.node.isConnected) {
      last.count++;
      last.at = now;
      last.node.textContent = `${last.count} collisions in the last few seconds. Latest: ${text}`;
      return;
    }
    const t = el('p', { class: 'toast', text });
    if (merge) this.lastMergeToast = { node: t, count: 1, at: now };
    box.append(t);
    while (box.children.length > 3) box.firstElementChild?.remove();
    setTimeout(() => {
      t.remove();
    }, 4200);
  }

  private openHelp(): void {
    const d = byIdAs('help', HTMLDialogElement);
    if (!d.open) d.showModal();
  }

  // ----- Static UI -----------------------------------------------------------

  private buildStaticUi(): void {
    const speed = byIdAs('speed', HTMLSelectElement);
    SPEEDS.forEach((s, i) => {
      speed.append(el('option', { value: String(i), text: fmt.speedLabel(s) }));
    });
    speed.addEventListener('change', () => {
      this.setSpeed(Number(speed.value));
    });
    byId('play').addEventListener('click', () => {
      this.setRunning(!this.running);
    });
    byId('step').addEventListener('click', () => {
      this.stepOnce();
    });
    byId('help-open').addEventListener('click', () => {
      this.openHelp();
    });
    byId('help-close').addEventListener('click', () => {
      byIdAs('help', HTMLDialogElement).close();
    });
    for (const b of document.querySelectorAll<HTMLButtonElement>('.tool')) {
      b.addEventListener('click', () => {
        this.setTool((b.dataset.tool ?? 'select') as Tool);
      });
    }
    byIdAs('circular', HTMLInputElement).addEventListener('change', (e) => {
      this.setCircular((e.target as HTMLInputElement).checked);
    });
    byIdAs('trails', HTMLInputElement).addEventListener('change', (e) => {
      this.setTrails((e.target as HTMLInputElement).checked);
    });
    byId('undo').addEventListener('click', () => {
      this.undo();
    });
    byId('fit').addEventListener('click', () => {
      this.fitView();
    });
    const frame = byIdAs('frame', HTMLSelectElement);
    frame.addEventListener('change', () => {
      const mode = frame.value as FrameMode;
      if (mode !== 'inertial' && this.selected === null) {
        this.toast('Select a body first, then choose to follow it.');
        frame.value = this.frameMode;
        return;
      }
      this.setFrame(mode, this.selected);
    });
    byId('energy-chip').addEventListener('click', () => {
      this.showTab('physics');
    });

    // Tabs.
    for (const name of ['scene', 'body', 'physics'] as const) {
      byId(`tab-btn-${name}`).addEventListener('click', () => {
        this.showTab(name);
      });
    }

    // Scene tab.
    const list = byId('scene-list');
    for (const s of SCENES) {
      const b = el(
        'button',
        { type: 'button', class: 'scene-item', 'data-scene': s.id },
        el('strong', { text: s.title }),
        el('span', { text: s.blurb }),
      );
      b.addEventListener('click', () => {
        this.loadScene(s);
      });
      list.append(b);
    }
    byId('reset').addEventListener('click', () => {
      this.restart();
    });
    byId('save-system').addEventListener('click', () => void this.saveSystem());
    byId('load-system').addEventListener('click', () => {
      byIdAs('load-file', HTMLInputElement).click();
    });
    byIdAs('load-file', HTMLInputElement).addEventListener(
      'change',
      (e) => void this.loadSystem(e.target as HTMLInputElement),
    );
    byId('save-picture').addEventListener('click', () => void this.savePicture());

    // Body tab.
    const name = byIdAs('body-name', HTMLInputElement);
    name.addEventListener('change', () => {
      const i = this.selected === null ? -1 : this.sim.system.indexOf(this.selected);
      if (i >= 0 && name.value.trim()) {
        this.sim.system.meta[i]!.name = name.value.trim().slice(0, 40);
        this.renderBodyTab();
      }
    });
    const massIn = byIdAs('body-mass', HTMLInputElement);
    massIn.addEventListener('pointerdown', () => {
      this.pushUndo();
    });
    massIn.addEventListener(
      'keydown',
      () => {
        this.pushUndo();
      },
      { once: false },
    );
    massIn.addEventListener('input', () => {
      this.setSelectedMass(GM_SUN * 10 ** Number(massIn.value), false);
    });
    massIn.addEventListener('change', () => {
      this.afterEdit();
    });
    const radIn = byIdAs('body-radius', HTMLInputElement);
    radIn.addEventListener('pointerdown', () => {
      this.pushUndo();
    });
    radIn.addEventListener('input', () => {
      const i = this.selected === null ? -1 : this.sim.system.indexOf(this.selected);
      if (i < 0) return;
      this.sim.system.radius[i] = 10 ** Number(radIn.value);
      this.sim.system.version++;
      this.renderBodyFacts();
    });
    radIn.addEventListener('change', () => {
      this.afterEdit();
    });
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-mass]')) {
      b.addEventListener('click', () => {
        this.pushUndo();
        const preset = b.dataset.mass;
        const mu = preset === 'earth' ? GM_EARTH : preset === 'jupiter' ? GM_JUPITER : preset === 'sun' ? GM_SUN : 0;
        this.setSelectedMass(mu, true);
        this.afterEdit();
      });
    }
    byId('body-follow').addEventListener('click', () => {
      if (this.selected === null) return;
      if (this.frameMode !== 'inertial' && this.frameBody === this.selected) this.setFrame('inertial', null);
      else this.setFrame('follow', this.selected);
      this.renderBodyTab();
    });
    byId('body-circular').addEventListener('click', () => {
      if (this.selected !== null) this.circularize(this.selected);
    });
    byId('body-delete').addEventListener('click', () => {
      if (this.selected !== null) this.deleteBody(this.selected);
    });

    // Physics tab.
    const integ = byIdAs('integrator', HTMLSelectElement);
    for (const [k, label] of Object.entries(INTEGRATOR_LABELS)) integ.append(el('option', { value: k, text: label }));
    integ.addEventListener('change', () => {
      const name = integ.value as IntegratorName;
      const dt = name === 'ias15' ? Math.abs(this.sim.integrator.dt) || 1 : this.defaultFixedStep();
      this.sim.setIntegrator(name, dt);
      byIdAs('dt', HTMLInputElement).value = String(roundStep(dt));
      this.energy.clear();
      this.syncPhysicsControls();
    });
    const dtIn = byIdAs('dt', HTMLInputElement);
    dtIn.addEventListener('change', () => {
      const v = Number(dtIn.value);
      if (Number.isFinite(v) && v > 0) {
        this.sim.setOptions({ dt: v });
        this.energy.clear();
        this.sim.rebaseline();
      }
    });
    const col = byIdAs('collisions', HTMLSelectElement);
    col.addEventListener('change', () => {
      this.sim.setOptions({ collisions: col.value as CollisionMode });
      this.syncPhysicsControls();
    });
    const rest = byIdAs('restitution', HTMLInputElement);
    rest.addEventListener('input', () => {
      this.sim.setOptions({ restitution: Number(rest.value) });
      byId('restitution-out').textContent = Number(rest.value).toFixed(2);
    });
    const soft = byIdAs('softening', HTMLSelectElement);
    soft.addEventListener('change', () => {
      this.sim.setOptions({ softening: Number(soft.value) });
      this.energy.clear();
    });
    byIdAs('relativity', HTMLInputElement).addEventListener('change', (e) => {
      this.setRelativity((e.target as HTMLInputElement).checked);
    });
  }

  private defaultFixedStep(): number {
    // A step that gives the fastest orbit about 200 steps.
    let shortest = Infinity;
    const sys = this.sim.system;
    const p = primaries(sys.n, sys.x, sys.mu);
    for (let i = 0; i < sys.n; i++) {
      const j = p[i]!;
      if (j < 0) continue;
      const r = Math.hypot(
        sys.x[3 * i]! - sys.x[3 * j]!,
        sys.x[3 * i + 1]! - sys.x[3 * j + 1]!,
        sys.x[3 * i + 2]! - sys.x[3 * j + 2]!,
      );
      const T = 2 * Math.PI * Math.sqrt((r * r * r) / (sys.mu[j]! + sys.mu[i]!));
      if (T < shortest) shortest = T;
    }
    return Number.isFinite(shortest) ? roundStep(shortest / 200) : 1;
  }

  private setSelectedMass(mu: number, preset: boolean): void {
    const sys = this.sim.system;
    const i = this.selected === null ? -1 : sys.indexOf(this.selected);
    if (i < 0) return;
    const m = sys.meta[i]!;
    sys.mu[i] = mu;
    if (preset) {
      // Presets also set a matching size: true size in true-scale scenes, the sketch rule otherwise.
      const name = mu === GM_SUN ? 'sun' : mu === GM_JUPITER ? 'jupiter' : mu === GM_EARTH ? 'earth' : null;
      if (mu === 0) m.kind = 'probe';
      else if (m.kind === 'probe') m.kind = mu >= 0.08 * GM_SUN ? 'star' : 'planet';
      if (name && this.scene.sizes === 'true') sys.radius[i] = auFromKm(MEAN_RADIUS_KM[name]);
      else if (mu > 0) sys.radius[i] = radiusFromMass(mu >= 0.08 * GM_SUN ? 'star' : 'planet', mu);
    }
    sys.version++;
    this.renderBodyFacts();
    this.syncBodySliders();
  }

  private showTab(name: 'scene' | 'body' | 'physics'): void {
    for (const n of ['scene', 'body', 'physics'] as const) {
      byId(`tab-${n}`).hidden = n !== name;
      byId(`tab-btn-${n}`).setAttribute('aria-selected', String(n === name));
    }
    if (name === 'physics') this.resize();
  }

  private renderSceneTab(): void {
    const s = this.scene;
    byId('scene-title').textContent = s.title;
    const about = byId('scene-about');
    about.replaceChildren(...s.about.map((p) => el('p', { text: p })));
    byId('scene-sizes').textContent =
      s.sizes === 'true'
        ? 'Sizes are true to scale: most bodies are far smaller than a pixel, so their markers are enlarged on screen only. Collisions use the true sizes.'
        : 'Sizes are enlarged far beyond real ones, so that crashes happen at this scale. What you see is the size used for collisions.';
    byId('scene-sources').replaceChildren(...s.sources.map((x) => el('li', { text: x })));
    for (const b of document.querySelectorAll<HTMLButtonElement>('.scene-item'))
      b.setAttribute('aria-current', String(b.dataset.scene === s.id));
  }

  private syncPhysicsControls(): void {
    const o = this.sim.options;
    byIdAs('integrator', HTMLSelectElement).value = o.integrator;
    byId('dt-field').hidden = o.integrator === 'ias15';
    byIdAs('dt', HTMLInputElement).value = String(roundStep(Math.abs(this.sim.integrator.dt)));
    byIdAs('collisions', HTMLSelectElement).value = o.collisions;
    byId('restitution-field').hidden = o.collisions !== 'bounce';
    byIdAs('restitution', HTMLInputElement).value = String(o.restitution);
    byId('restitution-out').textContent = o.restitution.toFixed(2);
    byIdAs('softening', HTMLSelectElement).value = String(o.softening);
    byIdAs('relativity', HTMLInputElement).checked = o.relativitySource !== null;
  }

  private renderBodyTab(): void {
    const sys = this.sim.system;
    const i = this.selected === null ? -1 : sys.indexOf(this.selected);
    byId('body-empty').hidden = i >= 0;
    byId('body-editor').hidden = i < 0;
    if (i >= 0) {
      const m = sys.meta[i]!;
      const name = byIdAs('body-name', HTMLInputElement);
      if (document.activeElement !== name) name.value = m.name;
      byId('body-follow').textContent =
        this.frameMode !== 'inertial' && this.frameBody === m.id ? 'Stop following' : 'Follow';
      this.syncBodySliders();
      this.renderBodyFacts();
    }
    const list = byId('body-list');
    const items = sys.meta.slice(0, 120).map((m, k) => {
      const b = el(
        'button',
        { type: 'button', class: 'body-item', 'data-name': m.name, 'aria-current': String(m.id === this.selected) },
        el('i', { class: 'swatch', style: `background:${m.color}` }),
        m.name,
        el('span', { class: 'muted', text: ` · ${fmt.mass(sys.mu[k]!)}` }),
      );
      b.addEventListener('click', () => {
        this.select(m.id);
      });
      return el('li', {}, b);
    });
    if (sys.n > 120) items.push(el('li', { class: 'muted', text: `and ${sys.n - 120} more` }));
    list.replaceChildren(...items);
  }

  private syncBodySliders(): void {
    const sys = this.sim.system;
    const i = this.selected === null ? -1 : sys.indexOf(this.selected);
    if (i < 0) return;
    const mu = sys.mu[i]!;
    const massIn = byIdAs('body-mass', HTMLInputElement);
    if (document.activeElement !== massIn) massIn.value = String(mu > 0 ? Math.log10(mu / GM_SUN) : Number(massIn.min));
    byId('body-mass-out').textContent = fmt.mass(mu);
    const radIn = byIdAs('body-radius', HTMLInputElement);
    if (document.activeElement !== radIn) radIn.value = String(Math.log10(Math.max(1e-6, sys.radius[i]!)));
    byId('body-radius-out').textContent = sys.radius[i]! > 0 ? fmt.distance(sys.radius[i]!) : 'a point';
  }

  private renderBodyFacts(): void {
    const sys = this.sim.system;
    const i = this.selected === null ? -1 : sys.indexOf(this.selected);
    if (i < 0) return;
    const rows: [string, string][] = [];
    const o = this.orbitInfo(this.selected!);
    const sun = sys.meta.findIndex((m) => m.kind === 'star');
    if (o) {
      const primary = sys.meta[o.p]!.name;
      const r = Math.hypot(
        sys.x[3 * i]! - sys.x[3 * o.p]!,
        sys.x[3 * i + 1]! - sys.x[3 * o.p + 1]!,
        sys.x[3 * i + 2]! - sys.x[3 * o.p + 2]!,
      );
      const v = Math.hypot(
        sys.v[3 * i]! - sys.v[3 * o.p]!,
        sys.v[3 * i + 1]! - sys.v[3 * o.p + 1]!,
        sys.v[3 * i + 2]! - sys.v[3 * o.p + 2]!,
      );
      rows.push(['Orbits', primary]);
      rows.push(['Distance', fmt.distance(r)]);
      rows.push(['Speed', `${fmt.speed(v)} (escape: ${fmt.speed(escapeSpeed(o.mu, r))})`]);
      if (o.el.e < 1) {
        rows.push(['Orbit', o.el.e < 0.005 ? 'nearly circular' : `ellipse, e = ${o.el.e.toFixed(3)}`]);
        rows.push(['Semi-major axis', fmt.distance(o.el.a)]);
        rows.push(['Period', fmt.duration(o.el.period)]);
        rows.push(['Closest, farthest', `${fmt.distance(o.el.periapsis)}, ${fmt.distance(o.el.apoapsis)}`]);
        rows.push(['T² / a³', `${((o.el.period / 365.25) ** 2 / o.el.a ** 3 / (GM_SUN / o.mu)).toFixed(4)} × Earth’s`]);
      } else {
        rows.push(['Orbit', `escaping (hyperbola, e = ${o.el.e.toFixed(3)})`]);
        rows.push(['Closest approach', fmt.distance(o.el.periapsis)]);
      }
      if (o.el.i > 1e-6) rows.push(['Tilt', fmt.degrees(o.el.i)]);
    } else {
      rows.push(['Orbits', sun === i || sys.n === 1 ? 'nothing heavier' : 'nothing (it is the heaviest)']);
    }
    if (sun >= 0 && sun !== i && o && o.p !== sun) {
      const vs = Math.hypot(
        sys.v[3 * i]! - sys.v[3 * sun]!,
        sys.v[3 * i + 1]! - sys.v[3 * sun]!,
        sys.v[3 * i + 2]! - sys.v[3 * sun + 2]!,
      );
      rows.push([`Speed relative to ${sys.meta[sun]!.name}`, fmt.speed(vs)]);
    }
    byId('body-facts').replaceChildren(...rows.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })]));
  }

  private updatePanels(now: number, force = false): void {
    const sys = this.sim.system;
    const c = this.sim.conservation();
    byId('energy-value').textContent = fmt.energyError(c.relativeEnergyError);
    // Clock.
    const main = byId('clock-main');
    const sub = byId('clock-sub');
    if (this.scene.epoch !== undefined) {
      main.textContent = fmt.dateFromJ2000(this.scene.epoch + this.sim.t);
      sub.textContent = fmt.duration(this.sim.t) === '0 days' ? '' : `${fmt.duration(this.sim.t)} in`;
    } else {
      main.textContent = fmt.duration(this.sim.t);
      sub.textContent = 'simulated';
    }
    byId('slow-note').hidden = !(this.slow && this.running);
    if (now - this.lastRateAt > 1000) {
      this.stepsPerSecond = (this.stepsThisSecond * 1000) / (now - this.lastRateAt || 1000);
      this.stepsThisSecond = 0;
      this.lastRateAt = now;
    }
    if (!byId('tab-physics').hidden || force) {
      const rows: [string, string][] = [
        ['Energy error ΔE/E', fmt.energyError(c.relativeEnergyError)],
        ['Angular momentum error', fmt.energyError(c.relativeAngularMomentumError)],
        ['Momentum error', fmt.energyError(c.relativeMomentumError)],
        ['Step now', fmt.duration(Math.abs(this.sim.integrator.dt))],
        ['Steps per second', Math.round(this.stepsPerSecond).toLocaleString('en')],
        ['Bodies', String(sys.n)],
      ];
      if (c.energyLost !== 0)
        rows.splice(1, 0, ['Taken by collisions', `${fmt.sci(c.energyLost / Math.abs(c.energy0 || 1), 1)} of E`]);
      byId('physics-facts').replaceChildren(
        ...rows.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })]),
      );
      drawEnergyChart(byIdAs('energy-chart', HTMLCanvasElement), this.energy, this.dpr);
    }
    if (!byId('tab-body').hidden && this.selected !== null) this.renderBodyFacts();
    // Canvas description for screen readers.
    const sel = this.selected === null ? -1 : sys.indexOf(this.selected);
    this.canvas.setAttribute(
      'aria-label',
      `${this.scene.title}: ${sys.n} ${sys.n === 1 ? 'body' : 'bodies'}, ${this.running ? 'running' : 'paused'}.${sel >= 0 ? ` Selected: ${sys.meta[sel]!.name}.` : ''}`,
    );
  }

  // ----- Files -------------------------------------------------------------------

  private async saveSystem(): Promise<void> {
    const o = this.sim.options;
    const text = serialize({
      t: this.sim.t,
      scene: this.scene.id,
      integrator: o.integrator,
      collisions: o.collisions,
      restitution: o.restitution,
      softening: o.softening,
      relativity: o.relativitySource !== null,
      bodies: this.sim.system.snapshots().map(toInit),
    });
    const outcome = await saveFile(`${this.scene.id}-system.json`, new Blob([text], { type: 'application/json' }));
    this.toast(
      outcome === 'saved' ? 'System saved.' : outcome === 'declined' ? 'Not saved.' : 'Couldn’t save the file here.',
    );
  }

  private async loadSystem(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > 2_000_000) {
      this.toast('That file is too big to be a saved system.');
      return;
    }
    try {
      const saved = parse(await file.text());
      const scene = sceneById(saved.scene) ?? sceneById('empty')!;
      this.loadScene(
        scene,
        saved.bodies.map(toInit),
        saved.t,
        {
          integrator: saved.integrator,
          collisions: saved.collisions,
          restitution: saved.restitution,
          softening: saved.softening,
        },
        saved.relativity,
      );
      this.fitView();
      this.toast(`Opened ${file.name}.`);
    } catch (e) {
      this.toast(e instanceof SceneFileError ? `Couldn’t open it: ${e.message}.` : 'Couldn’t open that file.');
    }
  }

  private async savePicture(): Promise<void> {
    this.render();
    const blob = await new Promise<Blob | null>((resolve) => {
      this.canvas.toBlob(resolve, 'image/png');
    });
    if (!blob) {
      this.toast('Couldn’t make a picture here.');
      return;
    }
    const outcome = await saveFile(`${this.scene.id}.png`, blob);
    this.toast(
      outcome === 'saved'
        ? 'Picture saved.'
        : outcome === 'declined'
          ? 'Not saved.'
          : 'Couldn’t save the picture here.',
    );
  }
}

// ----- Helpers -----------------------------------------------------------------------

/** Just the fields that define a body (drops ids and extras). */
function toInit(b: BodyInit): BodyInit {
  return { name: b.name, color: b.color, kind: b.kind, mu: b.mu, radius: b.radius, x: b.x, v: b.v };
}

function describeEvent(e: SimEvent): string {
  if (e.type === 'merge') return `${e.survivorName} and ${e.absorbedName} collided and merged.`;
  return `${e.aName} and ${e.bName} bounced.`;
}

function nearestSpeed(days: number): number {
  let best = 0;
  for (let i = 0; i < SPEEDS.length; i++)
    if (Math.abs(Math.log(SPEEDS[i]! / days)) < Math.abs(Math.log(SPEEDS[best]! / days))) best = i;
  return best;
}

function roundStep(dt: number): number {
  if (!(dt > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(dt));
  return Number(((Math.round((dt / p) * 100) / 100) * p).toPrecision(3));
}

function byId(id: string): HTMLElement {
  const n = document.getElementById(id);
  if (!n) throw new Error(`Missing #${id}`);
  return n;
}

function byIdAs<T extends HTMLElement>(id: string, type: new () => T): T {
  const n = byId(id);
  if (!(n instanceof type)) throw new Error(`#${id} is not a ${type.name}`);
  return n;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  node.append(...children);
  return node;
}
