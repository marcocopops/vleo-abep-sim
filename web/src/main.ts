import './style.css';
import { DEFAULT_ENV } from './emu/board';
import type { MainToWorker, WorkerToMain } from './emu/protocol';
import { GroundLink } from './link/ground';
import { cobsEncode } from './link/cobs';
import { APID_OBSW, encodePacket } from './link/packet';
import { describeTm, MODE, PARAM, tcGetParams, tcPing, tcSetMode, type TcBody } from './link/tmtc';
import { ConsolePanel } from './ui/console';
import { HkPanel } from './ui/hk-panel';

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el;
}

const consolePanel = new ConsolePanel($('link-console'));
const hkPanel = new HkPanel($('hk'));
const statsEl = $('stats');
const runBtn = $('run') as HTMLButtonElement;
const resetBtn = $('reset') as HTMLButtonElement;
const benchBtn = $('bench') as HTMLButtonElement;
const rawBox = $('raw') as HTMLInputElement;

const worker = new Worker(new URL('./emu/worker.ts', import.meta.url), { type: 'module' });
const send = (msg: MainToWorker, transfer: Transferable[] = []) => worker.postMessage(msg, transfer);

const ground = new GroundLink({
  onTm(packet, tm, frame) {
    if (tm.kind === 'hk') {
      hkPanel.update(tm, packet.seqCount);
      return; // 1 Hz: shown in the panel, not in the console
    }
    const kind = tm.kind === 'reject' ? 'error' : tm.kind === 'event' ? 'event' : 'tm';
    consolePanel.line(kind, describeTm(packet), frame);
  },
  onBadFrame(error, frame) {
    consolePanel.line('error', `bad frame from firmware: ${error}`, frame ?? undefined);
  },
});

function sendTc(label: string, body: TcBody): void {
  const { seqCount, frame } = ground.frame(body);
  consolePanel.line('tc', `TC(${body.service},${body.subtype}) seq ${seqCount}  ${label}`, frame);
  send({ type: 'uartFeed', port: 0, bytes: frame }, [frame.buffer]);
}

/** A ping whose CRC is wrong: the firmware must discard it silently (REQ-LINK-002). */
function sendCorrupted(): void {
  const pkt = encodePacket({ type: 'TC', apid: APID_OBSW, seqCount: 0, service: 17, subtype: 1, timeMs: 0, data: new Uint8Array() });
  pkt[pkt.length - 1] ^= 0x01;
  const frame = Uint8Array.from([...cobsEncode(pkt), 0]);
  consolePanel.line('tc', 'corrupted ping (bad CRC): expect no reply, discard counter +1', frame);
  send({ type: 'uartFeed', port: 0, bytes: frame }, [frame.buffer]);
}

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
      if (msg.port === 0) ground.receive(msg.bytes);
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
  hkPanel.clear();
  ground.reset();
  send({ type: 'reset' });
};
rawBox.onchange = () => consolePanel.setRaw(rawBox.checked);

$('tc-ping').onclick = () => sendTc('ping', tcPing());
$('tc-safe').onclick = () => sendTc('set mode SAFE', tcSetMode(MODE.SAFE));
$('tc-nominal').onclick = () => sendTc('set mode NOMINAL', tcSetMode(MODE.NOMINAL));
$('tc-params').onclick = () =>
  sendTc('get HK_PERIOD_MS, FW_BUILD_ID', tcGetParams([PARAM.HK_PERIOD_MS, PARAM.FW_BUILD_ID]));
$('tc-corrupt').onclick = sendCorrupted;

// Density slider: log10 of the density in pg/m³. A manual input until the M3 physics model,
// which will send the same 'env' message.
const densityInput = $('density') as HTMLInputElement;
const densityValue = $('density-value');
const showDensity = (pgM3: number) => {
  densityValue.textContent = (pgM3 * 1e-15).toExponential(2);
};
densityInput.value = String(Math.log10(DEFAULT_ENV.densityPgM3));
showDensity(DEFAULT_ENV.densityPgM3);
densityInput.oninput = () => {
  const densityPgM3 = Math.round(10 ** Number(densityInput.value));
  showDensity(densityPgM3);
  send({ type: 'env', densityPgM3 });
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
