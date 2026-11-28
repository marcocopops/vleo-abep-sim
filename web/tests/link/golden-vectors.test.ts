// Golden vectors (docs/icd-tmtc.md §12, REQ-QUA-004): the TypeScript codec against
// shared/vectors/. The C twin is fw/tests/unit/test_golden_vectors.c.
//
// One test per vector, generated from the files (no list kept here, GV-3). The IDs
// checked are written to build/vectors-ts.txt for `make vectors-check`. An unknown
// kind or field fails, so a new kind of vector cannot be skipped silently.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { cobsDecode, cobsEncode } from '../../src/link/cobs';
import { crc16 } from '../../src/link/crc16';
import { Deframer } from '../../src/link/deframer';
import { decodeFrame, encodeFrame, encodePacket, type Packet } from '../../src/link/packet';

const VECTORS_DIR = fileURLToPath(new URL('../../../shared/vectors/', import.meta.url));
const IDS_OUT = fileURLToPath(new URL('../../../build/vectors-ts.txt', import.meta.url));

type Vector = Record<string, unknown> & { id: string; kind: string };

const FIELDS: Record<string, string[]> = {
  crc: ['id', 'kind', 'source', 'input', 'crc'],
  cobs: ['id', 'kind', 'source', 'decoded', 'encoded'],
  cobs_error: ['id', 'kind', 'source', 'encoded', 'error'],
  packet: ['id', 'kind', 'source', 'fields', 'packet', 'frame'],
  frame_error: ['id', 'kind', 'source', 'frame', 'accept_apid', 'error'],
  stream: ['id', 'kind', 'source', 'input', 'events'],
};

const bytes = (hex: unknown): Uint8Array => {
  if (typeof hex !== 'string' || !/^([0-9A-F]{2})*$/.test(hex)) throw new Error(`bad hex: ${String(hex)}`);
  return Uint8Array.from(hex.match(/../g) ?? [], (b) => parseInt(b, 16));
};
const list = (b: Uint8Array) => Array.from(b);

const vectors: Vector[] = readdirSync(VECTORS_DIR)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .flatMap((f) => (JSON.parse(readFileSync(VECTORS_DIR + f, 'utf8')) as { vectors: Vector[] }).vectors);

const checked: string[] = [];

function check(v: Vector): void {
  const allowed = FIELDS[v.kind];
  expect(allowed, `unknown kind "${v.kind}"`).toBeDefined();
  for (const k of Object.keys(v)) expect(allowed, `unknown field "${k}"`).toContain(k);

  switch (v.kind) {
    case 'crc':
      expect(crc16(bytes(v.input))).toBe(parseInt(v.crc as string, 16));
      break;
    case 'cobs': {
      expect(list(cobsEncode(bytes(v.decoded)))).toEqual(list(bytes(v.encoded)));
      const d = cobsDecode(bytes(v.encoded));
      expect(d.ok && list(d.data)).toEqual(list(bytes(v.decoded)));
      break;
    }
    case 'cobs_error':
      expect(cobsDecode(bytes(v.encoded))).toEqual({ ok: false, error: v.error });
      break;
    case 'packet': {
      const f = v.fields as Record<string, unknown>;
      for (const k of Object.keys(f)) {
        expect(['type', 'apid', 'seq_count', 'service', 'subtype', 'time_ms', 'data']).toContain(k);
      }
      const p: Packet = {
        type: f.type as 'TM' | 'TC',
        apid: f.apid as number,
        seqCount: f.seq_count as number,
        service: f.service as number,
        subtype: f.subtype as number,
        timeMs: (f.time_ms as number | undefined) ?? 0,
        data: bytes(f.data),
      };
      expect(list(encodePacket(p))).toEqual(list(bytes(v.packet)));
      const frame = bytes(v.frame);
      expect(list(encodeFrame(p))).toEqual(list(frame));
      const r = decodeFrame(frame.subarray(0, -1), p.apid);
      expect(r.ok).toBe(true);
      if (r.ok) {
        const q = r.packet;
        const back = { type: q.type, apid: q.apid, seqCount: q.seqCount, service: q.service,
                       subtype: q.subtype, timeMs: q.timeMs, data: list(q.data) };
        expect(back).toEqual({ ...p, data: list(p.data) });
      }
      break;
    }
    case 'frame_error':
      expect(decodeFrame(bytes(v.frame), v.accept_apid as number)).toEqual({ ok: false, error: v.error });
      break;
    case 'stream': {
      const d = new Deframer();
      const events: unknown[] = [];
      for (const b of bytes(v.input)) {
        const e = d.push(b);
        if (e.kind === 'frame') events.push({ frame: list(e.frame) });
        else if (e.kind === 'overflow') events.push({ overflow: true });
      }
      const expected = (v.events as Record<string, unknown>[]).map((e) => {
        for (const k of Object.keys(e)) expect(['frame', 'overflow']).toContain(k);
        return e.overflow === true ? { overflow: true } : { frame: list(bytes(e.frame)) };
      });
      expect(events).toEqual(expected);
      break;
    }
  }
  checked.push(v.id);
}

describe('golden vectors (shared/vectors)', () => {
  it('found vector files', () => {
    expect(vectors.length).toBeGreaterThan(0);
  });
  for (const v of vectors) {
    it(`REQ-QUA-004: ${v.id}`, () => check(v));
  }
  afterAll(() => {
    mkdirSync(fileURLToPath(new URL('../../../build/', import.meta.url)), { recursive: true });
    writeFileSync(IDS_OUT, checked.map((id) => `${id}\n`).join(''));
  });
});
