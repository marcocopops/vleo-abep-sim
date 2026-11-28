/*
 * Host fake of hal/hal_spi.h: plays back canned PPU-01 replies and logs the frames
 * sent. It has its own bit-serial CRC-8, written differently from the driver's, and
 * test_ppu01.c checks both against the bytes in ppu01.md. It starts healthy, even
 * before fake_spi_reset(): right identifier, no flags, no thrust.
 */
#ifndef FAKE_HAL_SPI_H
#define FAKE_HAL_SPI_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "hal/hal_spi.h"

#define FAKE_SPI_LOG_LEN 32u
#define FAKE_SPI_MAX_BYTES 16u

typedef struct {
    uint8_t tx[FAKE_SPI_MAX_BYTES];
    size_t len;
    size_t i2c_count; /* fake_i2c_count() when the frame was sent, to check the order */
} fake_spi_frame_t;

void fake_spi_reset(void);

/* Contents of the following replies; their checksums are right. */
void fake_spi_set_id(uint8_t id);
void fake_spi_set_reply(uint8_t status, uint8_t fault_code, uint16_t meas_un);

/* Flip these bits in the checksum of the following replies (0 = none). */
void fake_spi_set_crc_error(uint8_t mask);

/* Every received byte is `value`, as with a missing device. */
void fake_spi_set_stuck(bool stuck, uint8_t value);

/* Frames since the reset; only the first FAKE_SPI_LOG_LEN are kept in the log. */
size_t fake_spi_count(void);
const fake_spi_frame_t *fake_spi_frame(size_t i);
/* The latest frame, whatever the log length. */
const fake_spi_frame_t *fake_spi_last(void);

#endif
