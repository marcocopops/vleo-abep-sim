// Housekeeping SID 1 and sensor event decoding (docs/icd-tmtc.md §7.2, §7.3).

import { describe, expect, it } from 'vitest';
import type { DecodedPacket } from '../../src/link/packet';
import { decodeTm, DENS_STATUS, describeEvent, EVENT } from '../../src/link/tmtc';

const M1 = [1, 2, 0, 0, 0, 0, 0, 42, 0, 3, 0, 1, 0, 2, 0, 1, 0, 4, 0, 5];
const M2 = [0x00, 0x03, 0x0d, 0x40, 6, 0, 0x01, 0x02];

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

describe('housekeeping SID 1', () => {
  it('REQ-SENS-001: decodes the M2 density fields', () => {
    expect(decodeTm(hk([...M1, ...M2]))).toEqual({
      ...M1_FIELDS,
      density: 200_000,
      densStatus: DENS_STATUS.OUT_OF_RANGE,
      densReadFailures: 258,
    });
  });

  it('ICD §7.1: a 20-byte M1 report still decodes, with the M2 fields unknown', () => {
    expect(decodeTm(hk(M1))).toEqual({ ...M1_FIELDS, density: null, densStatus: null, densReadFailures: null });
  });

  it('ICD §7.1: trailing bytes from newer firmware are ignored', () => {
    expect(decodeTm(hk([...M1, ...M2, 9, 9]))).toEqual(decodeTm(hk([...M1, ...M2])));
  });
});

it('REQ-SENS-002: describes DENS_INIT_FAILED', () => {
  expect(describeEvent(EVENT.DENS_INIT_FAILED, Uint8Array.of(4, 0xd1, 0x5a))).toBe(
    'DENS_INIT_FAILED BAD_ID, expected ID 0xD1, received 0x5A',
  );
});
