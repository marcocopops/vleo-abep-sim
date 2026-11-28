#include "services/ringbuf.h"

void ringbuf_init(ringbuf_t *rb, uint8_t *storage, uint32_t capacity)
{
    rb->buf = storage;
    rb->mask = capacity - 1u;
    rb->head = 0u;
    rb->tail = 0u;
}

uint32_t ringbuf_used(const ringbuf_t *rb)
{
    return rb->head - rb->tail; /* unsigned arithmetic: correct across the wrap */
}

uint32_t ringbuf_free(const ringbuf_t *rb)
{
    return (rb->mask + 1u) - ringbuf_used(rb);
}

bool ringbuf_put(ringbuf_t *rb, uint8_t byte)
{
    const uint32_t head = rb->head;
    if ((head - rb->tail) > rb->mask) {
        return false;
    }
    rb->buf[head & rb->mask] = byte;
    rb->head = head + 1u;
    return true;
}

bool ringbuf_get(ringbuf_t *rb, uint8_t *byte)
{
    const uint32_t tail = rb->tail;
    if (rb->head == tail) {
        return false;
    }
    *byte = rb->buf[tail & rb->mask];
    rb->tail = tail + 1u;
    return true;
}
