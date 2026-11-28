// CRC-16/CCITT-FALSE (docs/icd-tmtc.md §4.3). Mirror of fw/src/services/crc16.c.
// Width 16, polynomial 0x1021, init 0xFFFF, no reflection, final XOR 0.
// Check value: crc16("123456789") === 0x29b1.

export const CRC16_INIT = 0xffff;
const POLY = 0x1021;

export function crc16Update(crc: number, data: Uint8Array): number {
  let c = crc & 0xffff;
  for (const byte of data) {
    c ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) {
      c = c & 0x8000 ? ((c << 1) ^ POLY) & 0xffff : (c << 1) & 0xffff;
    }
  }
  return c;
}

export function crc16(data: Uint8Array): number {
  return crc16Update(CRC16_INIT, data);
}
