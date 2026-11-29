/// <reference lib="webworker" />
// Emulator worker: owns the Machine, paces emulated time against wall-clock time, and
// streams UART bytes and statistics to the main thread.

import { benchmarkInterpreter } from './bench';
import { Board, DEFAULT_ENV, NO_FAULTS, type BoardEnv, type BoardFaults } from './board';
import { bootromB1 } from './bootrom';
import { EmulatorError, Machine } from './machine';
import type { EmuStats, MainToWorker, UartPort, WorkerToMain } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

/** Emulated seconds per wall-clock second. 1 = real time. Not the physics TIME_WARP. */
const SPEED = 1;
/** Max wall time spent executing per slice, so the worker stays responsive to messages. */
const SLICE_BUDGET_MS = 12;
/** Cycles executed between wall-clock budget checks. */
const CYCLE_CHUNK = 50_000;
/** If the tab was throttled or the emulator is too slow, drop backlog beyond this. */
const MAX_LAG_MS = 100;
const STATS_PERIOD_MS = 500;
/** Emulated time between two 'time' messages (at least). */
const TIME_PERIOD_NS = 20e6;

function post(msg: WorkerToMain, transfer: Transferable[] = []): void {
  self.postMessage(msg, transfer);
}

let firmware: Uint8Array | null = null;
let machine: Machine | null = null;
/** Recreated with the machine: a firmware reset also power-cycles the devices. */
let board: Board | null = null;
/** Device inputs. They belong to the outside world, so a firmware reset does not change them. */
const env: BoardEnv = { ...DEFAULT_ENV };
/** Injected faults. A firmware reset does not repair the hardware, so they are kept. */
let faults: BoardFaults = NO_FAULTS;
/** Goes up each time a machine is created: emulated time restarts from 0. */
let boot = 0;
/** Emulated time of the latest 'time' message. */
let timePostedNs = 0;
let running = false;
let timer: ReturnType<typeof setTimeout> | null = null;

/** Emulated time (ns) the machine should have reached, advanced by wall-clock time. */
let targetNanos = 0;
let lastWall = 0;

const uartBuf: [number[], number[]] = [[], []];

// Statistics accumulators
let statsStartWall = 0;
let statsStartNanos = 0;
let statsCycles = 0;
let statsBusyMs = 0;

function createMachine(): void {
  if (!firmware) return;
  uartBuf[0].length = 0;
  uartBuf[1].length = 0;
  machine = new Machine(bootromB1, firmware, {
    onUartByte: (port: UartPort, byte: number) => uartBuf[port].push(byte),
    onLog: (level, source, message) => post({ type: 'log', level, source, message }),
  });
  board = new Board(machine, env);
  board.applyFaults(faults); // before the first instruction, so that the boot checks see them
  boot++;
  timePostedNs = 0;
  targetNanos = 0;
  resetStats();
}

function resetStats(): void {
  statsStartWall = performance.now();
  statsStartNanos = machine?.nanos ?? 0;
  statsCycles = 0;
  statsBusyMs = 0;
}

function flushUart(): void {
  for (const port of [0, 1] as const) {
    const buf = uartBuf[port];
    if (buf.length > 0) {
      const bytes = Uint8Array.from(buf);
      buf.length = 0;
      post({ type: 'uart', port, bytes }, [bytes.buffer]);
    }
  }
}

/** Send the emulated time and the thrust if time has advanced by at least `minNs`. */
function postTime(minNs: number): void {
  if (!machine || !board || machine.nanos - timePostedNs < minNs) return;
  timePostedNs = machine.nanos;
  post({ type: 'time', boot, emuNs: timePostedNs, thrustN: board.ppu01.outputUn * 1e-6 });
}

function maybePostStats(now: number): void {
  const elapsed = now - statsStartWall;
  if (elapsed < STATS_PERIOD_MS || !machine) return;
  const stats: EmuStats = {
    emuTimeS: machine.nanos / 1e9,
    realtimeRatio: (machine.nanos - statsStartNanos) / 1e6 / elapsed,
    cpuMHz: statsCycles / elapsed / 1e3,
    load: statsBusyMs / elapsed,
  };
  post({ type: 'stats', stats });
  resetStats();
}

function slice(): void {
  timer = null;
  if (!running || !machine) return;

  const now = performance.now();
  const wallDt = Math.min(now - lastWall, MAX_LAG_MS);
  lastWall = now;
  targetNanos += wallDt * 1e6 * SPEED;

  const deadline = now + SLICE_BUDGET_MS;
  try {
    while (machine.nanos < targetNanos && performance.now() < deadline) {
      statsCycles += machine.runUntil(targetNanos, CYCLE_CHUNK);
    }
  } catch (err) {
    running = false;
    flushUart();
    postTime(0);
    const message = err instanceof EmulatorError || err instanceof Error ? err.message : String(err);
    post({ type: 'fatal', message });
    post({ type: 'state', running });
    return;
  }
  const end = performance.now();
  statsBusyMs += end - now;

  // Could not keep up: do not try to catch up later (that would freeze the UI in bursts).
  if (targetNanos - machine.nanos > MAX_LAG_MS * 1e6) {
    targetNanos = machine.nanos;
  }

  flushUart();
  postTime(TIME_PERIOD_NS);
  maybePostStats(end);
  timer = setTimeout(slice, 0);
}

function start(): void {
  if (running || !machine) return;
  running = true;
  lastWall = performance.now();
  targetNanos = machine.nanos;
  resetStats();
  post({ type: 'state', running });
  slice();
}

function pause(): void {
  running = false;
  if (timer !== null) clearTimeout(timer);
  timer = null;
  postTime(0);
  post({ type: 'state', running });
}

self.onmessage = (ev: MessageEvent<MainToWorker>) => {
  switch (ev.data.type) {
    case 'load':
      pause();
      firmware = ev.data.firmware;
      try {
        createMachine();
      } catch (err) {
        post({ type: 'fatal', message: err instanceof Error ? err.message : String(err) });
        return;
      }
      post({ type: 'ready', firmwareBytes: firmware.length });
      start();
      break;
    case 'run':
      start();
      break;
    case 'pause':
      pause();
      break;
    case 'bench': {
      const wasRunning = running;
      pause();
      const r = benchmarkInterpreter(bootromB1, 2000);
      post({ type: 'bench', mhz: r.mhz, instructions: r.instructions, wallMs: r.wallMs });
      if (wasRunning) start();
      break;
    }
    case 'uartFeed':
      machine?.uartRx(ev.data.port, ev.data.bytes);
      break;
    case 'env':
      env.densityPgM3 = ev.data.densityPgM3;
      env.airThrustUn = ev.data.airThrustUn;
      if (!running) postTime(0);
      break;
    case 'faults':
      faults = ev.data.faults;
      board?.applyFaults(faults);
      if (!running) postTime(0);
      break;
    case 'reset': {
      const wasRunning = running;
      pause();
      createMachine();
      postTime(0); // also when paused: the thrust is back to 0
      if (wasRunning) start();
      break;
    }
  }
};
