/*
 * FDIR: fault detection, isolation and recovery (REQ-FDIR-001..006). It decides when a
 * fault starts and ends, raises its events and switches to SAFE. It never leaves SAFE:
 * that takes a TC (REQ-MOD-002).
 */
#ifndef APP_FDIR_H
#define APP_FDIR_H

#include <stdint.h>

#include "app/dens_mon.h"
#include "app/ppu_mon.h"

/* FAULT_CLEAR_LIMIT: consecutive good cycles that end a fault. */
#define FDIR_CLEAR_LIMIT         10u
/* SHORTFALL_RATIO (%) and SHORTFALL_LIMIT (cycles). */
#define FDIR_SHORTFALL_PERCENT   90u
#define FDIR_SHORTFALL_LIMIT     10u

void fdir_init(void);

/*
 * Check the sensor. Call it once per scheduler tick, after a dens_mon_tick() that made
 * a read and before the control law, so that a fault gives a zero command in the same cycle.
 */
void fdir_check_sensor(const dens_mon_state_t *dens);

/*
 * Check for a PPU-01 fault, a lost link and a thrust shortfall. Call it once per scheduler tick,
 * after a ppu_mon_tick() that made an exchange.
 */
void fdir_check_ppu(const ppu_mon_state_t *ppu);

/* Active faults: FAULT_BIT_x (ICD §7.4). */
uint8_t fdir_active(void);

#endif
