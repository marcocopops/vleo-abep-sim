#include "fake_hal_spi.h"

#include <string.h>

#include "fake_hal_i2c.h"

#define HEALTHY_ID 0xB1u

static uint8_t s_id = HEALTHY_ID;
static uint8_t s_status;
static uint8_t s_fault;
static uint16_t s_meas;
static uint8_t s_crc_error;
static bool s_stuck;
static uint8_t s_stuck_value;
static fake_spi_frame_t s_log[FAKE_SPI_LOG_LEN];
static fake_spi_frame_t s_last;
static size_t s_count;

void fake_spi_reset(void)
{
    s_id = HEALTHY_ID;
    s_status = 0u;
    s_fault = 0u;
    s_meas = 0u;
    s_crc_error = 0u;
    s_stuck = false;
    s_stuck_value = 0u;
    memset(s_log, 0, sizeof s_log);
    memset(&s_last, 0, sizeof s_last);
    s_count = 0u;
}

void fake_spi_set_id(uint8_t id)
{
    s_id = id;
}

void fake_spi_set_reply(uint8_t status, uint8_t fault_code, uint16_t meas_un)
{
    s_status = status;
    s_fault = fault_code;
    s_meas = meas_un;
}

void fake_spi_set_crc_error(uint8_t mask)
{
    s_crc_error = mask;
}

void fake_spi_set_stuck(bool stuck, uint8_t value)
{
    s_stuck = stuck;
    s_stuck_value = value;
}

size_t fake_spi_count(void)
{
    return s_count;
}

const fake_spi_frame_t *fake_spi_frame(size_t i)
{
    return &s_log[i];
}

const fake_spi_frame_t *fake_spi_last(void)
{
    return &s_last;
}

/* One message bit at a time, unlike the driver, which adds a whole byte first. */
static uint8_t fake_crc8(const uint8_t *data, size_t len)
{
    unsigned crc = 0xFFu;
    for (size_t bit = 0u; bit < (len * 8u); bit++) {
        const unsigned in = ((unsigned)data[bit / 8u] >> (7u - (bit % 8u))) & 1u;
        const unsigned feedback = ((crc >> 7) & 1u) ^ in;
        crc = (crc << 1) & 0xFFu;
        if (feedback != 0u) {
            crc ^= 0x31u;
        }
    }
    return (uint8_t)crc;
}

void hal_spi_init(void)
{
}

void hal_spi_transfer(const uint8_t *tx, uint8_t *rx, size_t len)
{
    memset(&s_last, 0, sizeof s_last);
    memcpy(s_last.tx, tx, (len < FAKE_SPI_MAX_BYTES) ? len : FAKE_SPI_MAX_BYTES);
    s_last.len = len;
    s_last.i2c_count = fake_i2c_count();
    if (s_count < FAKE_SPI_LOG_LEN) {
        s_log[s_count] = s_last;
    }
    s_count++;

    memset(rx, s_stuck ? s_stuck_value : 0, len);
    if (s_stuck) {
        return;
    }
    if ((tx[0] == 0x9Fu) && (len == 5u)) {
        rx[2] = s_id;
        rx[3] = 0x01u;
        rx[4] = (uint8_t)(fake_crc8(&rx[2], 2u) ^ s_crc_error);
    } else if ((tx[0] == 0x10u) && (len == 10u)) {
        rx[5] = s_status;
        rx[6] = s_fault;
        rx[7] = (uint8_t)(s_meas >> 8);
        rx[8] = (uint8_t)(s_meas & 0xFFu);
        rx[9] = (uint8_t)(fake_crc8(&rx[5], 4u) ^ s_crc_error);
    }
}
