#include "services/deframer.h"

void deframer_init(deframer_t *d)
{
    d->len = 0u;
    d->overflow = false;
}

deframer_event_t deframer_push(deframer_t *d, uint8_t byte,
                               const uint8_t **frame, size_t *frame_len)
{
    if (byte == 0u) {
        const size_t len = d->len;
        const bool was_overflow = d->overflow;
        d->len = 0u;
        d->overflow = false;
        if (was_overflow || (len == 0u)) {
            return DEFRAMER_NONE; /* end of a discarded frame, or empty frame (FR-1) */
        }
        *frame = d->buf;
        *frame_len = len;
        return DEFRAMER_FRAME;
    }

    if (d->overflow) {
        return DEFRAMER_NONE;
    }
    if (d->len >= DEFRAMER_MAX_FRAME) {
        d->overflow = true;
        return DEFRAMER_OVERFLOW;
    }
    d->buf[d->len++] = byte;
    return DEFRAMER_NONE;
}
