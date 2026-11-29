// Physics panel: the true state of the toy model (docs/physics.md). The firmware does not
// see these values. It only gets what its sensors measure.

import type { OrbitModel } from '../physics/model';

export class PhysicsPanel {
  private readonly altitude: HTMLElement;
  private readonly speed: HTMLElement;
  private readonly density: HTMLElement;
  private readonly drag: HTMLElement;
  private readonly thrust: HTMLElement;
  private readonly airThrust: HTMLElement;
  private readonly storm: HTMLElement;
  private readonly orbits: HTMLElement;
  private readonly status: HTMLElement;

  constructor(el: HTMLElement) {
    const dl = document.createElement('dl');
    const add = (label: string): HTMLElement => {
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dl.append(dt, dd);
      return dd;
    };
    this.status = add('Status');
    this.status.id = 'physics-status';
    this.altitude = add('Altitude (km)');
    this.speed = add('Speed (km/s)');
    this.density = add('True density (kg/m³)');
    this.drag = add('Drag (mN)');
    this.thrust = add('Thrust (mN)');
    this.airThrust = add('Thrust the air allows (mN)');
    this.storm = add('Storm level (%)');
    this.orbits = add('Orbits');
    el.append(dl);
  }

  update(m: OrbitModel): void {
    this.status.textContent = m.reentered ? 'Re-entry: model stopped' : 'In orbit';
    this.status.dataset.reentered = String(m.reentered);
    this.altitude.textContent = (m.altitudeM / 1e3).toFixed(3);
    this.speed.textContent = (m.speedMS / 1e3).toFixed(3);
    this.density.textContent = m.densityKgM3.toExponential(3);
    this.drag.textContent = (m.dragN * 1e3).toFixed(2);
    this.thrust.textContent = (m.thrustN * 1e3).toFixed(2);
    this.airThrust.textContent = (m.airThrustN * 1e3).toFixed(2);
    this.storm.textContent = (m.stormLevel * 100).toFixed(0);
    this.orbits.textContent = (m.angleRad / (2 * Math.PI)).toFixed(2);
  }
}
