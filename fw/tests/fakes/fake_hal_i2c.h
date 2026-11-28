/*
 * Host fake of hal/hal_i2c.h: one DENS-01-like device with 256 registers and an
 * auto-incrementing pointer. It starts healthy, even before fake_i2c_reset(),
 * with a fresh sample of 200000 pg/m3.
 */
#ifndef FAKE_HAL_I2C_H
#define FAKE_HAL_I2C_H

#include <stddef.h>
#include <stdint.h>

#include "hal/hal_i2c.h"

#define FAKE_I2C_LOG_LEN 32u
#define FAKE_I2C_MAX_BYTES 8u

typedef struct {
    uint8_t addr;
    uint8_t wdata[FAKE_I2C_MAX_BYTES];
    size_t wlen;
    size_t rlen;                /* 0 for a plain write */
} fake_i2c_xfer_t;

/* Back to a healthy device, with no error set and an empty log. */
void fake_i2c_reset(void);

void fake_i2c_set_reg(uint8_t reg, uint8_t value);
uint8_t fake_i2c_get_reg(uint8_t reg);

/* Set STATUS and the three density registers. */
void fake_i2c_set_sample(uint8_t status, uint32_t density);

/* Result of every following transfer (HAL_I2C_OK = work normally). */
void fake_i2c_set_result(hal_i2c_status_t st);

/* Result of plain writes only, applied when the result above is OK. */
void fake_i2c_set_write_result(hal_i2c_status_t st);

/* Transfers since the reset; only the first FAKE_I2C_LOG_LEN are kept in the log. */
size_t fake_i2c_count(void);
const fake_i2c_xfer_t *fake_i2c_xfer(size_t i);

#endif
