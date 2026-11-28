#include "hal/hal_cpu.h"

#include "hardware/sync.h"

uint32_t hal_cpu_irq_save(void)
{
    return save_and_disable_interrupts();
}

void hal_cpu_irq_restore(uint32_t state)
{
    restore_interrupts(state);
}

void hal_cpu_wfi(void)
{
    __wfi();
}
