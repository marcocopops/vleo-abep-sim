/*
 * Time base on the RP2040 64-bit microsecond timer (Pico SDK pico_time).
 *
 * The scheduler tick is a repeating timer on a hardware alarm. A negative delay
 * makes it fixed-rate: "if <0 then this is the negative of the time between the
 * starts of the callbacks" (pico/time.h, add_repeating_timer_ms), so the tick
 * does not drift by the callback duration.
 */
#include "hal/hal_time.h"

#include <stddef.h>

#include "hardware/sync.h"
#include "pico/time.h"

static repeating_timer_t s_tick_timer;
/* Written by the timer callback (interrupt context), read by the main loop. */
static volatile uint32_t s_ticks;

static bool on_tick(repeating_timer_t *timer)
{
    (void)timer;
    s_ticks++;
    return true; /* keep repeating */
}

uint32_t hal_time_ms(void)
{
    return to_ms_since_boot(get_absolute_time());
}

void hal_time_start_tick(uint32_t period_ms)
{
    s_ticks = 0u;
    (void)add_repeating_timer_ms(-(int32_t)period_ms, on_tick, NULL, &s_tick_timer);
}

uint32_t hal_time_take_ticks(void)
{
    /* Read and clear as one step: a tick between the two would otherwise be lost. */
    const uint32_t irq_state = save_and_disable_interrupts();
    const uint32_t n = s_ticks;
    s_ticks = 0u;
    restore_interrupts(irq_state);
    return n;
}

bool hal_time_tick_pending(void)
{
    return s_ticks != 0u;
}
