// Where things go in the orbit view (no DOM). Altitude is NOT to scale: at the Earth's scale,
// the range between re-entry and the start orbit would only be a few pixels wide.
// Canvas coordinates: x to the right, y down. Orbit angle 0 is on the right, and the
// satellite flies counter-clockwise.

/** Altitude drawn at the outer edge. Anything higher is drawn there too. */
export const MAX_DRAWN_ALTITUDE_M = 260_000;

/** Fractions of half the smaller side of the canvas. */
const EARTH_FRACTION = 0.5;
const MAX_FRACTION = 0.88;

export interface OrbitLayout {
  cx: number;
  cy: number;
  earthR: number;
  maxR: number;
}

export function orbitLayout(width: number, height: number): OrbitLayout {
  const half = Math.min(width, height) / 2;
  return { cx: width / 2, cy: height / 2, earthR: half * EARTH_FRACTION, maxR: half * MAX_FRACTION };
}

/** Distance from the centre, in pixels, for an altitude. */
export function altitudeToRadius(l: OrbitLayout, altitudeM: number): number {
  const fraction = Math.min(1, Math.max(0, altitudeM / MAX_DRAWN_ALTITUDE_M));
  return l.earthR + fraction * (l.maxR - l.earthR);
}

export interface Pose {
  x: number;
  y: number;
  /** Direction of flight, as a canvas rotation (clockwise from +x). */
  heading: number;
}

export function satellitePose(l: OrbitLayout, altitudeM: number, angleRad: number): Pose {
  const r = altitudeToRadius(l, altitudeM);
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  return { x: l.cx + r * cos, y: l.cy - r * sin, heading: Math.atan2(-cos, -sin) };
}
