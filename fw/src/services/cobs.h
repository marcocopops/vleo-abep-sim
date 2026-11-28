/*
 * COBS (Consistent Overhead Byte Stuffing), the framing of the ground link
 * (docs/icd-tmtc.md §3). Algorithm: S. Cheshire, M. Baker, "Consistent
 * Overhead Byte Stuffing", IEEE/ACM Trans. on Networking 7(2), 1999.
 *
 * The encoded data never contains 0x00, so 0x00 can delimit frames. The
 * delimiter itself is NOT added or removed here (see packet.h, deframer.h).
 */
#ifndef SERVICES_COBS_H
#define SERVICES_COBS_H

#include <stddef.h>
#include <stdint.h>

/* Upper bound of the encoded size of n input bytes (no delimiter). */
#define COBS_MAX_ENCODED_LEN(n) ((n) + ((n) / 254u) + 1u)

typedef enum {
    COBS_OK = 0,
    COBS_ERR_EMPTY,          /* decode: no input (the shortest valid encoding is 0x01) */
    COBS_ERR_ZERO_BYTE,      /* decode: 0x00 inside the encoded data */
    COBS_ERR_TRUNCATED,      /* decode: a code byte points past the end of the input */
    COBS_ERR_OUTPUT_TOO_SMALL,
} cobs_status_t;

/*
 * Encode in[0..in_len) into out. Canonical form: when the input ends exactly
 * after a block of 254 non-zero bytes, no extra 0x01 code byte is appended.
 */
cobs_status_t cobs_encode(const uint8_t *in, size_t in_len,
                          uint8_t *out, size_t out_cap, size_t *out_len);

/* Decode in[0..in_len) (no delimiter) into out. */
cobs_status_t cobs_decode(const uint8_t *in, size_t in_len,
                          uint8_t *out, size_t out_cap, size_t *out_len);

#endif
