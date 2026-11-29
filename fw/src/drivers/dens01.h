/* DENS-01 intake density sensor driver (docs/devices/dens01.md). */
#ifndef DRIVERS_DENS01_H
#define DRIVERS_DENS01_H

#include <stdint.h>

#define DENS01_I2C_ADDR   0x2Au
#define DENS01_ID         0xD1u

/* Valid range, limits included, in pg/m3 (dens01.md §4). */
#define DENS01_VALID_MIN  1000u
#define DENS01_VALID_MAX  10000000u

/* Status codes of dens01.md §5. They are sent in telemetry: never renumber them. */
typedef enum {
    DENS01_OK = 0,
    DENS01_NOT_READY = 1,
    DENS01_NACK = 2,
    DENS01_TIMEOUT = 3,
    DENS01_BAD_ID = 4,
    DENS01_FAULT = 5,
    DENS01_OUT_OF_RANGE = 6,
    DENS01_STUCK = 7, /* set by app/dens_mon, never by this driver: it needs history */
} dens01_status_t;

/*
 * Check the identifier, then start measuring. Nothing is written to a device
 * with the wrong identifier. *id receives the identifier read, or 0 if none was.
 * Returns OK, NACK, TIMEOUT or BAD_ID.
 */
dens01_status_t dens01_init(uint8_t *id);

/*
 * Read the latest sample in one burst. *density (pg/m3) is written only when
 * the result is DENS01_OK.
 */
dens01_status_t dens01_read(uint32_t *density);

#endif
