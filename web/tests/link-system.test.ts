// System tests: the real firmware (firmware.bin from `make fw`) running in rp2040js under
// Node, driven over UART0 by the TypeScript ground codec. Times are emulated time.
// Requirement IDs: docs/requirements.md; mapping: docs/verification.md.
//
// Note on timing: rp2040js transmits UART bytes instantly (no baud timing, see
// docs/emulator-support.md), while RX is paced at 115200 baud by Machine.uartRx(). So TM
// arrival times here exclude TX serialisation, which on a real Pico adds about 87 µs per
// byte (≈ 3 ms for a TM(1,1) + TM(17,2) pair).

import { beforeAll, describe, expect, it } from 'vitest';
import { cobsEncode } from '../src/link/cobs';
import { crc16 } from '../src/link/crc16';
import { encodePacket } from '../src/link/packet';
import { EVENT, MODE, PARAM, SVC, tcGetParams, tcPing, tcSetMode, tcSetParams } from '../src/link/tmtc';
import { Ground, loadFirmware, MS, S, type ReceivedTm } from './helpers/ground';

let firmware: Uint8Array;
beforeAll(() => {
  firmware = loadFirmware();
});

const PING_MAX_DELAY_NS = 100 * MS; // docs/requirements.md parameter table
const HK_PERIOD_NS = 1 * S;

const isAlive = (r: ReceivedTm) => r.tm.kind === 'alive';
const isReport = (r: ReceivedTm) => r.tm.kind === 'accept' || r.tm.kind === 'reject';

/** Boot and wait for the first housekeeping report. */
function booted(): Ground {
  const g = new Ground(firmware);
  expect(g.waitFor((r) => r.tm.kind === 'hk', 2 * S)).toBeDefined();
  return g;
}

/** A frame (with delimiter) around raw packet bytes. */
const frameOf = (pkt: Uint8Array) => Uint8Array.from([...cobsEncode(pkt), 0]);

const pingPacket = (apid = 0x010) =>
  encodePacket({ type: 'TC', apid, seqCount: 100, service: 17, subtype: 1, timeMs: 0, data: new Uint8Array() });

describe('ground link (firmware in rp2040js)', () => {
  it('REQ-LINK-001: firmware speaks only framed packets on UART0', () => {
    const g = new Ground(firmware);
    g.send(tcPing());
    g.runTo(5 * S);
    expect(g.badFrames).toEqual([]);
    expect(g.pendingBytes).toBe(0);
    expect(g.tms.length).toBeGreaterThanOrEqual(7); // BOOT, MODE_CHANGED, 5 HK, ping replies
    expect(g.tms.every((r) => r.packet.type === 'TM' && r.packet.apid === 0x010)).toBe(true);
  });

  it('REQ-MOD-001: boot event, then a first housekeeping report in SAFE', () => {
    const g = booted();
    const [boot, modeChanged, hk] = g.tms;
    expect(boot.tm).toMatchObject({ kind: 'event', id: EVENT.BOOT });
    if (boot.tm.kind === 'event') {
      expect(boot.tm.aux.length).toBe(17); // reset cause + 16-byte version
      expect(boot.tm.aux[0]).toBe(0); // reset cause: unknown at M1 (power-on only)
    }
    expect(modeChanged.tm).toMatchObject({ kind: 'event', id: EVENT.MODE_CHANGED });
    if (modeChanged.tm.kind === 'event') expect(Array.from(modeChanged.tm.aux)).toEqual([MODE.BOOT, MODE.SAFE, 2]);
    expect(hk.tm).toMatchObject({ kind: 'hk', mode: MODE.SAFE });
  });

  it('REQ-LINK-004: housekeeping every HK_PERIOD, with mode, uptime and counters', () => {
    const g = booted();
    g.run(0.5 * S);
    g.send(tcPing());
    g.send(tcPing());
    g.send({ service: 99, subtype: 1, data: new Uint8Array() }); // rejected
    g.sendRaw(frameOf(pingPacket(0x011))); // discarded (unknown APID)
    g.runTo(32 * S);

    const hks = g.hks();
    expect(hks.length).toBeGreaterThanOrEqual(31);
    for (let i = 1; i <= 30; i++) {
      const gap = hks[i].atNs - hks[i - 1].atNs;
      expect(gap).toBeGreaterThanOrEqual(0.9 * HK_PERIOD_NS);
      expect(gap).toBeLessThanOrEqual(1.1 * HK_PERIOD_NS);
    }
    const last = hks[hks.length - 1].tm;
    expect(last).toMatchObject({ mode: MODE.SAFE, tcAccepted: 2, tcRejected: 1, tcDiscarded: 1 });
    expect(last.uptimeS).toBe(Math.floor(hks[hks.length - 1].packet.timeMs / 1000));
    expect(last.uptimeS).toBeGreaterThanOrEqual(31);
  });

  it('REQ-LINK-003: ping answered within PING_MAX_DELAY', () => {
    const g = booted();
    let seed = 12345;
    const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    let worst = 0;
    for (let i = 0; i < 20; i++) {
      g.run(rand() * 250 * MS); // random phase relative to the 100 ms tick and to HK
      const since = g.tms.length;
      const { lastByteNs } = g.send(tcPing());
      const alive = g.waitFor(isAlive, 2 * PING_MAX_DELAY_NS, since);
      expect(alive, `ping ${i} answered`).toBeDefined();
      worst = Math.max(worst, (alive as ReceivedTm).atNs - lastByteNs);
    }
    console.info(`[ping] worst-case delay ${(worst / 1000).toFixed(1)} µs (limit 100 ms)`);
    expect(worst).toBeLessThan(PING_MAX_DELAY_NS);
  });

  it('REQ-LINK-005: TM sequence count starts at 0 and has no gaps', () => {
    const g = new Ground(firmware);
    for (let t = 1; t <= 10; t++) {
      g.runTo((t - 0.3) * S);
      g.send(tcPing());
      g.send(tcGetParams([PARAM.HK_PERIOD_MS]));
    }
    g.runTo(10 * S);
    const seqs = g.tms.map((r) => r.packet.seqCount);
    expect(seqs.length).toBeGreaterThan(40);
    expect(seqs).toEqual(seqs.map((_, i) => i));
  });

  it('REQ-LINK-002: corrupted frames get no reply and are counted', () => {
    const g = booted();
    const good = pingPacket();
    const badCrc = good.slice();
    badCrc[badCrc.length - 1] ^= 0x01;
    const badLen = good.slice();
    badLen[5] += 1;
    badLen.set([crc16(badLen.subarray(0, -2)) >> 8, crc16(badLen.subarray(0, -2)) & 0xff], badLen.length - 2);
    const cases: [string, Uint8Array][] = [
      ['bad COBS', Uint8Array.of(0x05, 0x18, 0x10, 0x00)],
      ['bad CRC', frameOf(badCrc)],
      ['bad length', frameOf(badLen)],
      ['unknown APID', frameOf(pingPacket(0x011))],
      ['oversize', Uint8Array.from([...new Array(300).fill(1), 0])],
    ];
    let discarded = g.hks().at(-1)?.tm.tcDiscarded ?? 0;
    for (const [name, bytes] of cases) {
      const since = g.tms.length;
      g.sendRaw(bytes);
      g.run(500 * MS);
      expect(g.tms.slice(since).filter(isReport), `${name}: no TM(1,x)`).toEqual([]);
      const hk = g.waitFor((r) => r.tm.kind === 'hk', 2 * S, since);
      expect(hk?.tm, name).toMatchObject({ tcDiscarded: discarded + 1 });
      discarded++;
      // The receiver resynchronised: a valid ping right after is answered.
      const s2 = g.tms.length;
      g.send(tcPing());
      expect(g.waitFor(isAlive, 100 * MS, s2), `${name}: resync`).toBeDefined();
    }
    expect(g.tms.some((r) => r.tm.kind === 'event' && r.tm.id === EVENT.LINK_ERRORS)).toBe(true);
  });

  it('REQ-LINK-006: every valid TC gets exactly one report with its sequence count', () => {
    const g = booted();
    const cases = [
      { body: tcPing(), code: 0 },
      { body: { service: 99, subtype: 1, data: new Uint8Array() }, code: 2 }, // BAD_SERVICE
      { body: { service: SVC.TEST, subtype: 7, data: new Uint8Array() }, code: 3 }, // BAD_SUBTYPE
      { body: { service: SVC.TEST, subtype: 1, data: Uint8Array.of(1) }, code: 4 }, // BAD_LENGTH
      { body: tcSetParams([{ id: PARAM.FW_BUILD_ID, value: 1 }]), code: 7 }, // NOT_ALLOWED
    ];
    for (const c of cases) {
      const since = g.tms.length;
      const { seqCount } = g.send(c.body);
      g.run(200 * MS);
      const reports = g.tms.slice(since).filter(isReport);
      expect(reports.length).toBe(1);
      const tm = reports[0].tm;
      expect(tm.kind === 'accept' || tm.kind === 'reject').toBe(true);
      if (tm.kind === 'accept' || tm.kind === 'reject') {
        expect(tm.tcSeqCount).toBe(seqCount);
        expect(tm.tcPacketId).toBe(0x1810);
      }
      if (c.code === 0) expect(tm.kind).toBe('accept');
      else expect(tm).toMatchObject({ kind: 'reject', code: c.code });
    }
  });

  it('REQ-MOD-002: NOMINAL only after an accepted mode TC', () => {
    const g = booted();
    g.runTo(10 * S);
    expect(g.hks().every((r) => r.tm.mode === MODE.SAFE)).toBe(true);
    const since = g.tms.length;
    g.send(tcSetMode(MODE.NOMINAL));
    g.run(1.5 * S);
    // Periodic HK may fall between the TC and its reply; check the order of the rest.
    const after = g.tms.slice(since).filter((r) => r.tm.kind !== 'hk');
    expect(after[0].tm.kind).toBe('accept');
    expect(after[1].tm).toMatchObject({ kind: 'event', id: EVENT.MODE_CHANGED });
    if (after[1].tm.kind === 'event') expect(Array.from(after[1].tm.aux)).toEqual([MODE.SAFE, MODE.NOMINAL, 0]);
    expect(g.hks().at(-1)?.tm.mode).toBe(MODE.NOMINAL);
  });

  it('REQ-MOD-004: forbidden mode TC rejected, mode unchanged', () => {
    const g = booted();
    for (const mode of [MODE.BOOT, MODE.LOW_POWER, 7]) {
      const since = g.tms.length;
      g.send(tcSetMode(mode));
      g.run(1.2 * S);
      const after = g.tms.slice(since);
      expect(after.filter(isReport).map((r) => r.tm)).toMatchObject([{ kind: 'reject', code: 6, failData: mode }]);
      expect(after.some((r) => r.tm.kind === 'event')).toBe(false);
      expect(g.hks().at(-1)?.tm.mode).toBe(MODE.SAFE);
    }
  });

  it('ICD §8.2: HK period parameter changes the housekeeping rate', () => {
    const g = booted();
    g.send(tcSetParams([{ id: PARAM.HK_PERIOD_MS, value: 500 }]));
    g.run(3 * S);
    const hks = g.hks().slice(-4);
    for (let i = 1; i < hks.length; i++) {
      expect(Math.abs(hks[i].atNs - hks[i - 1].atNs - 500 * MS)).toBeLessThan(50 * MS);
    }
  });
});
