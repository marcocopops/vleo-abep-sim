// UART console panel: shows the bytes the firmware writes to a UART as text.

const MAX_LINES = 500;

export class ConsolePanel {
  private readonly decoder = new TextDecoder('utf-8', { fatal: false });
  private lines: string[] = [''];

  constructor(private readonly el: HTMLElement) {}

  write(bytes: Uint8Array): void {
    // stream: true keeps a multi-byte UTF-8 sequence split across chunks intact.
    const text = this.decoder.decode(bytes, { stream: true });
    for (const ch of text) {
      if (ch === '\n') {
        this.lines.push('');
      } else if (ch !== '\r') {
        this.lines[this.lines.length - 1] += ch;
      }
    }
    if (this.lines.length > MAX_LINES) {
      this.lines = this.lines.slice(-MAX_LINES);
    }
    this.render();
  }

  /** A line that does not come from the firmware (emulator notices), shown distinctly. */
  notice(text: string): void {
    if (this.lines[this.lines.length - 1] !== '') this.lines.push('');
    this.lines[this.lines.length - 1] = `— ${text}`;
    this.lines.push('');
    this.render();
  }

  clear(): void {
    this.lines = [''];
    this.render();
  }

  private render(): void {
    const atBottom = this.el.scrollTop + this.el.clientHeight >= this.el.scrollHeight - 4;
    this.el.textContent = this.lines.join('\n');
    if (atBottom) this.el.scrollTop = this.el.scrollHeight;
  }
}
