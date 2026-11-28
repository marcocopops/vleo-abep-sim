import './style.css';
import type { MainToWorker, WorkerToMain } from './emu/protocol';
import { ConsolePanel } from './ui/console';

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el;
}

const consolePanel = new ConsolePanel($('uart0'));
const statsEl = $('stats');
const runBtn = $('run') as HTMLButtonElement;
const resetBtn = $('reset') as HTMLButtonElement;
const benchBtn = $('bench') as HTMLButtonElement;

const worker = new Worker(new URL('./emu/worker.ts', import.meta.url), { type: 'module' });
const send = (msg: MainToWorker, transfer: Transferable[] = []) => worker.postMessage(msg, transfer);

let running = false;

worker.onmessage = (ev: MessageEvent<WorkerToMain>) => {
  const msg = ev.data;
  switch (msg.type) {
    case 'ready':
      consolePanel.notice(`firmware loaded (${msg.firmwareBytes} bytes)`);
      break;
    case 'state':
      running = msg.running;
      runBtn.textContent = running ? 'Pause' : 'Run';
      break;
    case 'uart':
      if (msg.port === 0) consolePanel.write(msg.bytes);
      break;
    case 'stats': {
      const s = msg.stats;
      statsEl.textContent =
        `emulated ${s.emuTimeS.toFixed(1)} s · ${s.realtimeRatio.toFixed(2)}× real time · ` +
        `firmware CPU ${s.cpuMHz.toFixed(2)} MHz · worker load ${(s.load * 100).toFixed(0)} %`;
      break;
    }
    case 'bench':
      benchBtn.disabled = false;
      consolePanel.notice(
        `benchmark: ${msg.mhz.toFixed(1)} MHz emulated (${msg.instructions} instructions in ` +
          `${msg.wallMs.toFixed(0)} ms; real RP2040 = 125 MHz)`,
      );
      break;
    case 'log':
      if (msg.level !== 'info') console[msg.level](`[rp2040js ${msg.source}] ${msg.message}`);
      break;
    case 'fatal':
      consolePanel.notice(`emulator stopped: ${msg.message}`);
      break;
  }
};

runBtn.onclick = () => send({ type: running ? 'pause' : 'run' });
benchBtn.onclick = () => {
  benchBtn.disabled = true;
  consolePanel.notice('benchmark running (2 s)…');
  send({ type: 'bench' });
};
resetBtn.onclick = () => {
  consolePanel.clear();
  send({ type: 'reset' });
};

async function loadFirmware(): Promise<void> {
  const url = new URL('fw/firmware.bin', document.baseURI);
  const res = await fetch(url);
  if (!res.ok) {
    consolePanel.notice(`cannot load ${url.pathname} (HTTP ${res.status}): run "make fw"`);
    return;
  }
  const firmware = new Uint8Array(await res.arrayBuffer());
  send({ type: 'load', firmware }, [firmware.buffer]);
}

void loadFirmware();
