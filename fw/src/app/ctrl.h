/*
 * Control law v1: drag compensation (REQ-CTL-001..003, REQ-MOD-003). Feedforward
 * only: it cancels the drag estimated from the measured density, and does not
 * correct the altitude (docs/physics.md §8).
 */
#ifndef APP_CTRL_H
#define APP_CTRL_H

#include <stdint.h>

#include "app/dens_mon.h"
#include "app/mode.h"
#include "drivers/ppu01.h"

/*
 * Drag per unit of density, in pN per pg/m3, with the circular speed at 200 km. If
 * the satellite or the start altitude change in web/src/physics/config.ts, this must
 * change too. Derivation: docs/physics.md §8.
 */
#define CTRL_DRAG_PN_PER_PG     13345u

#define CTRL_THRUST_MAX_UN      PPU01_THRUST_MAX_UN

/* pg/m3. Below it there is too little air for the thruster (dens01.md §4). */
#define CTRL_DENSITY_MIN        20000u
/* 110 % of it: where the INSUFFICIENT_INTAKE condition ends (REQ-CTL-003). */
#define CTRL_DENSITY_REARM      22000u

void ctrl_init(void);

/*
 * Compute the thrust command (uN) for this cycle. Call it once per scheduler tick,
 * after dens_mon_tick(), so that the status OK means a reading from this cycle.
 * Raises INSUFFICIENT_INTAKE when that condition begins.
 */
uint16_t ctrl_step(obsw_mode_t mode, const dens_mon_state_t *dens);

/*
 * Tell the control law the mode after a TC. Without this, leaving NOMINAL and
 * returning to it between two ticks would go unnoticed.
 */
void ctrl_note_mode(obsw_mode_t mode);

#endif
