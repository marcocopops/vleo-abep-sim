// Housekeeping panel: the latest SID 1 report (docs/icd-tmtc.md §7.2).

import { DENS_STATUS, densStatusName, MODE_NAMES, type Housekeeping } from '../link/tmtc';

/** The firmware reports pg/m³ (1 pg/m³ = 1e-15 kg/m³), and 0 before the first valid value. */
const formatDensity = (pgM3: number | null): string => (pgM3 ? (pgM3 * 1e-15).toExponential(3) : '–');

const FIELDS: [keyof Housekeeping, string][] = [
  ['uptimeS', 'Uptime (s)'],
  ['tcAccepted', 'TC accepted'],
  ['tcRejected', 'TC rejected'],
  ['tcDiscarded', 'Frames discarded'],
  ['linkCrcErrors', 'of which CRC errors'],
  ['eventsSent', 'Events sent'],
  ['eventsDropped', 'Events dropped'],
];

export class HkPanel {
  private readonly modeEl: HTMLElement;
  private readonly values = new Map<keyof Housekeeping, HTMLElement>();
  private readonly densityEl: HTMLElement;
  private readonly densStatusEl: HTMLElement;
  private readonly densFailuresEl: HTMLElement;
  private readonly seqEl: HTMLElement;

  constructor(el: HTMLElement) {
    const dl = document.createElement('dl');
    const add = (label: string): HTMLElement => {
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = '–';
      dl.append(dt, dd);
      return dd;
    };
    this.modeEl = add('Mode');
    this.modeEl.id = 'hk-mode';
    this.densityEl = add('Density (kg/m³)');
    this.densStatusEl = add('Density sensor');
    this.densStatusEl.id = 'hk-dens-status';
    this.densFailuresEl = add('Failed sensor reads');
    for (const [key, label] of FIELDS) this.values.set(key, add(label));
    this.seqEl = add('Report seq');
    el.append(dl);
  }

  update(hk: Housekeeping, seqCount: number): void {
    this.modeEl.textContent = MODE_NAMES[hk.mode] ?? String(hk.mode);
    this.modeEl.dataset.mode = this.modeEl.textContent;
    this.densityEl.textContent = formatDensity(hk.density);
    this.densStatusEl.textContent = hk.densStatus === null ? '–' : densStatusName(hk.densStatus);
    this.densStatusEl.dataset.ok = String(hk.densStatus === DENS_STATUS.OK);
    this.densFailuresEl.textContent = hk.densReadFailures === null ? '–' : String(hk.densReadFailures);
    for (const [key, el] of this.values) el.textContent = String(hk[key]);
    this.seqEl.textContent = String(seqCount);
  }

  clear(): void {
    this.modeEl.textContent = '–';
    delete this.modeEl.dataset.mode;
    delete this.densStatusEl.dataset.ok;
    for (const el of [this.densityEl, this.densStatusEl, this.densFailuresEl]) el.textContent = '–';
    for (const el of this.values.values()) el.textContent = '–';
    this.seqEl.textContent = '–';
  }
}
