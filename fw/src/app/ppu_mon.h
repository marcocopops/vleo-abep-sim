/*
 * PPU monitor: the PPU-01 boot check (REQ-PPU-002) and the periodic exchange
 * (REQ-PPU-001), with the values reported in housekeeping (ICD §7.2).
 */
#ifndef APP_PPU_MON_H
#define APP_PPU_MON_H

#include <stdbool.h>
#include <stdint.h>

#include "drivers/ppu01.h"

typedef struct {
    ppu01_status_t status;   /* latest check or exchange */
    ppu01_reply_t reply;     /* last valid reply; all 0 if none since boot */
    uint16_t thrust_cmd_un;  /* latest command; 0 if the boot check failed */
    uint16_t errors;         /* exchanges with a status other than OK, saturating */
} ppu_mon_state_t;

/*
 * Boot check: identify PPU-01. On failure, raises PPU_INIT_FAILED and returns
 * false; ppu_mon_tick() then sends nothing until the next reset. On success the
 * status is NOT_READ until the first exchange.
 */
bool ppu_mon_init(void);

/*
 * Send a thrust command (uN) and read the state, once per scheduler tick. Returns
 * false if nothing was sent, because the boot check failed.
 */
bool ppu_mon_tick(uint16_t thrust_un);

const ppu_mon_state_t *ppu_mon_state(void);

#endif
