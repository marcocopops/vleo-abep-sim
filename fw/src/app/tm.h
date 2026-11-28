/* TM sender: builds TM packets on APID 0x010, frames them and queues them on UART0. */
#ifndef APP_TM_H
#define APP_TM_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

void tm_init(void);

/*
 * Send one TM. The sequence count goes up by one per TM actually queued, and
 * wraps from 0x3FFF to 0 (REQ-LINK-005). Returns false if the TX queue is full
 * (the TM is lost and the count does not move, so the ground sees no gap
 * that did not happen).
 */
bool tm_send(uint8_t service, uint8_t subtype, const uint8_t *data, size_t len, uint32_t now_ms);

/* Sequence count the next TM will carry. */
uint16_t tm_next_seq_count(void);

#endif
