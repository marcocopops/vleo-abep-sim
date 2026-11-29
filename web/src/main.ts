import './style.css';
import type { MainToWorker, WorkerToMain } from './emu/protocol';
import { GroundLink } from './link/ground';
import { cobsEncode } from './link/cobs';
import { APID_OBSW, encodePacket } from './link/packet';
import { DENS_STATUS, describeTm, MODE, PARAM, tcGetParams, tcPing, tcSetMode, type TcBody } from './link/tmtc';
import { TIME_WARP } from './physics/config';
import { OrbitModel, PG_PER_KG } from './physics/model';
import { SimClock } from './physics/sim-clock';
import { Charts } from './ui/charts';
import { ConsolePanel } from './ui/console';
import { CALM, describeChanges, FaultsPanel } from './ui/faults-panel';
import { History } from './ui/history';
import { HkPanel } from './ui/hk-panel';
import { OrbitView } from './ui/orbit-view';
import { PhysicsPanel } from './ui/physics-panel';

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el;
}

const consolePanel = new ConsolePanel($('link-console'));
const hkPanel = new HkPanel($('hk'));
const orbitView = new OrbitView($('orbit') as HTMLCanvasElement);
const charts = new Charts($('chart-altitude'), $('chart-density'), $('chart-forces'));
const physicsPanel = new PhysicsPanel($('physics'));
const statsEl = $('stats');
const runBtn = $('run') as HTMLButtonElement;
const resetBtn = $('reset') as HTMLButtonElement;
const benchBtn = $('bench') as HTMLButtonElement;
const rawBox = $('raw') as HTMLInputElement;

const worker = new Worker(new URL('./emu/worker.ts', import.meta.url), { type: 'module' });
const send = (msg: MainToWorker, transfer: Transferable[] = []) => worker.postMessage(msg, transfer);

// The physics belongs to the outside world, so a firmware reset does not change it.
const model = new OrbitModel();
const simClock = new SimClock();
const history = new History();
history.restart(model);

// Neither do these conditions: a reset does not repair the hardware or stop a storm.
const faultsPanel = new FaultsPanel(
  $('faults'),
  ({ storm, clog, faults }) => {
    model.storm = storm;
    model.clog = clog;
    send({ type: 'faults', faults });
    sendEnv();
  },
  (line) => consolePanel.notice(`simulator: ${line}`),
);

const ground = new GroundLink({
  onTm(packet, tm, frame) {
    if (tm.kind === 'hk') {
      hkPanel.update(tm, packet.seqCount);
      // Only a valid reading: otherwise, housekeeping repeats the last valid value.
      if (tm.densStatus === DENS_STATUS.OK && tm.density !== null) {
        history.addMeasurement(tm.density / PG_PER_KG);
      }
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
    case 'time': {
      model.thrustN = msg.thrustN;
      const steps = simClock.stepsDue(msg.boot, msg.emuNs);
      for (let i = 0; i < steps && !model.reentered; i++) {
        model.step();
        history.onStep(model);
      }
      if (steps > 0) sendEnv();
      break;
    }
    case 'stats': {
      const s = msg.stats;
      statsEl.textContent =
        `emulated ${s.emuTimeS.toFixed(1)} s · ${s.realtimeRatio.toFixed(2)}× real time · time warp ${TIME_WARP}× · ` +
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
  // The console is now empty, so show again what the firmware will find.
  for (const line of describeChanges(CALM, faultsPanel.conditions)) {
    consolePanel.notice(`simulator: ${line} (still active after the reset)`);
  }
  send({ type: 'reset' });
};
rawBox.onchange = () => consolePanel.setRaw(rawBox.checked);

$('tc-ping').onclick = () => sendTc('ping', tcPing());
$('tc-safe').onclick = () => sendTc('set mode SAFE', tcSetMode(MODE.SAFE));
$('tc-nominal').onclick = () => sendTc('set mode NOMINAL', tcSetMode(MODE.NOMINAL));
$('tc-params').onclick = () =>
  sendTc(`get ${Object.keys(PARAM).join(', ')}`, tcGetParams(Object.values(PARAM)));
$('tc-corrupt').onclick = sendCorrupted;

/**
 * Give the devices the physics density and the thrust that the air allows. The actual thrust
 * comes back in the 'time' messages.
 */
function sendEnv(): void {
  send({ type: 'env', densityPgM3: model.densityPgM3, airThrustUn: model.airThrustN * 1e6 });
}

$('restart-orbit').onclick = () => {
  model.restart();
  history.restart(model);
  sendEnv();
};

/** Redraw what follows the physics. The physics itself advances on the 'time' messages. */
function render(): void {
  orbitView.draw(model);
  charts.update(history);
  physicsPanel.update(model);
  requestAnimationFrame(render);
}
requestAnimationFrame(render);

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

sendEnv(); // before the firmware, so that its first sensor read uses the physics
void loadFirmware();
