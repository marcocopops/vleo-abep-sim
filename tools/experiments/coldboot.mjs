// Experiment (not a test): can rp2040js boot the firmware the way a real RP2040 does, from the
// boot ROM's reset vector (ROM -> flash boot -> boot2 CRC check -> application)?
//
// Result with rp2040js 1.4.3 (2026-11-28, docs/emulator-support.md "Boot"): no. The ROM parks
// in WFE at 0x32 after 26 instructions, just after reading VREG_AND_CHIP_RESET (unimplemented,
// reads 0xFFFFFFFF). That is why web/src/emu/machine.ts starts at boot2 (PC = 0x10000000).
// Re-run after upgrading rp2040js or replacing the boot ROM:
//
//   make fw && make coldboot-experiment

import { readFileSync } from 'node:fs';
import { Simulator } from '../../web/node_modules/rp2040js/dist/esm/index.js';
import { bootromB1 } from '../../web/src/emu/bootrom.ts'; // Node >= 23.6 strips TS types

const firmware = new Uint8Array(readFileSync(new URL('../../web/public/fw/firmware.bin', import.meta.url)));
const sim = new Simulator();
const mcu = sim.rp2040;
const warnings = new Map();
mcu.logger = {
  debug() {},
  info() {},
  warn(src, msg) {
    const k = `${src}: ${msg}`;
    warnings.set(k, (warnings.get(k) ?? 0) + 1);
  },
  error(src, msg) {
    console.log(`ERROR ${src}: ${msg}`);
  },
};
mcu.loadBootrom(bootromB1); // reset() erases flash, so load the firmware after
mcu.flash.set(firmware, 0);
console.log(`after reset: PC=0x${mcu.core.PC.toString(16)} SP=0x${mcu.core.SP.toString(16)}`);

let uart = '';
mcu.uart[0].onByte = (b) => (uart += String.fromCharCode(b));
let firstFlashPc = null;
let instructions = 0;
let outcome = 'time limit reached';
const cycleNanos = 1e9 / 125e6;
while (sim.clock.nanos < 2.5e9 && instructions < 50_000_000) {
  if (mcu.core.waiting) {
    const t = sim.clock.nanosToNextAlarm;
    if (t <= 0) {
      outcome = `core sleeping with no alarm pending at PC=0x${mcu.core.PC.toString(16)}`;
      break;
    }
    sim.clock.tick(t);
  } else {
    const pc = mcu.core.PC;
    if (firstFlashPc === null && pc >= 0x10000000 && pc < 0x20000000) firstFlashPc = pc;
    sim.clock.tick(mcu.core.executeInstruction() * cycleNanos);
    instructions++;
  }
}

console.log(`outcome: ${outcome}`);
console.log(`instructions: ${instructions}, emulated: ${(sim.clock.nanos / 1e9).toFixed(6)} s`);
console.log(`reached flash: ${firstFlashPc === null ? 'never' : `yes, first at 0x${firstFlashPc.toString(16)}`}`);
console.log(`UART0: ${JSON.stringify(uart.slice(0, 200))}`);
console.log('peripheral warnings:');
for (const [k, n] of warnings) console.log(`  ${n}x ${k}`);
console.log(`COLD BOOT ${uart.includes('boot') ? 'WORKS' : 'DOES NOT WORK'}`);
