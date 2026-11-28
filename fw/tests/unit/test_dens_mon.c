/* Density monitor, alone and in the whole application (REQ-SENS-001, REQ-SENS-002). */
#include "app/dens_mon.h"
#include "app/events.h"
#include "app/hk.h"
#include "app/mode.h"
#include "app/obsw.h"
#include "app/tm.h"
#include "app/tmtc_ids.h"
#include "fake_hal_i2c.h"
#include "fake_hal_uart.h"
#include "tm_capture.h"
#include "unity.h"

static cap_tm_t tms[CAP_MAX_TM];
static const obsw_config_t cfg = { .fw_version = "test", .fw_build_id = 0u, .reset_cause = 0u };

void setUp(void)
{
    fake_uart_reset();
    fake_i2c_reset();
    tm_init();
    hk_init();
    events_init();
    mode_init();
}
void tearDown(void) {}

/* REQ-SENS-001: the boot check is 2 transfers, then each scheduler tick makes exactly one. */
static void test_REQ_SENS_001_one_read_per_tick(void)
{
    obsw_init(&cfg, 0u);
    TEST_ASSERT_EQUAL_size_t(2u, fake_i2c_count());
    for (uint32_t t = 1u; t <= 20u; t++) {
        obsw_tick(t * OBSW_TICK_MS);
        TEST_ASSERT_EQUAL_size_t(2u + t, fake_i2c_count());
    }
}

/* REQ-SENS-001: a failed read keeps the last valid value, reports why and is counted. */
static void test_REQ_SENS_001_last_valid_value_kept(void)
{
    const dens_mon_state_t *s = dens_mon_state();
    TEST_ASSERT_TRUE(dens_mon_init());
    TEST_ASSERT_EQUAL_INT(DENS01_NOT_READY, s->status);
    TEST_ASSERT_EQUAL_UINT32(0u, s->density);
    TEST_ASSERT_EQUAL_UINT16(0u, s->read_failures);

    dens_mon_tick();
    TEST_ASSERT_EQUAL_INT(DENS01_OK, s->status);
    TEST_ASSERT_EQUAL_UINT32(200000u, s->density);

    fake_i2c_set_sample(0x01u, 999u);
    dens_mon_tick();
    TEST_ASSERT_EQUAL_INT(DENS01_OUT_OF_RANGE, s->status);
    fake_i2c_set_sample(0x00u, 300000u);
    dens_mon_tick();
    TEST_ASSERT_EQUAL_INT(DENS01_NOT_READY, s->status);
    fake_i2c_set_result(HAL_I2C_NACK);
    dens_mon_tick();
    TEST_ASSERT_EQUAL_INT(DENS01_NACK, s->status);
    TEST_ASSERT_EQUAL_UINT32(200000u, s->density);
    TEST_ASSERT_EQUAL_UINT16(3u, s->read_failures);

    fake_i2c_set_result(HAL_I2C_OK);
    fake_i2c_set_sample(0x01u, 300000u);
    dens_mon_tick();
    TEST_ASSERT_EQUAL_INT(DENS01_OK, s->status);
    TEST_ASSERT_EQUAL_UINT32(300000u, s->density);
    TEST_ASSERT_EQUAL_UINT16(3u, s->read_failures);
}

static void test_failure_counter_saturates(void)
{
    TEST_ASSERT_TRUE(dens_mon_init());
    fake_i2c_set_result(HAL_I2C_TIMEOUT);
    for (uint32_t i = 0u; i < 70000u; i++) {
        dens_mon_tick();
    }
    TEST_ASSERT_EQUAL_UINT16(65535u, dens_mon_state()->read_failures);
}

/* REQ-SENS-001: the sensor is read before HK is built, so HK has this tick's value. */
static void test_REQ_SENS_001_hk_has_the_fresh_value(void)
{
    obsw_init(&cfg, 0u);
    for (uint32_t t = 1u; t < 10u; t++) {
        obsw_tick(t * OBSW_TICK_MS);
    }
    fake_uart_reset();
    fake_i2c_set_sample(0x01u, 345678u);
    obsw_tick(10u * OBSW_TICK_MS); /* HK is due on this tick */
    TEST_ASSERT_EQUAL_size_t(1u, cap_decode_all(tms, CAP_MAX_TM));
    TEST_ASSERT_EQUAL_UINT8(SVC_HOUSEKEEPING, tms[0].pkt.service);
    TEST_ASSERT_EQUAL_UINT32(345678u, pkt_get_u32(&tms[0].pkt.data[20]));
    TEST_ASSERT_EQUAL_UINT8(DENS01_OK, tms[0].pkt.data[24]);
}

/* Boot with a failed check: event, SAFE, NOMINAL refused, and no periodic reads. */
static void check_failed_boot(uint8_t status, uint8_t received_id)
{
    obsw_init(&cfg, 0u);
    size_t n = cap_decode_all(tms, CAP_MAX_TM);
    TEST_ASSERT_EQUAL_size_t(4u, n); /* BOOT, DENS_INIT_FAILED, MODE_CHANGED, HK */
    TEST_ASSERT_EQUAL_UINT16(EVT_BOOT, pkt_get_u16(tms[0].pkt.data));
    TEST_ASSERT_EQUAL_UINT8(SVC_EVENT, tms[1].pkt.service);
    TEST_ASSERT_EQUAL_UINT8(SUB_EVENT_MEDIUM, tms[1].pkt.subtype);
    TEST_ASSERT_EQUAL_size_t(5u, tms[1].pkt.data_len);
    TEST_ASSERT_EQUAL_HEX16(0x0100u, pkt_get_u16(tms[1].pkt.data));
    TEST_ASSERT_EQUAL_UINT8(status, tms[1].pkt.data[2]);
    TEST_ASSERT_EQUAL_HEX8(0xD1u, tms[1].pkt.data[3]);
    TEST_ASSERT_EQUAL_HEX8(received_id, tms[1].pkt.data[4]);
    TEST_ASSERT_EQUAL_UINT16(EVT_MODE_CHANGED, pkt_get_u16(tms[2].pkt.data));
    TEST_ASSERT_EQUAL_UINT8(SVC_HOUSEKEEPING, tms[3].pkt.service);
    TEST_ASSERT_EQUAL_UINT8(MODE_SAFE, tms[3].pkt.data[1]);
    TEST_ASSERT_EQUAL_UINT8(status, tms[3].pkt.data[24]);

    /* The sensor recovers, but the result holds until the next reset. */
    fake_i2c_reset();
    for (uint32_t t = 1u; t <= 20u; t++) {
        obsw_tick(t * OBSW_TICK_MS);
    }
    TEST_ASSERT_EQUAL_size_t(0u, fake_i2c_count());

    fake_uart_reset();
    const uint8_t nominal = MODE_NOMINAL;
    feed_tc(5u, SVC_MODE, SUB_MODE_SET, &nominal, 1u, 2001u);
    n = cap_decode_all(tms, CAP_MAX_TM);
    TEST_ASSERT_EQUAL_size_t(1u, n); /* the rejection, and no MODE_CHANGED */
    TEST_ASSERT_EQUAL_UINT8(SUB_ACCEPT_FAIL, tms[0].pkt.subtype);
    TEST_ASSERT_EQUAL_UINT16(TC_FAIL_NOT_ALLOWED, pkt_get_u16(&tms[0].pkt.data[4]));
    TEST_ASSERT_EQUAL_UINT16(MODE_SAFE, pkt_get_u16(&tms[0].pkt.data[6]));
    TEST_ASSERT_EQUAL_INT(MODE_SAFE, mode_get());
}

/* REQ-SENS-002 */
static void test_REQ_SENS_002_no_answer_stays_safe(void)
{
    fake_i2c_set_result(HAL_I2C_NACK);
    check_failed_boot(DENS01_NACK, 0u);
}

/* REQ-SENS-002 */
static void test_REQ_SENS_002_wrong_id_stays_safe(void)
{
    fake_i2c_set_reg(0x00u, 0x5Au);
    check_failed_boot(DENS01_BAD_ID, 0x5Au);
}

/* REQ-SENS-002: the next reset runs the check again. */
static void test_REQ_SENS_002_reset_clears_the_failure(void)
{
    fake_i2c_set_result(HAL_I2C_NACK);
    obsw_init(&cfg, 0u);
    fake_i2c_reset();
    obsw_init(&cfg, 0u);
    uint16_t fail_data = 0u;
    TEST_ASSERT_EQUAL_UINT16(TC_FAIL_NONE, mode_request(MODE_NOMINAL, &fail_data));
    TEST_ASSERT_EQUAL_INT(MODE_NOMINAL, mode_get());
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_REQ_SENS_001_one_read_per_tick);
    RUN_TEST(test_REQ_SENS_001_last_valid_value_kept);
    RUN_TEST(test_failure_counter_saturates);
    RUN_TEST(test_REQ_SENS_001_hk_has_the_fresh_value);
    RUN_TEST(test_REQ_SENS_002_no_answer_stays_safe);
    RUN_TEST(test_REQ_SENS_002_wrong_id_stays_safe);
    RUN_TEST(test_REQ_SENS_002_reset_clears_the_failure);
    return UNITY_END();
}
