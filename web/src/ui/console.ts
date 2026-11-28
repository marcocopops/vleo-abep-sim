// Link console: one line per decoded TM, sent TC, or emulator notice. With "raw" on,
// each line also shows the frame bytes as they travel on the wire (COBS + 0x00).

const MAX_LINES = 500;

export type LineKind = 'tm' | 'tc' | 'event' | 'error' | 'notice';

const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(' ');

export class ConsolePanel {
  private raw = false;

  constructor(private readonly el: HTMLElement) {}

  setRaw(raw: boolean): void {
    this.raw = raw;
    this.el.classList.toggle('show-raw', raw);
  }

  get showRaw(): boolean {
    return this.raw;
  }

  line(kind: LineKind, text: string, frame?: Uint8Array): void {
    const atBottom = this.el.scrollTop + this.el.clientHeight >= this.el.scrollHeight - 4;
    const div = document.createElement('div');
    div.className = `line ${kind}`;
    div.textContent = text;
    if (frame) {
      const raw = document.createElement('div');
      raw.className = 'raw';
      raw.textContent = hex(frame);
      div.append(raw);
    }
    this.el.append(div);
    while (this.el.childElementCount > MAX_LINES) this.el.firstElementChild?.remove();
    if (atBottom) this.el.scrollTop = this.el.scrollHeight;
  }

  /** A line that does not come from the link (emulator notices), shown distinctly. */
  notice(text: string): void {
    this.line('notice', `— ${text}`);
  }

  clear(): void {
    this.el.replaceChildren();
  }
}
