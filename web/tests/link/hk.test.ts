// Housekeeping SID 1 and device event decoding (docs/icd-tmtc.md §7.2, §7.3).

import { describe, expect, it } from 'vitest';
import type { DecodedPacket } from '../../src/link/packet';
import { decodeTm, DENS_STATUS, describeEvent, EVENT, faultNames, PPU_STATUS } from '../../src/link/tmtc';

const M1 = [1, 2, 0, 0, 0, 0, 0, 42, 0, 3, 0, 1, 0, 2, 0, 1, 0, 4, 0, 5];
const M2 = [0x00, 0x03, 0x0d, 0x40, 6, 0, 0x01, 0x02];
const M4 = [4, 0x84, 2, 0, 0x17, 0x70, 0x0a, 0x6d, 0x01, 0x2c, 0, 0];
const M5 = [0x0a, 0, 0, 0];

const hk = (data: number[]): DecodedPacket => ({
  type: 'TM',
  apid: 0x010,
  seqCount: 0,
  service: 3,
  subtype: 25,
  timeMs: 0,
  packetId: 0x0810,
  seqCtrl: 0xc000,
  data: Uint8Array.from(data),
});

const M1_FIELDS = {
  kind: 'hk', sid: 1, mode: 2, uptimeS: 42, tcAccepted: 3, tcRejected: 1,
  tcDiscarded: 2, linkCrcErrors: 1, eventsSent: 4, eventsDropped: 5,
};

const NO_M4 = {
  ppuStatus: null, ppuFlags: null, ppuFaultCode: null, thrustCmdUn: null, thrustMeasUn: null, ppuErrors: null,
  activeFaults: null,
};

describe('housekeeping SID 1', () => {
  it('REQ-SENS-001: decodes the M2 density fields', () => {
    expect(decodeTm(hk([...M1, ...M2]))).toEqual({
      ...M1_FIELDS,
      density: 200_000,
      densStatus: DENS_STATUS.OUT_OF_RANGE,
      densReadFailures: 258,
      ...NO_M4,
    });
  });

  it('REQ-PPU-001: decodes the M4 PPU-01 and thrust fields', () => {
    expect(decodeTm(hk([...M1, ...M2, ...M4]))).toEqual({
      ...M1_FIELDS,
      density: 200_000,
      densStatus: DENS_STATUS.OUT_OF_RANGE,
      densReadFailures: 258,
      ppuStatus: PPU_STATUS.FAULT,
      ppuFlags: 0x84,
      ppuFaultCode: 2,
      thrustCmdUn: 6000,
      thrustMeasUn: 2669,
      ppuErrors: 300,
      activeFaults: null,
    });
  });

  it('REQ-FDIR-005: decodes the M5 active faults', () => {
    const m4 = decodeTm(hk([...M1, ...M2, ...M4]));
    expect(decodeTm(hk([...M1, ...M2, ...M4, ...M5]))).toEqual({ ...m4, activeFaults: 0x0a });
    expect(decodeTm(hk([...M1, ...M2, ...M4, ...M5, 9, 9]))).toEqual({ ...m4, activeFaults: 0x0a });
  });

  it('ICD §7.1: a 20-byte M1 report still decodes, with the M2 and M4 fields unknown', () => {
    expect(decodeTm(hk(M1))).toEqual({
      ...M1_FIELDS, density: null, densStatus: null, densReadFailures: null, ...NO_M4,
    });
  });

  it('ICD §7.1: trailing bytes from newer firmware are ignored', () => {
    expect(decodeTm(hk([...M1, ...M2, 9, 9]))).toEqual(decodeTm(hk([...M1, ...M2])));
    expect(decodeTm(hk([...M1, ...M2, ...M4, 9, 9]))).toEqual(decodeTm(hk([...M1, ...M2, ...M4])));
  });
});

it('REQ-SENS-002: describes DENS_INIT_FAILED', () => {
  expect(describeEvent(EVENT.DENS_INIT_FAILED, Uint8Array.of(4, 0xd1, 0x5a))).toBe(
    'DENS_INIT_FAILED BAD_ID, expected ID 0xD1, received 0x5A',
  );
});

it('REQ-PPU-002, REQ-CTL-003: describes the M4 events', () => {
  expect(describeEvent(EVENT.PPU_INIT_FAILED, Uint8Array.of(2, 0xb1, 0))).toBe(
    'PPU_INIT_FAILED BAD_CRC, expected ID 0xB1, received 0x00',
  );
  expect(describeEvent(EVENT.INSUFFICIENT_INTAKE, Uint8Array.of(0, 0, 0x4e, 0x1f, 0, 0, 0x4e, 0x20))).toBe(
    'INSUFFICIENT_INTAKE density 19999 pg/m³, minimum 20000',
  );
});

it('REQ-FDIR-001..006: describes the M5 events', () => {
  const text = (id: number, ...aux: number[]) => describeEvent(id, Uint8Array.from(aux));
  expect(text(0x0103, 7, 3)).toBe('SENSOR_FAULT STUCK, 3 failed read(s) in a row');
  expect(text(0x0104, 1, 0x80)).toBe('PPU_FAULT overcurrent, STATUS 0x80');
  expect(text(0x0105, 2, 3)).toBe('PPU_LINK_FAULT BAD_CRC, 3 failed exchange(s) in a row');
  expect(text(0x0106, 0x0a, 0x6d, 0x09, 0x62)).toBe('THRUST_SHORTFALL commanded 2669 µN, measured 2402 µN');
  expect(text(0x0107, 0x04)).toBe('FAULT_CLEARED thruster link');
});

it('ICD §7.4: names the fault bits', () => {
  expect(faultNames(0)).toBe('none');
  expect(faultNames(0x0f)).toBe('density sensor, thruster unit, thruster link, thrust shortfall');
  expect(faultNames(0x41)).toBe('density sensor, 0x40');
});
