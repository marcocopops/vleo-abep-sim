/*
 * vleo-abep-sim firmware entry point: hardware init and the main loop.
 *
 * Cooperative scheduling: the UART and timer interrupts only move bytes and
 * count ticks; all the work happens here, in thread mode, so app/ code never
 * runs concurrently with itself.
 */
#include <stdbool.h>
#include <stdint.h>

#include "app/obsw.h"
#include "hal/hal_cpu.h"
#include "hal/hal_i2c.h"
#include "hal/hal_spi.h"
#include "hal/hal_time.h"
#include "hal/hal_uart.h"

#ifndef FW_VERSION
#define FW_VERSION "unknown"
#endif
#ifndef FW_BUILD_ID
#define FW_BUILD_ID 0u
#endif

int main(void)
{
    static const obsw_config_t cfg = {
        .fw_version = FW_VERSION,
        .fw_build_id = FW_BUILD_ID,
        .reset_cause = 0u, /* unknown until M9 */
    };

    hal_uart_init();
    hal_i2c_init();
    hal_spi_init();
    hal_time_start_tick(OBSW_TICK_MS);
    obsw_init(&cfg, hal_time_ms());

    for (;;) {
        uint8_t byte;
        while (hal_uart_read_byte(&byte)) {
            obsw_rx_byte(byte, hal_time_ms());
        }
        for (uint32_t n = hal_time_take_ticks(); n > 0u; n--) {
            obsw_tick(hal_time_ms());
        }

        /*
         * Sleep until the next interrupt. Interrupts are masked around the check
         * so that one arriving after it cannot be missed: a pending interrupt
         * still ends WFI, and its handler runs when the mask is restored.
         */
        const uint32_t irq_state = hal_cpu_irq_save();
        if (!hal_uart_rx_pending() && !hal_time_tick_pending()) {
            hal_cpu_wfi();
        }
        hal_cpu_irq_restore(irq_state);
    }
}
