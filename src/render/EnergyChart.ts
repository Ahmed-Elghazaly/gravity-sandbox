/**
 * The live energy-error chart: log₁₀ |ΔE/E| against time, so the user can
 * see an integrator's error stay at round-off (IAS15), oscillate (symplectic
 * methods) or creep upwards (Runge–Kutta).
 */

export class EnergyHistory {
  readonly t: Float64Array;
  readonly v: Float64Array;
  count = 0;
  start = 0;
  constructor(readonly capacity = 600) {
    this.t = new Float64Array(capacity);
    this.v = new Float64Array(capacity);
  }
  clear(): void {
    this.count = 0;
    this.start = 0;
  }
  push(t: number, relErr: number): void {
    const slot = (this.start + this.count) % this.capacity;
    if (this.count < this.capacity) this.count++;
    else this.start = (this.start + 1) % this.capacity;
    this.t[slot] = t;
    this.v[slot] = Math.log10(Math.max(Math.abs(relErr), 1e-17));
  }
  at(k: number): [number, number] {
    const s = (this.start + k) % this.capacity;
    return [this.t[s]!, this.v[s]!];
  }
}

export function drawEnergyChart(canvas: HTMLCanvasElement, h: EnergyHistory, dpr: number): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width / dpr;
  const ht = canvas.height / dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, ht);
  let top = -12;
  for (let k = 0; k < h.count; k++) top = Math.max(top, Math.ceil(h.at(k)[1] + 0.5));
  top = Math.min(0, top);
  const bottom = -17;
  const pad = { l: 34, r: 6, t: 6, b: 14 };
  const y = (v: number) => pad.t + ((top - v) / (top - bottom)) * (ht - pad.t - pad.b);
  ctx.font = '10px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(200,212,240,0.7)';
  ctx.strokeStyle = 'rgba(200,212,240,0.14)';
  ctx.lineWidth = 1;
  const stepDec = top - bottom > 10 ? 4 : 2;
  for (let d = bottom + 1; d <= top; d++) {
    if ((d - bottom - 1) % stepDec !== 0 && d !== top) continue;
    const yy = y(d);
    ctx.beginPath();
    ctx.moveTo(pad.l, yy);
    ctx.lineTo(w - pad.r, yy);
    ctx.stroke();
    ctx.fillText(`1e${d}`, 2, yy + 3);
  }
  ctx.fillText('round-off', pad.l + 2, y(-16) + 11);
  if (h.count < 2) return;
  const t0 = h.at(0)[0];
  const t1 = h.at(h.count - 1)[0];
  const span = t1 - t0 || 1;
  ctx.strokeStyle = '#7fe0b0';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  for (let k = 0; k < h.count; k++) {
    const [t, v] = h.at(k);
    const xx = pad.l + ((t - t0) / span) * (w - pad.l - pad.r);
    const yy = y(v);
    if (k === 0) ctx.moveTo(xx, yy);
    else ctx.lineTo(xx, yy);
  }
  ctx.stroke();
}
