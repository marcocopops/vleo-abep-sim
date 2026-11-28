/* Time base: millisecond clock and the scheduler tick (hardware timer alarm). */
#ifndef HAL_TIME_H
#define HAL_TIME_H

#include <stdbool.h>
#include <stdint.h>

/* Milliseconds since boot (wraps after ~49.7 days). */
uint32_t hal_time_ms(void);

/* Start a fixed-rate tick of period_ms, raised from the timer interrupt. */
void hal_time_start_tick(uint32_t period_ms);

/* Number of ticks raised since the last call (normally 0 or 1). */
uint32_t hal_time_take_ticks(void);

/* True if a tick is pending (safe to call with interrupts masked). */
bool hal_time_tick_pending(void);

#endif
