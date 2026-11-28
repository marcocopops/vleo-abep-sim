#include "drivers/dens01.h"

#include "hal/hal_i2c.h"

#define REG_WHO_AM_I  0x00u
#define REG_CTRL      0x02u
#define REG_STATUS    0x03u

#define CTRL_EN       0x01u
#define STATUS_DRDY   0x01u
#define STATUS_FAULT  0x02u

/* STATUS, DENS_H, DENS_M, DENS_L: consecutive registers, latched together. */
#define BURST_LEN     4u

static dens01_status_t from_hal(hal_i2c_status_t st)
{
    switch (st) {
    case HAL_I2C_OK:
        return DENS01_OK;
    case HAL_I2C_TIMEOUT:
        return DENS01_TIMEOUT;
    case HAL_I2C_NACK:
    default:
        return DENS01_NACK;
    }
}

dens01_status_t dens01_init(uint8_t *id)
{
    const uint8_t reg = REG_WHO_AM_I;
    uint8_t value = 0u;

    *id = 0u;
    const dens01_status_t st =
        from_hal(hal_i2c_write_read(DENS01_I2C_ADDR, &reg, 1u, &value, 1u));
    if (st != DENS01_OK) {
        return st;
    }
    *id = value;
    if (value != DENS01_ID) {
        return DENS01_BAD_ID;
    }

    const uint8_t enable[2] = { REG_CTRL, CTRL_EN };
    return from_hal(hal_i2c_write(DENS01_I2C_ADDR, enable, sizeof enable));
}

dens01_status_t dens01_read(uint32_t *density)
{
    const uint8_t reg = REG_STATUS;
    uint8_t b[BURST_LEN] = { 0u };

    const dens01_status_t st =
        from_hal(hal_i2c_write_read(DENS01_I2C_ADDR, &reg, 1u, b, sizeof b));
    if (st != DENS01_OK) {
        return st;
    }
    /* Order of the checks: dens01.md §5. */
    if ((b[0] & STATUS_FAULT) != 0u) {
        return DENS01_FAULT;
    }
    if ((b[0] & STATUS_DRDY) == 0u) {
        return DENS01_NOT_READY;
    }
    const uint32_t value = ((uint32_t)b[1] << 16) | ((uint32_t)b[2] << 8) | (uint32_t)b[3];
    if ((value < DENS01_VALID_MIN) || (value > DENS01_VALID_MAX)) {
        return DENS01_OUT_OF_RANGE;
    }
    *density = value;
    return DENS01_OK;
}
