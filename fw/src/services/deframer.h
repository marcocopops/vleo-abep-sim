/*
 * Splits the received byte stream into COBS frames at each 0x00 delimiter
 * (docs/icd-tmtc.md §3, rules FR-1 and FR-3). It does not decode COBS.
 */
#ifndef SERVICES_DEFRAMER_H
#define SERVICES_DEFRAMER_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "services/cobs.h"
#include "services/packet.h"

/* Longest encoded frame accepted, delimiter excluded: 258 bytes (FR-2, FR-3). */
#define DEFRAMER_MAX_FRAME COBS_MAX_ENCODED_LEN(PKT_MAX_LEN)

typedef enum {
    DEFRAMER_NONE = 0,  /* byte consumed, nothing to report */
    DEFRAMER_FRAME,     /* a complete, non-empty frame is available */
    DEFRAMER_OVERFLOW,  /* frame too long: discarded until the next delimiter (FR-3) */
} deframer_event_t;

typedef struct {
    uint8_t buf[DEFRAMER_MAX_FRAME];
    size_t len;
    bool overflow;
} deframer_t;

void deframer_init(deframer_t *d);

/*
 * Push one received byte. On DEFRAMER_FRAME, *frame and *frame_len describe the
 * frame (delimiter removed); the data stays valid until the next push.
 * DEFRAMER_OVERFLOW is reported once per over-long frame.
 * Empty frames (consecutive delimiters) are ignored (FR-1).
 */
deframer_event_t deframer_push(deframer_t *d, uint8_t byte,
                               const uint8_t **frame, size_t *frame_len);

#endif
