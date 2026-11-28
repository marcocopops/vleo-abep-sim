// Orbit animation (Canvas 2D). It only shows the model's state. Altitude is not to scale
// (orbit-geometry.ts). The Sun is drawn where the air is densest (docs/physics.md §3).

import { DIURNAL_PEAK_RAD, REENTRY_ALTITUDE_M, START_ALTITUDE_M } from '../physics/config';
import type { OrbitModel } from '../physics/model';
import { altitudeToRadius, orbitLayout, satellitePose, type OrbitLayout } from './orbit-geometry';

const COLORS = {
  day: '#2b6cb0',
  night: '#14263d',
  sun: '#f2c14e',
  start: '#8b949e',
  limit: '#dc3c3d',
  orbit: '#338ced',
  body: '#e6edf3',
  panel: '#9887ef',
  intake: '#00a888',
  // Only used for the plume. Checked against the other colours and the background, also for
  // colour-blind vision.
  plume: '#ff9bf5',
};

/** Plume length in pixels per newton: 36 px at PPU-01's 6 mN. */
const PLUME_PX_PER_N = 6000;

export class OrbitView {
  private readonly ctx: CanvasRenderingContext2D;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2D canvas context');
    this.ctx = ctx;
  }

  draw(m: OrbitModel): void {
    const { ctx, canvas } = this;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width === 0 || height === 0) return;
    // Sharp on high-DPI screens: the canvas has one pixel per screen pixel, and everything
    // is drawn in CSS pixels. The size only changes when needed, because that clears it.
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(width * dpr);
    const h = Math.round(height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const l = orbitLayout(width, height);
    this.drawEarth(l);
    this.drawSun(l);
    this.ring(l, START_ALTITUDE_M, COLORS.start, 1, [4, 5]);
    this.ring(l, REENTRY_ALTITUDE_M, COLORS.limit, 1, [2, 4]);
    this.ring(l, m.altitudeM, COLORS.orbit, 1.5, []);
    this.drawSatellite(l, m);
  }

  private drawEarth(l: OrbitLayout): void {
    const { ctx } = this;
    ctx.fillStyle = COLORS.night;
    ctx.beginPath();
    ctx.arc(l.cx, l.cy, l.earthR, 0, 2 * Math.PI);
    ctx.fill();
    // The half that faces the Sun. Canvas angles are clockwise, orbit angles are not.
    ctx.fillStyle = COLORS.day;
    ctx.beginPath();
    ctx.arc(l.cx, l.cy, l.earthR, -DIURNAL_PEAK_RAD - Math.PI / 2, -DIURNAL_PEAK_RAD + Math.PI / 2);
    ctx.fill();
  }

  private drawSun(l: OrbitLayout): void {
    const { ctx } = this;
    const r = l.maxR * 1.07;
    ctx.fillStyle = COLORS.sun;
    ctx.beginPath();
    ctx.arc(l.cx + r * Math.cos(DIURNAL_PEAK_RAD), l.cy - r * Math.sin(DIURNAL_PEAK_RAD), 6, 0, 2 * Math.PI);
    ctx.fill();
  }

  private ring(l: OrbitLayout, altitudeM: number, color: string, width: number, dash: number[]): void {
    const { ctx } = this;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.arc(l.cx, l.cy, altitudeToRadius(l, altitudeM), 0, 2 * Math.PI);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /** Drawn pointing along +x (forward), then rotated to the direction of flight. */
  private drawSatellite(l: OrbitLayout, m: OrbitModel): void {
    const { ctx } = this;
    const pose = satellitePose(l, m.altitudeM, m.angleRad);
    ctx.save();
    ctx.translate(pose.x, pose.y);
    ctx.rotate(pose.heading);
    // Plume behind the body: its length is proportional to the actual thrust
    const plume = m.thrustN * PLUME_PX_PER_N;
    if (plume > 0) {
      ctx.fillStyle = COLORS.plume;
      ctx.beginPath();
      ctx.moveTo(-10, -4);
      ctx.lineTo(-10 - plume, 0);
      ctx.lineTo(-10, 4);
      ctx.closePath();
      ctx.fill();
    }
    // Solar panels, edge-on to the airflow
    ctx.fillStyle = COLORS.panel;
    ctx.fillRect(-8, -8, 13, 3);
    ctx.fillRect(-8, 5, 13, 3);
    // Body
    ctx.fillStyle = COLORS.body;
    ctx.fillRect(-10, -4, 18, 8);
    // Intake: a funnel open towards the front
    ctx.fillStyle = COLORS.intake;
    ctx.beginPath();
    ctx.moveTo(8, -3);
    ctx.lineTo(15, -7);
    ctx.lineTo(15, 7);
    ctx.lineTo(8, 3);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}
