/*
 * COBS encoder and decoder.
 *
 * The input is cut into blocks at every 0x00. Each block becomes one "code"
 * byte (1 + number of data bytes) followed by its non-zero data bytes; the
 * 0x00 that ended the block is implied by the code. A block that reaches 254
 * data bytes is closed with code 0xFF, which means "254 bytes, no implied zero".
 *
 * Example: 11 22 00 33  ->  03 11 22 02 33
 */
#include "services/cobs.h"

#include <stdbool.h>

cobs_status_t cobs_encode(const uint8_t *in, size_t in_len,
                          uint8_t *out, size_t out_cap, size_t *out_len)
{
    size_t code_idx = 0u; /* where the code byte of the current block goes */
    size_t o = 1u;        /* where the next data byte goes */
    uint8_t code = 1u;    /* 1 + data bytes in the current block */
    bool ended_on_full_block = false;

    for (size_t i = 0u; i < in_len; i++) {
        ended_on_full_block = false;
        if (in[i] != 0u) {
            if (o >= out_cap) {
                return COBS_ERR_OUTPUT_TOO_SMALL;
            }
            out[o++] = in[i];
            code++;
            if (code != 0xFFu) {
                continue;
            }
            ended_on_full_block = true;
        }
        /* Close the block: a zero byte was read, or the block holds 254 bytes. */
        if (code_idx >= out_cap) {
            return COBS_ERR_OUTPUT_TOO_SMALL;
        }
        out[code_idx] = code;
        code_idx = o++;
        code = 1u;
    }

    if (ended_on_full_block) {
        /* Canonical form: drop the code slot reserved for an empty last block. */
        *out_len = code_idx;
    } else {
        if (code_idx >= out_cap) {
            return COBS_ERR_OUTPUT_TOO_SMALL;
        }
        out[code_idx] = code;
        *out_len = o;
    }
    return COBS_OK;
}

cobs_status_t cobs_decode(const uint8_t *in, size_t in_len,
                          uint8_t *out, size_t out_cap, size_t *out_len)
{
    size_t i = 0u;
    size_t o = 0u;

    if (in_len == 0u) {
        return COBS_ERR_EMPTY;
    }
    while (i < in_len) {
        const uint8_t code = in[i++];
        if (code == 0u) {
            return COBS_ERR_ZERO_BYTE;
        }
        for (uint8_t k = 1u; k < code; k++) {
            if (i >= in_len) {
                return COBS_ERR_TRUNCATED;
            }
            const uint8_t b = in[i++];
            if (b == 0u) {
                return COBS_ERR_ZERO_BYTE;
            }
            if (o >= out_cap) {
                return COBS_ERR_OUTPUT_TOO_SMALL;
            }
            out[o++] = b;
        }
        /* Implied zero after the block, except after a full block or at the end. */
        if ((code != 0xFFu) && (i < in_len)) {
            if (o >= out_cap) {
                return COBS_ERR_OUTPUT_TOO_SMALL;
            }
            out[o++] = 0u;
        }
    }
    *out_len = o;
    return COBS_OK;
}
