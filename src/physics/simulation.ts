/**
 * A running simulation: bodies, an integrator, collisions, time, and the
 * bookkeeping that keeps the conservation checks honest.
 *
 * The energy shown to the user is the relative error
 *
 *   ΔE/E = (E(t) + E_lost − E(0)) / |E(0)|
 *
 * where E_lost is the energy taken out by inelastic merges (it went into
 * heat). Without it every crash would look like an integration error.
 * Angular momentum is booked the same way (it went into spin). Adding or
 * editing a body starts a new baseline.
 */

import { bounce, findContacts, merged, type CollisionMode } from './collisions';
import {
  angularMomentum,
  kineticEnergy,
  momentum,
  potentialEnergy,
  relativisticEnergy,
  type ForceModel,
} from './forces';
import { makeIntegrator, type Integrator, type IntegratorName } from './integrators';
import type { BodyInit } from './system';
import { NBodySystem } from './system';

export type SimEvent =
  | { type: 'merge'; t: number; survivor: number; absorbed: number; survivorName: string; absorbedName: string }
  | { type: 'bounce'; t: number; a: number; b: number; aName: string; bName: string };

export interface SimOptions {
  integrator: IntegratorName;
  /** First step for IAS15, or the fixed step for the others (days). */
  dt: number;
  collisions: CollisionMode;
  restitution: number;
  /** Plummer softening length (au). */
  softening: number;
  /** Id of the body that sources the relativistic correction, or null for none. */
  relativitySource: number | null;
  /** Speed of light squared (au²/day²). */
  c2: number;
}

export interface Conservation {
  energy: number;
  energy0: number;
  energyLost: number;
  /** (E + E_lost − E₀)/|E₀|, or NaN when E₀ = 0. */
  relativeEnergyError: number;
  /** |L + L_lost − L₀| / |L₀| (or absolute if L₀ = 0). */
  relativeAngularMomentumError: number;
  /** |P − P₀| / Σ μ|v| (momentum error relative to the momentum scale). */
  relativeMomentumError: number;
}

export class Simulation {
  readonly system: NBodySystem;
  integrator: Integrator;
  t = 0;
  /** Kahan compensation for t. */
  private tc = 0;
  options: SimOptions;
  readonly events: SimEvent[] = [];
  steps = 0;
  /** Energy and angular momentum taken out by merges since the last baseline. */
  energyLost = 0;
  angularMomentumLost: [number, number, number] = [0, 0, 0];
  private e0 = 0;
  private l0: [number, number, number] = [0, 0, 0];
  private p0: [number, number, number] = [0, 0, 0];
  private versionSeen = -1;
  private xStart = new Float64Array(0);
  private model: ForceModel = { softening2: 0, grSource: -1, c2: 1 };

  constructor(system: NBodySystem, options: SimOptions) {
    this.system = system;
    this.options = { ...options };
    this.integrator = makeIntegrator(options.integrator, options.dt);
    this.rebaseline();
  }

  /** Switches integrator (keeping time and bodies). */
  setIntegrator(name: IntegratorName, dt: number): void {
    this.options.integrator = name;
    this.options.dt = dt;
    this.integrator = makeIntegrator(name, dt);
    this.rebaseline();
  }

  setOptions(patch: Partial<SimOptions>): void {
    const before = this.options;
    this.options = { ...before, ...patch };
    if (patch.integrator !== undefined && patch.integrator !== before.integrator) {
      this.integrator = makeIntegrator(this.options.integrator, this.options.dt);
    } else if (patch.dt !== undefined && this.integrator.name !== 'ias15') {
      this.integrator.dt = patch.dt;
    }
    // Softening and relativity change the energy function itself.
    if (patch.softening !== undefined || patch.relativitySource !== undefined || patch.c2 !== undefined) {
      this.integrator.reset();
      this.rebaseline();
    }
  }

  forceModel(): ForceModel {
    const s = this.options.relativitySource;
    this.model.softening2 = this.options.softening * this.options.softening;
    this.model.grSource = s === null ? -1 : this.system.indexOf(s);
    this.model.c2 = this.options.c2;
    return this.model;
  }

  /** Total energy (times G) with the current force model. */
  energy(): number {
    const s = this.system;
    const model = this.forceModel();
    return (
      kineticEnergy(s.n, s.v, s.mu) +
      potentialEnergy(s.n, s.x, s.mu, model) +
      relativisticEnergy(s.n, s.x, s.v, s.mu, model)
    );
  }

  /**
   * Starts new conservation baselines, e.g. after the user edits bodies.
   * With newStep, IAS15 also starts again from a step suited to the bodies.
   */
  rebaseline(newStep = false): void {
    const s = this.system;
    this.e0 = this.energy();
    this.l0 = angularMomentum(s.n, s.x, s.v, s.mu);
    this.p0 = momentum(s.n, s.v, s.mu);
    this.energyLost = 0;
    this.angularMomentumLost = [0, 0, 0];
    this.integrator.reset();
    if (newStep && this.integrator.name === 'ias15') this.integrator.dt = this.suggestedFirstStep();
    this.versionSeen = s.version;
  }

  /**
   * A first step for IAS15 after bodies change: a fiftieth of the shortest
   * two-body timescale √(r³/μ) (it then finds its own). With nothing to
   * orbit, the previous step is kept, capped at a year.
   */
  suggestedFirstStep(): number {
    const s = this.system;
    let best = Infinity;
    for (let i = 0; i < s.n; i++) {
      for (let j = i + 1; j < s.n; j++) {
        const mu = s.mu[i]! + s.mu[j]!;
        if (mu === 0) continue;
        const r = Math.hypot(
          s.x[3 * j]! - s.x[3 * i]!,
          s.x[3 * j + 1]! - s.x[3 * i + 1]!,
          s.x[3 * j + 2]! - s.x[3 * i + 2]!,
        );
        best = Math.min(best, Math.sqrt((r * r * r) / mu));
      }
    }
    const sign = this.integrator.dt < 0 ? -1 : 1;
    if (!Number.isFinite(best) || best === 0) return sign * Math.min(Math.abs(this.integrator.dt) || 1, 365.25);
    return (sign * best) / 50;
  }

  conservation(): Conservation {
    const s = this.system;
    const energy = this.energy();
    const e0 = this.e0;
    const rel = e0 === 0 ? NaN : (energy + this.energyLost - e0) / Math.abs(e0);
    const l = angularMomentum(s.n, s.x, s.v, s.mu);
    const l0n = Math.hypot(...this.l0);
    const dl = Math.hypot(
      l[0] + this.angularMomentumLost[0] - this.l0[0],
      l[1] + this.angularMomentumLost[1] - this.l0[1],
      l[2] + this.angularMomentumLost[2] - this.l0[2],
    );
    const p = momentum(s.n, s.v, s.mu);
    let pScale = 0;
    for (let i = 0; i < s.n; i++) pScale += s.mu[i]! * Math.hypot(s.v[3 * i]!, s.v[3 * i + 1]!, s.v[3 * i + 2]!);
    const dp = Math.hypot(p[0] - this.p0[0], p[1] - this.p0[1], p[2] - this.p0[2]);
    return {
      energy,
      energy0: e0,
      energyLost: this.energyLost,
      relativeEnergyError: rel,
      relativeAngularMomentumError: l0n > 0 ? dl / l0n : dl,
      relativeMomentumError: pScale > 0 ? dp / pScale : dp,
    };
  }

  /** Takes one integrator step, then handles collisions. Returns the step length. */
  step(): number {
    const s = this.system;
    if (s.version !== this.versionSeen) {
      this.integrator.reset();
      this.versionSeen = s.version;
    }
    if (s.n === 0) {
      const dt = this.integrator.dt;
      this.advanceTime(dt);
      return dt;
    }
    if (this.xStart.length !== s.x.length) this.xStart = new Float64Array(s.x.length);
    this.xStart.set(s.x);
    const dt = this.integrator.step(s.n, s.x, s.v, s.mu, this.forceModel());
    this.advanceTime(dt);
    this.steps++;
    if (this.options.collisions !== 'none') this.resolveCollisions();
    return dt;
  }

  private advanceTime(dt: number): void {
    const y = dt - this.tc;
    const t = this.t + y;
    this.tc = t - this.t - y;
    this.t = t;
  }

  /**
   * Integrates until t reaches tEnd. With exact, the last step is shortened
   * to land on tEnd (IAS15 then continues with its own step size).
   */
  integrate(tEnd: number, exact = true, maxSteps = Infinity): void {
    const dir = Math.sign(tEnd - this.t);
    if (dir === 0) return;
    let count = 0;
    while ((tEnd - this.t) * dir > 0 && count < maxSteps) {
      const remaining = tEnd - this.t;
      const planned = this.integrator.dt;
      if (exact && Math.abs(planned) > Math.abs(remaining)) {
        this.integrator.dt = remaining;
        this.step();
        // Restore IAS15's own choice unless it asked for something shorter.
        if (this.integrator.name === 'ias15') {
          if (Math.abs(this.integrator.dt) > Math.abs(planned)) this.integrator.dt = planned;
        } else {
          this.integrator.dt = planned;
        }
        break;
      }
      if (planned * dir < 0) this.integrator.dt = -planned;
      this.step();
      count++;
    }
  }

  private resolveCollisions(): void {
    const s = this.system;
    const mode = this.options.collisions;
    const contacts = findContacts(s.n, this.xStart, s.x, s.radius);
    if (contacts.length === 0) return;
    if (mode === 'bounce') {
      for (const c of contacts) {
        // The impulse changes only velocities, so any energy it removes
        // (restitution < 1) is kinetic energy of this pair.
        const before = pairKinetic(c.i, c.j, s.v, s.mu);
        if (bounce(c.i, c.j, s.x, s.v, s.mu, this.options.restitution)) {
          this.energyLost += before - pairKinetic(c.i, c.j, s.v, s.mu);
          this.events.push({
            type: 'bounce',
            t: this.t,
            a: s.meta[c.i]!.id,
            b: s.meta[c.j]!.id,
            aName: s.meta[c.i]!.name,
            bName: s.meta[c.j]!.name,
          });
        }
      }
      return;
    }
    // Merge, earliest contact first; indices shift as bodies go, so work by id.
    const pairs = contacts.map((c) => [s.meta[c.i]!.id, s.meta[c.j]!.id] as const);
    for (const [ida, idb] of pairs) {
      const i = s.indexOf(ida);
      const j = s.indexOf(idb);
      if (i < 0 || j < 0) continue; // already absorbed into something else
      const before = this.energy();
      const lBefore = angularMomentum(s.n, s.x, s.v, s.mu);
      const m = merged(i, j, s.x, s.v, s.mu, s.radius);
      const keepMeta = s.meta[m.keep]!;
      const absorbMeta = s.meta[m.absorb]!;
      s.x.set(m.x, 3 * m.keep);
      s.v.set(m.v, 3 * m.keep);
      s.mu[m.keep] = m.mu;
      s.radius[m.keep] = m.radius;
      if (keepMeta.kind === 'probe' && m.mu > 0) keepMeta.kind = absorbMeta.kind;
      s.removeAt(m.absorb);
      const after = this.energy();
      const lAfter = angularMomentum(s.n, s.x, s.v, s.mu);
      this.energyLost += before - after;
      for (let k = 0; k < 3; k++) this.angularMomentumLost[k]! += lBefore[k]! - lAfter[k]!;
      this.events.push({
        type: 'merge',
        t: this.t,
        survivor: keepMeta.id,
        absorbed: absorbMeta.id,
        survivorName: keepMeta.name,
        absorbedName: absorbMeta.name,
      });
    }
    this.versionSeen = -1; // bodies changed: the integrator must reset
  }

  /** Adds a body and starts new conservation baselines. Returns its id. */
  addBody(b: BodyInit): number {
    const id = this.system.add(b);
    this.rebaseline(true);
    return id;
  }

  removeBody(id: number): void {
    const i = this.system.indexOf(id);
    if (i >= 0) {
      this.system.removeAt(i);
      this.rebaseline(true);
    }
  }

  /** An independent copy (for previews). */
  clone(): Simulation {
    const sim = new Simulation(this.system.clone(), this.options);
    sim.t = this.t;
    sim.integrator.dt = this.integrator.dt;
    return sim;
  }
}

function pairKinetic(i: number, j: number, v: Float64Array, mu: Float64Array): number {
  let e = 0;
  for (const k of [i, j]) {
    const vx = v[3 * k]!;
    const vy = v[3 * k + 1]!;
    const vz = v[3 * k + 2]!;
    e += 0.5 * mu[k]! * (vx * vx + vy * vy + vz * vz);
  }
  return e;
}
