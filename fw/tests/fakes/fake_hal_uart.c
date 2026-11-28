#include "fake_hal_uart.h"

#include <string.h>

#include "hal/hal_uart.h"

static uint8_t s_tx[FAKE_UART_TX_CAP];
static size_t s_tx_len;
static size_t s_writes;
static bool s_full;

void fake_uart_reset(void)
{
    s_tx_len = 0u;
    s_writes = 0u;
    s_full = false;
}

void fake_uart_set_full(bool full)
{
    s_full = full;
}

const uint8_t *fake_uart_tx(size_t *len)
{
    *len = s_tx_len;
    return s_tx;
}

size_t fake_uart_write_count(void)
{
    return s_writes;
}

void hal_uart_init(void)
{
    fake_uart_reset();
}

bool hal_uart_read_byte(uint8_t *byte)
{
    (void)byte;
    return false;
}

bool hal_uart_rx_pending(void)
{
    return false;
}

bool hal_uart_write(const uint8_t *data, size_t len)
{
    if (s_full || (len > (FAKE_UART_TX_CAP - s_tx_len))) {
        return false;
    }
    memcpy(&s_tx[s_tx_len], data, len);
    s_tx_len += len;
    s_writes++;
    return true;
}
