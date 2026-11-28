// Orbit view geometry: not to scale, but always in the right order.

import { describe, expect, it } from 'vitest';
import { REENTRY_ALTITUDE_M, START_ALTITUDE_M } from '../../src/physics/config';
import { altitudeToRadius, MAX_DRAWN_ALTITUDE_M, orbitLayout, satellitePose } from '../../src/ui/orbit-geometry';

describe('orbit geometry', () => {
  it.each([
    [600, 400],
    [300, 500],
  ])('keeps the altitude order, outside the Earth and inside a %i × %i canvas', (w, h) => {
    const l = orbitLayout(w, h);
    const radii = [0, REENTRY_ALTITUDE_M, START_ALTITUDE_M, MAX_DRAWN_ALTITUDE_M].map((a) => altitudeToRadius(l, a));
    expect(radii[0]).toBe(l.earthR);
    for (let i = 1; i < radii.length; i++) expect(radii[i]).toBeGreaterThan(radii[i - 1]);
    expect(radii.at(-1)).toBeLessThan(Math.min(w, h) / 2);
    expect(altitudeToRadius(l, 10 * MAX_DRAWN_ALTITUDE_M)).toBe(l.maxR);

    for (let angle = 0; angle < 2 * Math.PI; angle += 0.1) {
      const p = satellitePose(l, REENTRY_ALTITUDE_M, angle);
      expect(Math.hypot(p.x - l.cx, p.y - l.cy)).toBeGreaterThan(l.earthR);
    }
  });

  it('flies counter-clockwise from the right, facing forward', () => {
    const l = orbitLayout(400, 400);
    const start = satellitePose(l, START_ALTITUDE_M, 0);
    expect(start.x).toBeGreaterThan(l.cx);
    expect(start.y).toBeCloseTo(l.cy);
    expect(satellitePose(l, START_ALTITUDE_M, Math.PI / 2).y).toBeLessThan(l.cy); // up the screen

    for (const angle of [0, 1, 2, 3, 4, 5, 6]) {
      const here = satellitePose(l, START_ALTITUDE_M, angle);
      const next = satellitePose(l, START_ALTITUDE_M, angle + 1e-4);
      const step = Math.hypot(next.x - here.x, next.y - here.y);
      expect(Math.cos(here.heading)).toBeCloseTo((next.x - here.x) / step, 3);
      expect(Math.sin(here.heading)).toBeCloseTo((next.y - here.y) / step, 3);
    }
  });
});
