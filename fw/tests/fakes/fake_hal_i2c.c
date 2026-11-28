#include "fake_hal_i2c.h"

#include <string.h>

#define DEVICE_ADDR 0x2Au
#define HEALTHY_REGS { [0x00] = 0xD1u, [0x01] = 0x01u, [0x03] = 0x01u, \
                       [0x04] = 0x03u, [0x05] = 0x0Du, [0x06] = 0x40u }

static const uint8_t k_healthy[256] = HEALTHY_REGS;
static uint8_t s_regs[256] = HEALTHY_REGS;
static hal_i2c_status_t s_result = HAL_I2C_OK;
static hal_i2c_status_t s_write_result = HAL_I2C_OK;
static fake_i2c_xfer_t s_log[FAKE_I2C_LOG_LEN];
static size_t s_count;

void fake_i2c_reset(void)
{
    memcpy(s_regs, k_healthy, sizeof s_regs);
    s_result = HAL_I2C_OK;
    s_write_result = HAL_I2C_OK;
    memset(s_log, 0, sizeof s_log);
    s_count = 0u;
}

void fake_i2c_set_reg(uint8_t reg, uint8_t value)
{
    s_regs[reg] = value;
}

uint8_t fake_i2c_get_reg(uint8_t reg)
{
    return s_regs[reg];
}

void fake_i2c_set_sample(uint8_t status, uint32_t density)
{
    s_regs[0x03] = status;
    s_regs[0x04] = (uint8_t)((density >> 16) & 0xFFu);
    s_regs[0x05] = (uint8_t)((density >> 8) & 0xFFu);
    s_regs[0x06] = (uint8_t)(density & 0xFFu);
}

void fake_i2c_set_result(hal_i2c_status_t st)
{
    s_result = st;
}

void fake_i2c_set_write_result(hal_i2c_status_t st)
{
    s_write_result = st;
}

size_t fake_i2c_count(void)
{
    return s_count;
}

const fake_i2c_xfer_t *fake_i2c_xfer(size_t i)
{
    return &s_log[i];
}

static void log_xfer(uint8_t addr, const uint8_t *wdata, size_t wlen, size_t rlen)
{
    if (s_count < FAKE_I2C_LOG_LEN) {
        fake_i2c_xfer_t *x = &s_log[s_count];
        x->addr = addr;
        x->wlen = wlen;
        x->rlen = rlen;
        memcpy(x->wdata, wdata, (wlen < FAKE_I2C_MAX_BYTES) ? wlen : FAKE_I2C_MAX_BYTES);
    }
    s_count++;
}

void hal_i2c_init(void)
{
}

hal_i2c_status_t hal_i2c_write(uint8_t addr, const uint8_t *data, size_t len)
{
    log_xfer(addr, data, len, 0u);
    if (s_result != HAL_I2C_OK) {
        return s_result;
    }
    if (s_write_result != HAL_I2C_OK) {
        return s_write_result;
    }
    if (addr != DEVICE_ADDR) {
        return HAL_I2C_NACK;
    }
    for (size_t i = 1u; i < len; i++) {
        s_regs[(data[0] + i - 1u) & 0xFFu] = data[i];
    }
    return HAL_I2C_OK;
}

hal_i2c_status_t hal_i2c_write_read(uint8_t addr, const uint8_t *wdata, size_t wlen,
                                    uint8_t *rdata, size_t rlen)
{
    log_xfer(addr, wdata, wlen, rlen);
    if (s_result != HAL_I2C_OK) {
        return s_result;
    }
    if (addr != DEVICE_ADDR) {
        return HAL_I2C_NACK;
    }
    for (size_t i = 0u; i < rlen; i++) {
        rdata[i] = s_regs[(wdata[0] + i) & 0xFFu];
    }
    return HAL_I2C_OK;
}
