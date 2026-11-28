/* DENS-01 driver against its datasheet (docs/devices/dens01.md; REQ-SENS-001, REQ-SENS-002). */
#include "drivers/dens01.h"
#include "fake_hal_i2c.h"
#include "unity.h"

#define UNTOUCHED 0xDEADBEEFu

void setUp(void)
{
    fake_i2c_reset();
}
void tearDown(void) {}

/* REQ-SENS-002: read WHO_AM_I, then write EN. */
static void test_REQ_SENS_002_init_bus_traffic(void)
{
    uint8_t id = 0u;
    TEST_ASSERT_EQUAL_INT(DENS01_OK, dens01_init(&id));
    TEST_ASSERT_EQUAL_HEX8(0xD1u, id);
    TEST_ASSERT_EQUAL_size_t(2u, fake_i2c_count());

    const fake_i2c_xfer_t *who = fake_i2c_xfer(0u);
    TEST_ASSERT_EQUAL_HEX8(0x2Au, who->addr);
    TEST_ASSERT_EQUAL_size_t(1u, who->wlen);
    TEST_ASSERT_EQUAL_HEX8(0x00u, who->wdata[0]);
    TEST_ASSERT_EQUAL_size_t(1u, who->rlen);

    const fake_i2c_xfer_t *ctrl = fake_i2c_xfer(1u);
    TEST_ASSERT_EQUAL_HEX8(0x2Au, ctrl->addr);
    TEST_ASSERT_EQUAL_size_t(2u, ctrl->wlen);
    TEST_ASSERT_EQUAL_HEX8(0x02u, ctrl->wdata[0]);
    TEST_ASSERT_EQUAL_HEX8(0x01u, ctrl->wdata[1]);
    TEST_ASSERT_EQUAL_size_t(0u, ctrl->rlen);
    TEST_ASSERT_EQUAL_HEX8(0x01u, fake_i2c_get_reg(0x02u));
}

/* REQ-SENS-002: a device with the wrong identifier is reported and never written to. */
static void test_REQ_SENS_002_wrong_id_not_enabled(void)
{
    uint8_t id = 0u;
    fake_i2c_set_reg(0x00u, 0x5Au);
    TEST_ASSERT_EQUAL_INT(DENS01_BAD_ID, dens01_init(&id));
    TEST_ASSERT_EQUAL_HEX8(0x5Au, id);
    TEST_ASSERT_EQUAL_size_t(1u, fake_i2c_count());
    TEST_ASSERT_EQUAL_HEX8(0x00u, fake_i2c_get_reg(0x02u));
}

/* REQ-SENS-002: no answer. */
static void test_REQ_SENS_002_no_answer(void)
{
    uint8_t id = 0xFFu;
    fake_i2c_set_result(HAL_I2C_NACK);
    TEST_ASSERT_EQUAL_INT(DENS01_NACK, dens01_init(&id));
    TEST_ASSERT_EQUAL_HEX8(0u, id);

    id = 0xFFu;
    fake_i2c_set_result(HAL_I2C_TIMEOUT);
    TEST_ASSERT_EQUAL_INT(DENS01_TIMEOUT, dens01_init(&id));
    TEST_ASSERT_EQUAL_HEX8(0u, id);
}

/* REQ-SENS-002: the identifier is right, but the CTRL write fails. */
static void test_REQ_SENS_002_enable_write_fails(void)
{
    uint8_t id = 0u;
    fake_i2c_set_write_result(HAL_I2C_NACK);
    TEST_ASSERT_EQUAL_INT(DENS01_NACK, dens01_init(&id));
    TEST_ASSERT_EQUAL_HEX8(0xD1u, id);
}

/* REQ-SENS-001: one 4-byte burst from STATUS; 24 bits, most significant byte first. */
static void test_REQ_SENS_001_read_is_one_burst(void)
{
    uint32_t density = UNTOUCHED;
    fake_i2c_set_sample(0x01u, 0x123456u);
    TEST_ASSERT_EQUAL_INT(DENS01_OK, dens01_read(&density));
    TEST_ASSERT_EQUAL_HEX32(0x123456u, density);

    TEST_ASSERT_EQUAL_size_t(1u, fake_i2c_count());
    const fake_i2c_xfer_t *x = fake_i2c_xfer(0u);
    TEST_ASSERT_EQUAL_HEX8(0x2Au, x->addr);
    TEST_ASSERT_EQUAL_size_t(1u, x->wlen);
    TEST_ASSERT_EQUAL_HEX8(0x03u, x->wdata[0]);
    TEST_ASSERT_EQUAL_size_t(4u, x->rlen);
}

static void check_read(uint8_t status, uint32_t raw, dens01_status_t expected)
{
    uint32_t density = UNTOUCHED;
    fake_i2c_set_sample(status, raw);
    TEST_ASSERT_EQUAL_INT(expected, dens01_read(&density));
    TEST_ASSERT_EQUAL_HEX32((expected == DENS01_OK) ? raw : UNTOUCHED, density);
}

/* REQ-SENS-001: both range limits are valid; one LSB outside is not. */
static void test_REQ_SENS_001_valid_range_limits(void)
{
    check_read(0x01u, 0u, DENS01_OUT_OF_RANGE);
    check_read(0x01u, 999u, DENS01_OUT_OF_RANGE);
    check_read(0x01u, 1000u, DENS01_OK);
    check_read(0x01u, 10000000u, DENS01_OK);
    check_read(0x01u, 10000001u, DENS01_OUT_OF_RANGE);
    check_read(0x01u, 0xFFFFFFu, DENS01_OUT_OF_RANGE);
}

/* REQ-SENS-001: FAULT is checked first, then DRDY, then the range. Reserved bits are ignored. */
static void test_REQ_SENS_001_status_flags_and_order(void)
{
    check_read(0x00u, 200000u, DENS01_NOT_READY);
    check_read(0x00u, 0u, DENS01_NOT_READY);
    check_read(0x02u, 200000u, DENS01_FAULT);
    check_read(0x03u, 0u, DENS01_FAULT);
    check_read(0xFDu, 200000u, DENS01_OK);
}

/* REQ-SENS-001: bus errors leave the output unchanged. */
static void test_REQ_SENS_001_bus_errors(void)
{
    fake_i2c_set_result(HAL_I2C_NACK);
    check_read(0x01u, 200000u, DENS01_NACK);
    fake_i2c_set_result(HAL_I2C_TIMEOUT);
    check_read(0x01u, 200000u, DENS01_TIMEOUT);
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_REQ_SENS_002_init_bus_traffic);
    RUN_TEST(test_REQ_SENS_002_wrong_id_not_enabled);
    RUN_TEST(test_REQ_SENS_002_no_answer);
    RUN_TEST(test_REQ_SENS_002_enable_write_fails);
    RUN_TEST(test_REQ_SENS_001_read_is_one_burst);
    RUN_TEST(test_REQ_SENS_001_valid_range_limits);
    RUN_TEST(test_REQ_SENS_001_status_flags_and_order);
    RUN_TEST(test_REQ_SENS_001_bus_errors);
    return UNITY_END();
}
