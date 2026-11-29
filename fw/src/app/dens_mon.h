/*
 * Density monitor: the DENS-01 boot check (REQ-SENS-002), the periodic read
 * (REQ-SENS-001) and the stuck-value check (REQ-FDIR-002), with the values reported in
 * housekeeping (ICD §7.2).
 */
#ifndef APP_DENS_MON_H
#define APP_DENS_MON_H

#include <stdbool.h>
#include <stdint.h>

#include "drivers/dens01.h"

typedef struct {
    uint32_t density;        /* last valid value, pg/m3; 0 if none since boot */
    dens01_status_t status;  /* latest check or read */
    uint16_t read_failures;  /* periodic reads without a valid value, saturating */
} dens_mon_state_t;

/*
 * Boot check: identify DENS-01 and start it. On failure, raises
 * DENS_INIT_FAILED and returns false; dens_mon_tick() then does nothing until
 * the next reset. On success the status is NOT_READY until the first read.
 */
bool dens_mon_init(void);

/*
 * Periodic read, once per scheduler tick (CTRL_PERIOD). Returns false if no read was
 * made, because the boot check failed.
 */
bool dens_mon_tick(void);

const dens_mon_state_t *dens_mon_state(void);

#endif
