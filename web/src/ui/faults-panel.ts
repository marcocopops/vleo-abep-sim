// Environment and faults panel. It changes the simulated world and hardware, never the
// firmware: the firmware only sees the effects on its buses.

import { NO_FAULTS, type BoardFaults } from '../emu/board';

export interface Conditions {
  storm: boolean;
  /** Blocked part of the intake, from 0 to 1. */
  clog: number;
  faults: BoardFaults;
}

export const CALM: Readonly<Conditions> = { storm: false, clog: 0, faults: NO_FAULTS };

// Records, so that a fault without a label does not compile.
const DENS01_LABELS: Record<BoardFaults['dens01'], string> = {
  none: 'None',
  nack: 'No answer (NACK)',
  stuck: 'Stuck value',
  noisy: 'Noisy (±20 %)',
  outOfRange: 'Out of range',
  faultFlag: 'Fault flag',
};
const PPU01_LABELS: Record<BoardFaults['ppu01'], string> = {
  none: 'None',
  disconnected: 'Disconnected',
  corruptReply: 'Corrupted replies',
  overcurrent: 'Overcurrent',
  overtemperature: 'Overtemperature',
  undervoltage: 'Input undervoltage',
};

/** Lower-case first letter only, so that "NACK" stays as it is. */
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

const stormText = (c: Conditions) => `solar storm ${c.storm ? 'on' : 'off'}`;
const clogText = (c: Conditions) => `intake ${Math.round(c.clog * 100)} % clogged`;
const dens01Text = (c: Conditions) => `DENS-01 fault: ${lower(DENS01_LABELS[c.faults.dens01])}`;
const ppu01Text = (c: Conditions) => `PPU-01 fault: ${lower(PPU01_LABELS[c.faults.ppu01])}`;

/** One line for each difference between two sets of conditions. */
export function describeChanges(from: Conditions, to: Conditions): string[] {
  const lines: string[] = [];
  if (from.storm !== to.storm) lines.push(stormText(to));
  if (from.clog !== to.clog) lines.push(clogText(to));
  if (from.faults.dens01 !== to.faults.dens01) lines.push(dens01Text(to));
  if (from.faults.ppu01 !== to.faults.ppu01) lines.push(ppu01Text(to));
  return lines;
}

export class FaultsPanel {
  private readonly storm = document.createElement('input');
  private readonly clog = document.createElement('input');
  private readonly clogValue = document.createElement('output');
  private readonly dens01: HTMLSelectElement;
  private readonly ppu01: HTMLSelectElement;
  /** The conditions described by the latest notice. */
  private noticed: Conditions = CALM;

  /**
   * `onApply` gets every change, including while the slider moves. `onNotice` gets one line
   * per change, once the slider is released.
   */
  constructor(
    el: HTMLElement,
    private readonly onApply: (c: Conditions) => void,
    private readonly onNotice: (line: string) => void,
  ) {
    this.storm.type = 'checkbox';
    this.storm.id = 'storm';
    this.clog.type = 'range';
    this.clog.id = 'clog';
    this.clog.min = '0';
    this.clog.max = '100';
    this.clog.step = '5';
    this.clogValue.htmlFor.add('clog');
    this.dens01 = makeSelect('fault-dens01', DENS01_LABELS);
    this.ppu01 = makeSelect('fault-ppu01', PPU01_LABELS);
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.id = 'clear-faults';
    clear.textContent = 'Clear all';

    const grid = document.createElement('div');
    grid.className = 'fault-grid';
    grid.append(
      field('Solar storm (density ×2)', this.storm),
      field('Clogged intake', this.clog, this.clogValue),
      field('Density sensor (DENS-01)', this.dens01),
      field('Thruster unit (PPU-01)', this.ppu01),
    );
    el.append(grid, clear);

    for (const input of [this.storm, this.clog, this.dens01, this.ppu01]) {
      input.autocomplete = 'off'; // or a reloaded page could show conditions that are not active
      input.addEventListener('input', () => this.apply());
      input.addEventListener('change', () => this.notice());
    }
    clear.onclick = () => {
      this.show(CALM);
      this.apply();
      this.notice();
    };
    this.show(CALM);
  }

  get conditions(): Conditions {
    return {
      storm: this.storm.checked,
      clog: Number(this.clog.value) / 100,
      faults: {
        dens01: this.dens01.value as BoardFaults['dens01'],
        ppu01: this.ppu01.value as BoardFaults['ppu01'],
      },
    };
  }

  private show(c: Conditions): void {
    this.storm.checked = c.storm;
    this.clog.value = String(Math.round(c.clog * 100));
    this.dens01.value = c.faults.dens01;
    this.ppu01.value = c.faults.ppu01;
    this.clogValue.value = `${this.clog.value} %`;
  }

  private apply(): void {
    this.clogValue.value = `${this.clog.value} %`;
    this.onApply(this.conditions);
  }

  private notice(): void {
    const now = this.conditions;
    for (const line of describeChanges(this.noticed, now)) this.onNotice(line);
    this.noticed = now;
  }
}

function makeSelect(id: string, labels: Record<string, string>): HTMLSelectElement {
  const select = document.createElement('select');
  select.id = id;
  for (const [value, label] of Object.entries(labels)) select.add(new Option(label, value));
  return select;
}

function field(text: string, control: HTMLElement, value?: HTMLElement): HTMLElement {
  const row = document.createElement('div');
  row.className = 'fault-field';
  const label = document.createElement('label');
  label.htmlFor = control.id;
  label.textContent = text;
  row.append(label, control);
  if (value) row.append(value);
  return row;
}
