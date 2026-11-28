/*
 * vleo-abep-sim firmware, milestone M0 ("first light").
 *
 * Prints a banner with the uptime on UART0 once per second. This file is
 * deliberately minimal; it is replaced by the layered app/services/drivers/hal
 * structure at M1, when UART0 becomes the binary TM/TC link.
 */
#include <stddef.h>
#include <stdint.h>

#include "hardware/gpio.h"
#include "hardware/uart.h"
#include "pico/time.h"

#ifndef FW_VERSION
#define FW_VERSION "unknown"
#endif

/* UART0 on the Pico's default pins: GP0 = TX, GP1 = RX. 115200 8N1. */
#define GROUND_UART uart0
#define GROUND_UART_TX_PIN 0u
#define GROUND_UART_RX_PIN 1u
#define GROUND_UART_BAUD 115200u

#define BANNER_PERIOD_MS 1000u

/*
 * Format an unsigned 32-bit value in decimal. Writes at most 11 bytes
 * (10 digits + NUL) into buf, which must hold at least 11 bytes.
 * Used instead of printf to keep newlib's formatted I/O out of the image.
 */
static void u32_to_dec(uint32_t value, char buf[static 11])
{
    char tmp[10];
    size_t n = 0u;

    do {
        tmp[n++] = (char)('0' + (value % 10u));
        value /= 10u;
    } while (value != 0u);

    for (size_t i = 0u; i < n; i++) {
        buf[i] = tmp[n - 1u - i];
    }
    buf[n] = '\0';
}

static void ground_uart_init(void)
{
    (void)uart_init(GROUND_UART, GROUND_UART_BAUD);
    gpio_set_function(GROUND_UART_TX_PIN, GPIO_FUNC_UART);
    gpio_set_function(GROUND_UART_RX_PIN, GPIO_FUNC_UART);
}

int main(void)
{
    ground_uart_init();
    uart_puts(GROUND_UART, "\r\nvleo-abep-sim fw " FW_VERSION " boot\r\n");

    uint32_t uptime_s = 0u;
    /*
     * Schedule on absolute time: each deadline is the previous one plus the
     * period, so the time spent printing does not accumulate as drift
     * (sleep_ms(1000) in a loop would run slightly slower than 1 Hz).
     */
    absolute_time_t next = delayed_by_ms(get_absolute_time(), BANNER_PERIOD_MS);

    for (;;) {
        sleep_until(next);
        next = delayed_by_ms(next, BANNER_PERIOD_MS);
        uptime_s++;

        char num[11];
        u32_to_dec(uptime_s, num);
        uart_puts(GROUND_UART, "vleo-abep-sim fw " FW_VERSION " | uptime ");
        uart_puts(GROUND_UART, num);
        uart_puts(GROUND_UART, " s\r\n");
    }
}
