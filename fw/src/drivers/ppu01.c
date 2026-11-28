#include "drivers/ppu01.h"

#include <stddef.h>

#include "hal/hal_spi.h"

#define OP_READ_ID      0x9Fu
#define OP_SET_THRUST   0x10u

/* Frame layouts: ppu01.md §2.2 and §2.3. */
#define READ_ID_LEN     5u
#define READ_ID_REPLY   2u  /* ID, REV, CRC */
#define SET_THRUST_LEN  10u
#define SET_THRUST_CRC  3u
#define SET_THRUST_REPLY 5u /* STATUS, FAULT_CODE, MEAS_H, MEAS_L, CRC */

#define CRC8_POLY       0x31u
#define CRC8_INIT       0xFFu

/*
 * CRC-8/NRSC-5 (ppu01.md §2.1), bit by bit: frames are short, so a table would
 * only cost flash. The initial value is not 0, so that a missing device (all 0)
 * does not give a valid checksum.
 */
static uint8_t crc8(const uint8_t *data, size_t len)
{
    uint8_t crc = CRC8_INIT;

    for (size_t i = 0u; i < len; i++) {
        crc = (uint8_t)(crc ^ data[i]);
        for (uint32_t bit = 0u; bit < 8u; bit++) {
            const uint32_t shifted = (uint32_t)crc << 1;
            crc = (uint8_t)((((crc & 0x80u) != 0u) ? (shifted ^ CRC8_POLY) : shifted) & 0xFFu);
        }
    }
    return crc;
}

ppu01_status_t ppu01_init(uint8_t *id)
{
    const uint8_t tx[READ_ID_LEN] = { OP_READ_ID };
    uint8_t rx[READ_ID_LEN] = { 0u };

    *id = 0u;
    hal_spi_transfer(tx, rx, sizeof tx);
    if (crc8(&rx[READ_ID_REPLY], 2u) != rx[READ_ID_REPLY + 2u]) {
        return PPU01_BAD_CRC;
    }
    *id = rx[READ_ID_REPLY];
    return (*id == PPU01_ID) ? PPU01_OK : PPU01_BAD_ID;
}

ppu01_status_t ppu01_set_thrust(uint16_t thrust_un, ppu01_reply_t *reply)
{
    uint8_t tx[SET_THRUST_LEN] = { OP_SET_THRUST, (uint8_t)(thrust_un >> 8),
                                   (uint8_t)(thrust_un & 0xFFu) };
    uint8_t rx[SET_THRUST_LEN] = { 0u };

    tx[SET_THRUST_CRC] = crc8(tx, SET_THRUST_CRC);
    hal_spi_transfer(tx, rx, sizeof tx);

    const uint8_t *r = &rx[SET_THRUST_REPLY];
    if (crc8(r, 4u) != r[4]) {
        return PPU01_BAD_CRC;
    }
    reply->flags = r[0];
    reply->fault_code = r[1];
    reply->thrust_un = (uint16_t)(((uint32_t)r[2] << 8) | (uint32_t)r[3]);

    /* Order of the checks: ppu01.md §5. */
    if ((reply->flags & PPU01_FLAG_FAULT) != 0u) {
        return PPU01_FAULT;
    }
    if ((reply->flags & PPU01_FLAG_CMD_ERR) != 0u) {
        return PPU01_CMD_REJECTED;
    }
    return PPU01_OK;
}
