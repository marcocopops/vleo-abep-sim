/* Host fake of hal/hal_uart.h: captures transmitted bytes. */
#ifndef FAKE_HAL_UART_H
#define FAKE_HAL_UART_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define FAKE_UART_TX_CAP (256u * 1024u)

void fake_uart_reset(void);

/* While true, hal_uart_write() refuses every write (TX queue full). */
void fake_uart_set_full(bool full);

/* All bytes written since the last reset. */
const uint8_t *fake_uart_tx(size_t *len);

/* Number of hal_uart_write() calls accepted since the last reset. */
size_t fake_uart_write_count(void);

#endif
