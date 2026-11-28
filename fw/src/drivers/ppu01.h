/* PPU-01 thruster power processing unit driver (docs/devices/ppu01.md). */
#ifndef DRIVERS_PPU01_H
#define DRIVERS_PPU01_H

#include <stdint.h>

#define PPU01_ID             0xB1u

/* Highest setpoint that PPU-01 accepts, in uN (ppu01.md §4). */
#define PPU01_THRUST_MAX_UN  6000u

/* STATUS bits (ppu01.md §2.4). */
#define PPU01_FLAG_THRUSTING 0x01u
#define PPU01_FLAG_CMD_ERR   0x02u
#define PPU01_FLAG_TIMED_OUT 0x04u
#define PPU01_FLAG_FAULT     0x80u

/* Status codes of ppu01.md §5. They are sent in telemetry: never renumber them. */
typedef enum {
    PPU01_OK = 0,
    PPU01_NOT_READ = 1,
    PPU01_BAD_CRC = 2,
    PPU01_BAD_ID = 3,
    PPU01_FAULT = 4,
    PPU01_CMD_REJECTED = 5,
} ppu01_status_t;

typedef struct {
    uint8_t flags;       /* STATUS */
    uint8_t fault_code;
    uint16_t thrust_un;  /* MEAS, uN */
} ppu01_reply_t;

/*
 * Check the identifier. *id receives it, or 0 if the reply checksum is wrong.
 * Returns OK, BAD_CRC or BAD_ID.
 */
ppu01_status_t ppu01_init(uint8_t *id);

/*
 * Send a thrust setpoint (uN) and read the state back in the same frame. *reply is
 * written unless the result is PPU01_BAD_CRC. Returns OK, BAD_CRC, FAULT or
 * CMD_REJECTED. The setpoint is sent as it is: limiting it is the caller's job.
 */
ppu01_status_t ppu01_set_thrust(uint16_t thrust_un, ppu01_reply_t *reply);

#endif
