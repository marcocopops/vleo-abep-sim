/*
 * Sensor bus: I2C0 controller (GP4 SDA, GP5 SCL, 400 kHz), polled with timeouts.
 * Only standard types in this header, so drivers/ can be built on the host with a
 * fake implementation (fw/tests/fakes/fake_hal_i2c.c).
 */
#ifndef HAL_I2C_H
#define HAL_I2C_H

#include <stddef.h>
#include <stdint.h>

typedef enum {
    HAL_I2C_OK = 0,
    /*
     * The address or a data byte was not acknowledged. The Pico SDK returns the
     * same code (PICO_ERROR_GENERIC) for its other aborts, such as lost
     * arbitration, so those are reported as NACK too.
     */
    HAL_I2C_NACK,
    HAL_I2C_TIMEOUT,
} hal_i2c_status_t;

void hal_i2c_init(void);

/* Write len bytes (at least 1) to a 7-bit address, then STOP. */
hal_i2c_status_t hal_i2c_write(uint8_t addr, const uint8_t *data, size_t len);

/*
 * Write wlen bytes, then a repeated START and read rlen bytes, then STOP (both
 * lengths at least 1). On failure the contents of rdata are undefined.
 */
hal_i2c_status_t hal_i2c_write_read(uint8_t addr, const uint8_t *wdata, size_t wlen,
                                    uint8_t *rdata, size_t rlen);

#endif
