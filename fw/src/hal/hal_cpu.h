/* CPU control: interrupt masking and sleep. */
#ifndef HAL_CPU_H
#define HAL_CPU_H

#include <stdint.h>

/* Mask interrupts (PRIMASK = 1). Returns the previous state for hal_cpu_irq_restore. */
uint32_t hal_cpu_irq_save(void);
void hal_cpu_irq_restore(uint32_t state);

/*
 * Wait For Interrupt. Call it with interrupts masked: a pending interrupt still
 * wakes the core, and the handler runs once interrupts are restored, so a byte
 * or tick that arrives between the "nothing to do" check and WFI is not missed.
 */
void hal_cpu_wfi(void);

#endif
