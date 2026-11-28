/*
 * Single-producer / single-consumer byte ring buffer, used between the UART
 * interrupt handler and the main loop (hal/hal_uart.c).
 *
 * Why it is safe without disabling interrupts (on one core):
 * - the producer only writes `head`, the consumer only writes `tail`;
 * - each index is one 32-bit word, read and written in a single access;
 * - the producer stores the byte BEFORE advancing `head`, and the consumer
 *   reads the byte BEFORE advancing `tail`.
 * `volatile` makes the compiler re-read the index written by the other side on
 * every access instead of caching it in a register. The C standard only orders
 * volatile accesses among themselves, so the storage is volatile too: otherwise
 * the compiler could move the plain byte store after the `head` update.
 * (One core, no cache: compiler ordering is all that is needed; a multi-core
 * design would also need memory barriers.)
 * The indices run freely and wrap at 2^32; the capacity is a power of two so
 * `index & mask` stays correct across the wrap.
 */
#ifndef SERVICES_RINGBUF_H
#define SERVICES_RINGBUF_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef struct {
    volatile uint8_t *buf;
    uint32_t mask;           /* capacity - 1, capacity a power of two */
    volatile uint32_t head;  /* written by the producer only */
    volatile uint32_t tail;  /* written by the consumer only */
} ringbuf_t;

/* storage must hold `capacity` bytes; capacity must be a power of two >= 2. */
void ringbuf_init(ringbuf_t *rb, uint8_t *storage, uint32_t capacity);

uint32_t ringbuf_used(const ringbuf_t *rb);
uint32_t ringbuf_free(const ringbuf_t *rb);

/* Producer side. Returns false (and stores nothing) if the ring is full. */
bool ringbuf_put(ringbuf_t *rb, uint8_t byte);

/* Consumer side. Returns false if the ring is empty. */
bool ringbuf_get(ringbuf_t *rb, uint8_t *byte);

#endif
