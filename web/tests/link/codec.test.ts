// Unit tests of the TypeScript ground codec (docs/icd-tmtc.md §3-§4).
// The cross-check with the C codec is golden-vectors.test.ts.

import { describe, expect, it } from 'vitest';
import { cobsDecode, cobsEncode } from '../../src/link/cobs';
import { crc16 } from '../../src/link/crc16';
import { Deframer, DEFRAMER_MAX_FRAME } from '../../src/link/deframer';
import { decodeFrame, decodePacket, encodeFrame, encodePacket, type Packet } from '../../src/link/packet';
import { decodeTm, describeTm, tcGetParams, TcSender, tcPing } from '../../src/link/tmtc';

const ascii = (s: string) => new TextEncoder().encode(s);

describe('CRC-16/CCITT-FALSE', () => {
  it('REQ-LINK-001: check value 0x29B1', () => {
    expect(crc16(ascii('123456789'))).toBe(0x29b1);
  });
  it('REQ-LINK-001: residue over packet + CRC is 0', () => {
    const p = encodePacket({ type: 'TC', apid: 0x010, seqCount: 0, service: 17, subtype: 1, timeMs: 0, data: new Uint8Array() });
    expect(crc16(p)).toBe(0);
  });
});

describe('COBS', () => {
  it('REQ-LINK-001: round trip, no zero byte in the output, up to 600 bytes', () => {
    for (const fill of [(_i: number) => 0, (i: number) => (i % 255) + 1, (i: number) => (i % 7 === 3 ? 0 : i & 0xff)]) {
      for (let n = 0; n <= 600; n++) {
        const input = Uint8Array.from({ length: n }, (_, i) => fill(i));
        const enc = cobsEncode(input);
        expect(enc.includes(0)).toBe(false);
        const dec = cobsDecode(enc);
        expect(dec.ok && Array.from(dec.data)).toEqual(Array.from(input));
      }
    }
  });
  it('REQ-LINK-002: invalid encodings are reported', () => {
    expect(cobsDecode(new Uint8Array())).toEqual({ ok: false, error: 'empty' });
    expect(cobsDecode(Uint8Array.of(0))).toEqual({ ok: false, error: 'zero_byte' });
    expect(cobsDecode(Uint8Array.of(4, 0x11, 0x22))).toEqual({ ok: false, error: 'truncated' });
    expect(cobsDecode(Uint8Array.of(5, 1, 2, 3, 4), 3)).toEqual({ ok: false, error: 'too_long' });
  });
});

describe('deframer', () => {
  it('REQ-LINK-002: FR-1 empty frames ignored, FR-3 oversize discarded once then resync', () => {
    const d = new Deframer();
    expect(d.push(0).kind).toBe('none');
    for (let i = 0; i < DEFRAMER_MAX_FRAME; i++) d.push(1);
    expect(d.push(1).kind).toBe('overflow');
    expect(d.push(1).kind).toBe('none');
    expect(d.push(0).kind).toBe('none');
    d.push(2);
    expect(d.push(0)).toEqual({ kind: 'frame', frame: Uint8Array.of(2) });
  });
});

describe('packet', () => {
  const tm: Packet = { type: 'TM', apid: 0x010, seqCount: 0x2345, service: 3, subtype: 25, timeMs: 0xfedcba98, data: Uint8Array.of(0xaa, 0, 0xbb) };

  it('REQ-LINK-001: header fields, big-endian, length = data field - 1', () => {
    const p = encodePacket(tm);
    expect(Array.from(p.subarray(0, 12))).toEqual([0x08, 0x10, 0xe3, 0x45, 0x00, p.length - 7, 3, 25, 0xfe, 0xdc, 0xba, 0x98]);
    const r = decodePacket(p);
    expect(r.ok && { ...r.packet, data: Array.from(r.packet.data) }).toEqual({
      ...tm, data: [0xaa, 0, 0xbb], packetId: 0x0810, seqCtrl: 0xe345,
    });
  });

  it('REQ-LINK-002: error classes in the documented order', () => {
    const p = encodePacket({ type: 'TC', apid: 0x010, seqCount: 0, service: 17, subtype: 1, timeMs: 0, data: new Uint8Array() });
    expect(decodePacket(p.subarray(0, 7))).toEqual({ ok: false, error: 'too_short' });
    expect(decodePacket(p.subarray(0, p.length - 1))).toEqual({ ok: false, error: 'length' });
    const bad = p.slice();
    bad[7] ^= 1;
    expect(decodePacket(bad)).toEqual({ ok: false, error: 'crc' });
    const other = encodeFrame({ type: 'TC', apid: 0x011, seqCount: 0, service: 17, subtype: 1, timeMs: 0, data: new Uint8Array() });
    expect(decodeFrame(other.subarray(0, -1), 0x010)).toEqual({ ok: false, error: 'apid' });
    expect(decodeFrame(other.subarray(0, -1), null).ok).toBe(true);
  });

  it('refuses to encode out-of-range fields', () => {
    expect(() => encodePacket({ ...tm, apid: 0x800 })).toThrow(RangeError);
    expect(() => encodePacket({ ...tm, seqCount: 0x4000 })).toThrow(RangeError);
    expect(() => encodePacket({ ...tm, data: new Uint8Array(243) })).toThrow(RangeError);
  });
});

describe('services', () => {
  it('TcSender numbers TCs and wraps at 0x3FFF', () => {
    const s = new TcSender();
    for (let i = 0; i < 0x4000; i++) expect(s.frame(tcPing()).seqCount).toBe(i);
    expect(s.frame(tcPing()).seqCount).toBe(0);
  });

  it('decodes a HK SID 1 report and ignores trailing bytes (ICD §7.1)', () => {
    const data = Uint8Array.of(1, 1, 0, 0, 0, 0, 0, 42, 0, 3, 0, 1, 0, 2, 0, 1, 0, 4, 0, 0, 0xee, 0xee);
    const r = decodePacket(encodePacket({ type: 'TM', apid: 0x010, seqCount: 3, service: 3, subtype: 25, timeMs: 42000, data }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(decodeTm(r.packet)).toEqual({
      kind: 'hk', sid: 1, mode: 1, uptimeS: 42, tcAccepted: 3, tcRejected: 1, tcDiscarded: 2,
      linkCrcErrors: 1, eventsSent: 4, eventsDropped: 0,
      density: null, densStatus: null, densReadFailures: null, // M2 fields need 28 bytes
      ppuStatus: null, ppuFlags: null, ppuFaultCode: null, // M4 fields need 40 bytes
      thrustCmdUn: null, thrustMeasUn: null, ppuErrors: null,
      activeFaults: null, // M5 field needs 44 bytes
    });
    expect(describeTm(r.packet)).toContain('HK SAFE up 42 s');
  });

  it('builds a parameter get TC', () => {
    expect(Array.from(tcGetParams([1, 2]).data)).toEqual([2, 0, 1, 0, 2]);
  });
});
