/*
 * Polled I2C0 on the Pico SDK (hardware_i2c).
 *
 * Polling keeps the driver simple and is cheap enough: reading DENS-01 takes
 * about 160 us in each 100 ms cycle, and ground link bytes are still received
 * meanwhile, because the UART interrupt keeps running. Every call has a
 * timeout, so a stuck bus cannot block the main loop.
 */
#include "hal/hal_i2c.h"

#include <stdbool.h>

#include "hardware/gpio.h"
#include "hardware/i2c.h"
#include "pico/error.h"

#define SENSOR_I2C          i2c0
#define SENSOR_I2C_SDA_PIN  4u
#define SENSOR_I2C_SCL_PIN  5u
#define SENSOR_I2C_BAUD     400000u
/* Per SDK call, so a write-then-read takes at most twice this. */
#define SENSOR_I2C_TIMEOUT_US 2000u

/* Pico SDK: the number of bytes transferred, or a negative PICO_ERROR_x code. */
static hal_i2c_status_t to_status(int rc, size_t len)
{
    if (rc == PICO_ERROR_TIMEOUT) {
        return HAL_I2C_TIMEOUT;
    }
    /* A short write means that a data byte was not acknowledged. */
    return ((rc >= 0) && ((size_t)rc == len)) ? HAL_I2C_OK : HAL_I2C_NACK;
}

void hal_i2c_init(void)
{
    (void)i2c_init(SENSOR_I2C, SENSOR_I2C_BAUD);
    gpio_set_function(SENSOR_I2C_SDA_PIN, GPIO_FUNC_I2C);
    gpio_set_function(SENSOR_I2C_SCL_PIN, GPIO_FUNC_I2C);
    /* Weak internal pull-ups: a real board also needs external ones (dens01.md §1). */
    gpio_pull_up(SENSOR_I2C_SDA_PIN);
    gpio_pull_up(SENSOR_I2C_SCL_PIN);
}

hal_i2c_status_t hal_i2c_write(uint8_t addr, const uint8_t *data, size_t len)
{
    return to_status(
        i2c_write_timeout_us(SENSOR_I2C, addr, data, len, false, SENSOR_I2C_TIMEOUT_US), len);
}

hal_i2c_status_t hal_i2c_write_read(uint8_t addr, const uint8_t *wdata, size_t wlen,
                                    uint8_t *rdata, size_t rlen)
{
    /* nostop = true: no STOP here, so the read starts with a repeated START. */
    const hal_i2c_status_t st = to_status(
        i2c_write_timeout_us(SENSOR_I2C, addr, wdata, wlen, true, SENSOR_I2C_TIMEOUT_US), wlen);
    if (st != HAL_I2C_OK) {
        return st;
    }
    return to_status(
        i2c_read_timeout_us(SENSOR_I2C, addr, rdata, rlen, false, SENSOR_I2C_TIMEOUT_US), rlen);
}
