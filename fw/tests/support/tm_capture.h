/*
 * Test helpers: decode the TM written to the fake UART, and feed TCs to obsw.
 * They use the firmware's own codec, which has its own unit and golden-vector
 * tests.
 */
#ifndef TM_CAPTURE_H
#define TM_CAPTURE_H

#include <stddef.h>
#include <stdint.h>

#include "services/packet.h"

#define CAP_MAX_TM 64u

typedef struct {
    pkt_t pkt;                 /* pkt.data points into buf */
    uint8_t buf[PKT_MAX_LEN];
} cap_tm_t;

/*
 * Decode every frame written to the fake UART since the last fake_uart_reset().
 * Fails the current test if a frame does not decode. Returns the TM count.
 */
size_t cap_decode_all(cap_tm_t *out, size_t max);

/* Number of captured TM with this service and subtype. */
size_t cap_count(const cap_tm_t *tms, size_t n, uint8_t service, uint8_t subtype);

/* Encode a TC (APID 0x010) and feed it byte by byte to obsw_rx_byte(). */
void feed_tc(uint16_t seq, uint8_t service, uint8_t subtype,
             const uint8_t *data, size_t len, uint32_t now_ms);

/* Feed raw bytes to obsw_rx_byte(). */
void feed_bytes(const uint8_t *bytes, size_t len, uint32_t now_ms);

#endif
