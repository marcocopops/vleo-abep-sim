/*
 * Ground link UART (UART0, GP0 TX / GP1 RX, 115200 8N1), interrupt driven.
 * Only standard types in this header, so app/ can be built on the host with a
 * fake implementation (fw/tests/fakes/fake_hal_uart.c).
 */
#ifndef HAL_UART_H
#define HAL_UART_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

void hal_uart_init(void);

/* Take one received byte from the RX ring. Returns false if none. */
bool hal_uart_read_byte(uint8_t *byte);

/* True if received bytes are waiting (safe to call with interrupts masked). */
bool hal_uart_rx_pending(void);

/*
 * Queue bytes for transmission. All or nothing: returns false and queues
 * nothing if the TX ring cannot take all of them (a frame is never cut).
 */
bool hal_uart_write(const uint8_t *data, size_t len);

#endif
