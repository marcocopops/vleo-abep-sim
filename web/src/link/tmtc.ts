// Ground segment view of the services (docs/icd-tmtc.md §5-§9): typed TM decoders,
// TC builders and one-line descriptions for the console.
// Numbers mirror fw/src/app/tmtc_ids.h.

import { encodeFrame, SEQ_COUNT_MASK, APID_OBSW, type DecodedPacket } from './packet';

export const SVC = { VERIFICATION: 1, HOUSEKEEPING: 3, EVENT: 5, TEST: 17, PARAM: 20, MODE: 128 } as const;

export const MODE_NAMES = ['BOOT', 'SAFE', 'NOMINAL', 'LOW_POWER'] as const;
export type ModeName = (typeof MODE_NAMES)[number];
export const MODE = { BOOT: 0, SAFE: 1, NOMINAL: 2, LOW_POWER: 3 } as const;

export const FAILURE_NAMES: Record<number, string> = {
  2: 'BAD_SERVICE',
  3: 'BAD_SUBTYPE',
  4: 'BAD_LENGTH',
  5: 'BAD_PARAM_ID',
  6: 'BAD_VALUE',
  7: 'NOT_ALLOWED',
  8: 'BAD_TYPE',
};

export const EVENT = {
  BOOT: 0x0001,
  MODE_CHANGED: 0x0002,
  LINK_ERRORS: 0x0003,
  LOG: 0x00f0,
  DENS_INIT_FAILED: 0x0100,
  PPU_INIT_FAILED: 0x0101,
  INSUFFICIENT_INTAKE: 0x0102,
  SENSOR_FAULT: 0x0103,
  PPU_FAULT: 0x0104,
  PPU_LINK_FAULT: 0x0105,
  THRUST_SHORTFALL: 0x0106,
  FAULT_CLEARED: 0x0107,
} as const;
const EVENT_NAMES: Record<number, string> = {
  1: 'BOOT',
  2: 'MODE_CHANGED',
  3: 'LINK_ERRORS',
  0xf0: 'LOG',
  0x100: 'DENS_INIT_FAILED',
  0x101: 'PPU_INIT_FAILED',
  0x102: 'INSUFFICIENT_INTAKE',
  0x103: 'SENSOR_FAULT',
  0x104: 'PPU_FAULT',
  0x105: 'PPU_LINK_FAULT',
  0x106: 'THRUST_SHORTFALL',
  0x107: 'FAULT_CLEARED',
};

/** Fault bits (ICD §7.4). */
export const FAULT_BIT = { SENSOR: 0x01, PPU: 0x02, PPU_LINK: 0x04, SHORTFALL: 0x08 } as const;
const FAULT_BIT_NAMES: [number, string][] = [
  [FAULT_BIT.SENSOR, 'density sensor'],
  [FAULT_BIT.PPU, 'thruster unit'],
  [FAULT_BIT.PPU_LINK, 'thruster link'],
  [FAULT_BIT.SHORTFALL, 'thrust shortfall'],
];

/** DENS-01 status codes (docs/devices/dens01.md §5). */
export const DENS_STATUS_NAMES = ['OK', 'NOT_READY', 'NACK', 'TIMEOUT', 'BAD_ID', 'FAULT', 'OUT_OF_RANGE', 'STUCK'] as const;
export const DENS_STATUS = { OK: 0, NOT_READY: 1, NACK: 2, TIMEOUT: 3, BAD_ID: 4, FAULT: 5, OUT_OF_RANGE: 6, STUCK: 7 } as const;

/** PPU-01 status codes (docs/devices/ppu01.md §5). */
export const PPU_STATUS_NAMES = ['OK', 'NOT_READ', 'BAD_CRC', 'BAD_ID', 'FAULT', 'CMD_REJECTED'] as const;
export const PPU_STATUS = { OK: 0, NOT_READ: 1, BAD_CRC: 2, BAD_ID: 3, FAULT: 4, CMD_REJECTED: 5 } as const;
/** PPU-01 fault codes (docs/devices/ppu01.md §2.4). */
const PPU_FAULT_NAMES = ['none', 'overcurrent', 'overtemperature', 'input undervoltage'];

const SEVERITY = ['', 'info', 'low', 'medium', 'high'];
const MODE_CAUSES = ['TC', 'FDIR', 'boot'];

export const PARAM = {
  HK_PERIOD_MS: 0x0001,
  FW_BUILD_ID: 0x0002,
  DENSITY_MIN: 0x0100,
  SENSOR_FAIL_LIMIT: 0x0110,
  SENSOR_STUCK_LIMIT: 0x0111,
  PPU_FAIL_LIMIT: 0x0112,
} as const;

export interface Housekeeping {
  sid: number;
  mode: number;
  uptimeS: number;
  tcAccepted: number;
  tcRejected: number;
  tcDiscarded: number;
  linkCrcErrors: number;
  eventsSent: number;
  eventsDropped: number;
  // Added at M2 (ICD v0.4): null in a 20-byte report from older firmware.
  /** Last valid density, pg/m³ (1e-15 kg/m³); 0 if there has been none since boot. */
  density: number | null;
  densStatus: number | null;
  densReadFailures: number | null;
  // Added at M4 (ICD v0.5): null in a 20- or 28-byte report. Thrust is in µN.
  ppuStatus: number | null;
  /** PPU-01 STATUS bits from the last valid reply. */
  ppuFlags: number | null;
  ppuFaultCode: number | null;
  thrustCmdUn: number | null;
  thrustMeasUn: number | null;
  ppuErrors: number | null;
  // Added at M5 (ICD v0.6): null in a shorter report.
  /** Active faults: FAULT_BIT. */
  activeFaults: number | null;
}

export type Tm =
  | { kind: 'accept'; tcPacketId: number; tcSeqCount: number }
  | { kind: 'reject'; tcPacketId: number; tcSeqCount: number; code: number; failData: number }
  | ({ kind: 'hk' } & Housekeeping)
  | { kind: 'event'; severity: number; id: number; aux: Uint8Array }
  | { kind: 'alive' }
  | { kind: 'params'; entries: { id: number; value: number }[] }
  | { kind: 'unknown' };

const u16 = (b: Uint8Array, at: number): number => (b[at] << 8) | b[at + 1];
const u32 = (b: Uint8Array, at: number): number =>
  ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];

/** Interpret a decoded TM. Trailing bytes a decoder does not know are ignored (ICD §7.1). */
export function decodeTm(p: DecodedPacket): Tm {
  const d = p.data;
  switch (p.service) {
    case SVC.VERIFICATION:
      if (p.subtype === 1 && d.length >= 4) {
        return { kind: 'accept', tcPacketId: u16(d, 0), tcSeqCount: u16(d, 2) & SEQ_COUNT_MASK };
      }
      if (p.subtype === 2 && d.length >= 8) {
        return {
          kind: 'reject',
          tcPacketId: u16(d, 0),
          tcSeqCount: u16(d, 2) & SEQ_COUNT_MASK,
          code: u16(d, 4),
          failData: u16(d, 6),
        };
      }
      break;
    case SVC.HOUSEKEEPING:
      if (p.subtype === 25 && d.length >= 20 && d[0] === 1) {
        const m2 = d.length >= 28;
        const m4 = d.length >= 40;
        const m5 = d.length >= 44;
        return {
          kind: 'hk',
          sid: d[0],
          mode: d[1],
          uptimeS: u32(d, 4),
          tcAccepted: u16(d, 8),
          tcRejected: u16(d, 10),
          tcDiscarded: u16(d, 12),
          linkCrcErrors: u16(d, 14),
          eventsSent: u16(d, 16),
          eventsDropped: u16(d, 18),
          density: m2 ? u32(d, 20) : null,
          densStatus: m2 ? d[24] : null,
          densReadFailures: m2 ? u16(d, 26) : null,
          ppuStatus: m4 ? d[28] : null,
          ppuFlags: m4 ? d[29] : null,
          ppuFaultCode: m4 ? d[30] : null,
          thrustCmdUn: m4 ? u16(d, 32) : null,
          thrustMeasUn: m4 ? u16(d, 34) : null,
          ppuErrors: m4 ? u16(d, 36) : null,
          activeFaults: m5 ? d[40] : null,
        };
      }
      break;
    case SVC.EVENT:
      if (p.subtype >= 1 && p.subtype <= 4 && d.length >= 2) {
        return { kind: 'event', severity: p.subtype, id: u16(d, 0), aux: d.slice(2) };
      }
      break;
    case SVC.TEST:
      if (p.subtype === 2) return { kind: 'alive' };
      break;
    case SVC.PARAM:
      if (p.subtype === 2 && d.length >= 1 && d.length >= 1 + d[0] * 6) {
        const entries = [];
        for (let i = 0; i < d[0]; i++) entries.push({ id: u16(d, 1 + i * 6), value: u32(d, 3 + i * 6) });
        return { kind: 'params', entries };
      }
      break;
  }
  return { kind: 'unknown' };
}

const modeName = (m: number): string => MODE_NAMES[m] ?? `mode ${m}`;
const hex = (n: number, w = 4): string => `0x${n.toString(16).toUpperCase().padStart(w, '0')}`;
export const densStatusName = (s: number): string => DENS_STATUS_NAMES[s] ?? `status ${s}`;
export const ppuStatusName = (s: number): string => PPU_STATUS_NAMES[s] ?? `status ${s}`;
export const ppuFaultName = (c: number): string => PPU_FAULT_NAMES[c] ?? `fault ${c}`;
/** Names of the faults in a bit mask, or "none". Unknown bits are shown as a number. */
export function faultNames(bits: number): string {
  const names = FAULT_BIT_NAMES.filter(([bit]) => bits & bit).map(([, name]) => name);
  const unknown = FAULT_BIT_NAMES.reduce((rest, [bit]) => rest & ~bit, bits);
  if (unknown !== 0) names.push(hex(unknown, 2));
  return names.join(', ') || 'none';
}
const ascii = (b: Uint8Array): string => String.fromCharCode(...b.filter((c) => c !== 0));

export function describeEvent(id: number, aux: Uint8Array): string {
  const name = EVENT_NAMES[id] ?? `event ${hex(id)}`;
  switch (id) {
    case EVENT.BOOT:
      return `${name} reset cause ${aux[0] ?? '?'}, fw ${ascii(aux.slice(1))}`;
    case EVENT.MODE_CHANGED:
      return `${name} ${modeName(aux[0])} → ${modeName(aux[1])} (${MODE_CAUSES[aux[2]] ?? aux[2]})`;
    case EVENT.LINK_ERRORS:
      return `${name} ${u16(aux, 0)} discarded frame(s), ${u16(aux, 2)} CRC error(s)`;
    case EVENT.DENS_INIT_FAILED:
      return `${name} ${densStatusName(aux[0])}, expected ID ${hex(aux[1], 2)}, received ${hex(aux[2], 2)}`;
    case EVENT.PPU_INIT_FAILED:
      return `${name} ${ppuStatusName(aux[0])}, expected ID ${hex(aux[1], 2)}, received ${hex(aux[2], 2)}`;
    case EVENT.INSUFFICIENT_INTAKE:
      return `${name} density ${u32(aux, 0)} pg/m³, minimum ${u32(aux, 4)}`;
    case EVENT.SENSOR_FAULT:
      return `${name} ${densStatusName(aux[0])}, ${aux[1]} failed read(s) in a row`;
    case EVENT.PPU_FAULT:
      return `${name} ${ppuFaultName(aux[0])}, STATUS ${hex(aux[1], 2)}`;
    case EVENT.PPU_LINK_FAULT:
      return `${name} ${ppuStatusName(aux[0])}, ${aux[1]} failed exchange(s) in a row`;
    case EVENT.THRUST_SHORTFALL:
      return `${name} commanded ${u16(aux, 0)} µN, measured ${u16(aux, 2)} µN`;
    case EVENT.FAULT_CLEARED:
      return `${name} ${faultNames(aux[0])}`;
    case EVENT.LOG:
      return `${name} "${ascii(aux)}"`;
    default:
      return name;
  }
}

/** One console line, e.g. "TM(17,2) seq 5 t=1.500 s  alive". */
export function describeTm(p: DecodedPacket): string {
  const head = `TM(${p.service},${p.subtype}) seq ${p.seqCount} t=${(p.timeMs / 1000).toFixed(3)} s`;
  const tm = decodeTm(p);
  switch (tm.kind) {
    case 'accept':
      return `${head}  accepted TC seq ${tm.tcSeqCount}`;
    case 'reject':
      return `${head}  REJECTED TC seq ${tm.tcSeqCount}: ${FAILURE_NAMES[tm.code] ?? tm.code} (${tm.failData})`;
    case 'hk':
      return (
        `${head}  HK ${modeName(tm.mode)} up ${tm.uptimeS} s, TC ok ${tm.tcAccepted} ` +
        `rej ${tm.tcRejected} disc ${tm.tcDiscarded}`
      );
    case 'event':
      return `${head}  [${SEVERITY[tm.severity]}] ${describeEvent(tm.id, tm.aux)}`;
    case 'alive':
      return `${head}  alive`;
    case 'params':
      return `${head}  params ${tm.entries.map((e) => `${hex(e.id)}=${e.value}`).join(', ')}`;
    default:
      return `${head}  (unknown)`;
  }
}

export interface TcBody {
  service: number;
  subtype: number;
  data: Uint8Array;
}

export const tcPing = (): TcBody => ({ service: SVC.TEST, subtype: 1, data: new Uint8Array() });
export const tcSetMode = (mode: number): TcBody => ({ service: SVC.MODE, subtype: 1, data: Uint8Array.of(mode) });

export function tcGetParams(ids: number[]): TcBody {
  const data = new Uint8Array(1 + ids.length * 2);
  data[0] = ids.length;
  ids.forEach((id, i) => new DataView(data.buffer).setUint16(1 + i * 2, id));
  return { service: SVC.PARAM, subtype: 1, data };
}

export function tcSetParams(entries: { id: number; value: number }[]): TcBody {
  const data = new Uint8Array(1 + entries.length * 6);
  const v = new DataView(data.buffer);
  data[0] = entries.length;
  entries.forEach((e, i) => {
    v.setUint16(1 + i * 6, e.id);
    v.setUint32(3 + i * 6, e.value >>> 0);
  });
  return { service: SVC.PARAM, subtype: 3, data };
}

/** Numbers TCs (ICD §4.5) and frames them for APID 0x010. */
export class TcSender {
  private seq = 0;

  /** Returns the sequence count used and the frame to send. */
  frame(body: TcBody): { seqCount: number; frame: Uint8Array } {
    const seqCount = this.seq;
    this.seq = (this.seq + 1) & SEQ_COUNT_MASK;
    return { seqCount, frame: encodeFrame({ type: 'TC', apid: APID_OBSW, seqCount, timeMs: 0, ...body }) };
  }
}
