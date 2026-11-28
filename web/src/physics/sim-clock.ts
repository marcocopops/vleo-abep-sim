// Turns the emulated time reported by the worker into fixed physics steps (docs/physics.md §1).

import { STEP_S, TIME_WARP } from './config';

export class SimClock {
  private boot: number | null = null;
  /** Steps already done since this boot. */
  private done = 0;

  /**
   * Number of steps due at `emuNs` of emulated time since boot number `boot`. It is worked
   * out from the total time, not by adding up differences, so the way the reports are
   * grouped does not matter. A new boot number means that emulated time restarted from 0.
   */
  stepsDue(boot: number, emuNs: number): number {
    if (boot !== this.boot) {
      this.boot = boot;
      this.done = 0;
    }
    const total = Math.floor((emuNs * TIME_WARP) / (STEP_S * 1e9));
    const due = Math.max(0, total - this.done);
    this.done += due;
    return due;
  }
}
