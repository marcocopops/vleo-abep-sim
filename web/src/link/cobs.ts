// COBS framing (docs/icd-tmtc.md §3). Mirror of fw/src/services/cobs.c, step by step,
// so both sides return the same error for the same input (REQ-QUA-004).

export type CobsError = 'empty' | 'zero_byte' | 'truncated' | 'too_long';

export type CobsResult = { ok: true; data: Uint8Array } | { ok: false; error: CobsError };

/** Upper bound of the encoded size of n bytes (no delimiter). */
export const cobsMaxEncodedLen = (n: number): number => n + Math.floor(n / 254) + 1;

/** Canonical COBS: no trailing 0x01 when the input ends on a full 254-byte block. */
export function cobsEncode(input: Uint8Array): Uint8Array {
  const out = new Uint8Array(cobsMaxEncodedLen(input.length));
  let codeIdx = 0;
  let o = 1;
  let code = 1;
  let endedOnFullBlock = false;

  for (const b of input) {
    endedOnFullBlock = false;
    if (b !== 0) {
      out[o++] = b;
      code++;
      if (code !== 0xff) continue;
      endedOnFullBlock = true;
    }
    out[codeIdx] = code;
    codeIdx = o++;
    code = 1;
  }
  if (endedOnFullBlock) return out.slice(0, codeIdx);
  out[codeIdx] = code;
  return out.slice(0, o);
}

/** Decode (no delimiter). `maxLen` caps the decoded size: beyond it, 'too_long'. */
export function cobsDecode(input: Uint8Array, maxLen = Number.POSITIVE_INFINITY): CobsResult {
  if (input.length === 0) return { ok: false, error: 'empty' };
  const out: number[] = [];
  let i = 0;
  while (i < input.length) {
    const code = input[i++];
    if (code === 0) return { ok: false, error: 'zero_byte' };
    for (let k = 1; k < code; k++) {
      if (i >= input.length) return { ok: false, error: 'truncated' };
      const b = input[i++];
      if (b === 0) return { ok: false, error: 'zero_byte' };
      if (out.length >= maxLen) return { ok: false, error: 'too_long' };
      out.push(b);
    }
    if (code !== 0xff && i < input.length) {
      if (out.length >= maxLen) return { ok: false, error: 'too_long' };
      out.push(0);
    }
  }
  return { ok: true, data: Uint8Array.from(out) };
}
