// Housekeeping panel: the latest SID 1 report (docs/icd-tmtc.md §7.2).

import { MODE_NAMES, type Housekeeping } from '../link/tmtc';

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
    for (const [key, label] of FIELDS) this.values.set(key, add(label));
    this.seqEl = add('Report seq');
    el.append(dl);
  }

  update(hk: Housekeeping, seqCount: number): void {
    this.modeEl.textContent = MODE_NAMES[hk.mode] ?? String(hk.mode);
    this.modeEl.dataset.mode = this.modeEl.textContent;
    for (const [key, el] of this.values) el.textContent = String(hk[key]);
    this.seqEl.textContent = String(seqCount);
  }

  clear(): void {
    this.modeEl.textContent = '–';
    delete this.modeEl.dataset.mode;
    for (const el of this.values.values()) el.textContent = '–';
    this.seqEl.textContent = '–';
  }
}
