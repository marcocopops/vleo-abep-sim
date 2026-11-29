/*
 * On-board software top level: everything the main loop calls. Hardware-free,
 * so the whole application can be driven from host unit tests.
 */
#ifndef APP_OBSW_H
#define APP_OBSW_H

#include <stdint.h>

#define OBSW_TICK_MS 100u   /* scheduler tick, CTRL_PERIOD in docs/requirements.md */
#define OBSW_VERSION_LEN 16u

typedef struct {
    const char *fw_version;  /* git describe; truncated to OBSW_VERSION_LEN in BOOT */
    uint32_t fw_build_id;    /* first 8 hex digits of the commit, 0 if unknown */
    uint8_t reset_cause;     /* 0 = unknown (M1) */
} obsw_config_t;

/*
 * Initialise, emit BOOT, check DENS-01 and PPU-01, enter SAFE and send the first
 * housekeeping report. The HAL must be initialised first.
 */
void obsw_init(const obsw_config_t *cfg, uint32_t now_ms);

/* Feed one byte received on the ground link. */
void obsw_rx_byte(uint8_t byte, uint32_t now_ms);

/*
 * Scheduler tick, every OBSW_TICK_MS: read the sensor, compute and send the thrust
 * command, with a fault check after each device, then send HK if due.
 */
void obsw_tick(uint32_t now_ms);

#endif
