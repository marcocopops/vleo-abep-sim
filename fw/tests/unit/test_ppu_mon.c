/* PPU monitor, alone and in the whole application (REQ-PPU-001/002, REQ-MOD-003, REQ-CTL). */
#include "app/ctrl.h"
#include "app/events.h"
#include "app/hk.h"
#include "app/mode.h"
#include "app/obsw.h"
#include "app/ppu_mon.h"
#include "app/tm.h"
#include "app/tmtc_ids.h"
#include "fake_hal_i2c.h"
#include "fake_hal_spi.h"
#include "fake_hal_uart.h"
#include "tm_capture.h"
#include "unity.h"

static cap_tm_t tms[CAP_MAX_TM];
static const obsw_config_t cfg = { .fw_version = "test", .fw_build_id = 0u, .reset_cause = 0u };
static const uint8_t k_safe = MODE_SAFE;
static const uint8_t k_nominal = MODE_NOMINAL;

/* Setpoint in the latest frame, which must be a SET_THRUST. */
static uint16_t last_setpoint(void)
{
    const fake_spi_frame_t *f = fake_spi_last();
    TEST_ASSERT_EQUAL_HEX8(0x10u, f->tx[0]);
    TEST_ASSERT_EQUAL_size_t(10u, f->len);
    return pkt_get_u16(&f->tx[1]);
}

void setUp(void)
{
    fake_uart_reset();
    fake_i2c_reset();
    fake_spi_reset();
    tm_init();
    hk_init();
    events_init();
    mode_init();
}
void tearDown(void) {}

/* REQ-PPU-001: READ_ID at boot, then one SET_THRUST per tick, after the sensor read. */
static void test_REQ_PPU_001_one_exchange_per_tick(void)
{
    obsw_init(&cfg, 0u);
    TEST_ASSERT_EQUAL_size_t(1u, fake_spi_count());
    TEST_ASSERT_EQUAL_HEX8(0x9Fu, fake_spi_frame(0u)->tx[0]);
    for (uint32_t t = 1u; t <= 20u; t++) {
        const size_t i2c_before = fake_i2c_count();
        obsw_tick(t * OBSW_TICK_MS);
        TEST_ASSERT_EQUAL_size_t(1u + t, fake_spi_count());
        TEST_ASSERT_EQUAL_UINT16(0u, last_setpoint());
        TEST_ASSERT_EQUAL_size_t(i2c_before + 1u, fake_spi_last()->i2c_count);
    }
}

/* REQ-CTL-001, REQ-MOD-003: this cycle's density in NOMINAL, zero from the tick after SAFE. */
static void test_REQ_MOD_003_commands_follow_the_mode(void)
{
    obsw_init(&cfg, 0u);
    obsw_tick(100u);
    TEST_ASSERT_EQUAL_UINT16(0u, last_setpoint());

    feed_tc(0u, SVC_MODE, SUB_MODE_SET, &k_nominal, 1u, 150u);
    TEST_ASSERT_EQUAL_size_t(2u, fake_spi_count()); /* a TC sends nothing itself */
    fake_i2c_set_sample(0x01u, 260000u);
    obsw_tick(200u);
    TEST_ASSERT_EQUAL_UINT16(3470u, last_setpoint());
    fake_i2c_set_result(HAL_I2C_NACK);
    obsw_tick(300u);
    TEST_ASSERT_EQUAL_UINT16(0u, last_setpoint());
    fake_i2c_set_result(HAL_I2C_OK);
    obsw_tick(400u);
    TEST_ASSERT_EQUAL_UINT16(3470u, last_setpoint());

    feed_tc(1u, SVC_MODE, SUB_MODE_SET, &k_safe, 1u, 450u);
    obsw_tick(500u);
    TEST_ASSERT_EQUAL_UINT16(0u, last_setpoint());
}

/* REQ-CTL-003: SAFE then NOMINAL between two ticks ends the condition. */
static void test_REQ_CTL_003_mode_change_between_ticks(void)
{
    obsw_init(&cfg, 0u);
    feed_tc(0u, SVC_MODE, SUB_MODE_SET, &k_nominal, 1u, 50u);
    fake_i2c_set_sample(0x01u, 10000u);
    for (uint32_t cycle = 0u; cycle < 2u; cycle++) {
        fake_uart_reset();
        obsw_tick(100u + (cycle * 100u));
        const size_t n = cap_decode_all(tms, CAP_MAX_TM);
        TEST_ASSERT_EQUAL_size_t(1u, n);
        TEST_ASSERT_EQUAL_UINT16(EVT_INSUFFICIENT_INTAKE, pkt_get_u16(tms[0].pkt.data));
        feed_tc(1u, SVC_MODE, SUB_MODE_SET, &k_safe, 1u, 120u + (cycle * 100u));
        feed_tc(2u, SVC_MODE, SUB_MODE_SET, &k_nominal, 1u, 130u + (cycle * 100u));
    }
}

/* REQ-PPU-001: the last valid reply is kept after a bad checksum, and errors are counted. */
static void test_REQ_PPU_001_state_after_errors(void)
{
    const ppu_mon_state_t *s = ppu_mon_state();
    TEST_ASSERT_TRUE(ppu_mon_init());
    TEST_ASSERT_EQUAL_INT(PPU01_NOT_READ, s->status);
    TEST_ASSERT_EQUAL_UINT16(0u, s->errors);

    fake_spi_set_reply(PPU01_FLAG_THRUSTING, 0u, 1234u);
    ppu_mon_tick(1500u);
    TEST_ASSERT_EQUAL_INT(PPU01_OK, s->status);
    TEST_ASSERT_EQUAL_UINT16(0u, s->errors);

    fake_spi_set_stuck(true, 0x00u);
    ppu_mon_tick(1600u);
    TEST_ASSERT_EQUAL_INT(PPU01_BAD_CRC, s->status);
    TEST_ASSERT_EQUAL_UINT16(1600u, s->thrust_cmd_un);
    TEST_ASSERT_EQUAL_UINT16(1234u, s->reply.thrust_un);
    TEST_ASSERT_EQUAL_HEX8(PPU01_FLAG_THRUSTING, s->reply.flags);

    fake_spi_set_stuck(false, 0u);
    fake_spi_set_reply(PPU01_FLAG_FAULT, 2u, 0u);
    ppu_mon_tick(1700u);
    TEST_ASSERT_EQUAL_INT(PPU01_FAULT, s->status);
    TEST_ASSERT_EQUAL_HEX8(2u, s->reply.fault_code);
    TEST_ASSERT_EQUAL_UINT16(0u, s->reply.thrust_un);
    TEST_ASSERT_EQUAL_UINT16(2u, s->errors);

    for (uint32_t i = 0u; i < 70000u; i++) {
        ppu_mon_tick(0u);
    }
    TEST_ASSERT_EQUAL_UINT16(65535u, s->errors);

    /* A new boot starts from zero. */
    TEST_ASSERT_TRUE(ppu_mon_init());
    TEST_ASSERT_EQUAL_UINT16(0u, s->errors);
    TEST_ASSERT_EQUAL_HEX8(0u, s->reply.flags);
}

/* REQ-PPU-001: HK reports the command and the reply from its own tick. */
static void test_REQ_PPU_001_hk_has_the_fresh_values(void)
{
    obsw_init(&cfg, 0u);
    feed_tc(0u, SVC_MODE, SUB_MODE_SET, &k_nominal, 1u, 50u);
    for (uint32_t t = 1u; t < 10u; t++) {
        obsw_tick(t * OBSW_TICK_MS);
    }
    fake_uart_reset();
    fake_i2c_set_sample(0x01u, 300000u);
    fake_spi_set_reply(PPU01_FLAG_THRUSTING, 0u, 2669u);
    obsw_tick(10u * OBSW_TICK_MS); /* HK is due on this tick */
    TEST_ASSERT_EQUAL_size_t(1u, cap_decode_all(tms, CAP_MAX_TM));
    TEST_ASSERT_EQUAL_size_t(44u, tms[0].pkt.data_len);
    TEST_ASSERT_EQUAL_UINT32(300000u, pkt_get_u32(&tms[0].pkt.data[20]));
    TEST_ASSERT_EQUAL_UINT8(PPU01_OK, tms[0].pkt.data[28]);
    TEST_ASSERT_EQUAL_HEX8(PPU01_FLAG_THRUSTING, tms[0].pkt.data[29]);
    TEST_ASSERT_EQUAL_UINT16(4004u, pkt_get_u16(&tms[0].pkt.data[32]));
    TEST_ASSERT_EQUAL_UINT16(2669u, pkt_get_u16(&tms[0].pkt.data[34]));
}

/* Boot with a failed check: event, SAFE, NOMINAL refused, and no thrust command. */
static void check_failed_boot(uint8_t status, uint8_t received_id)
{
    obsw_init(&cfg, 0u);
    size_t n = cap_decode_all(tms, CAP_MAX_TM);
    TEST_ASSERT_EQUAL_size_t(4u, n); /* BOOT, PPU_INIT_FAILED, MODE_CHANGED, HK */
    TEST_ASSERT_EQUAL_UINT8(SUB_EVENT_MEDIUM, tms[1].pkt.subtype);
    TEST_ASSERT_EQUAL_size_t(5u, tms[1].pkt.data_len);
    TEST_ASSERT_EQUAL_HEX16(0x0101u, pkt_get_u16(tms[1].pkt.data));
    TEST_ASSERT_EQUAL_UINT8(status, tms[1].pkt.data[2]);
    TEST_ASSERT_EQUAL_HEX8(0xB1u, tms[1].pkt.data[3]);
    TEST_ASSERT_EQUAL_HEX8(received_id, tms[1].pkt.data[4]);
    TEST_ASSERT_EQUAL_UINT8(MODE_SAFE, tms[3].pkt.data[1]);
    TEST_ASSERT_EQUAL_UINT8(status, tms[3].pkt.data[28]);

    /* PPU-01 works again, but the result holds until the next reset. */
    fake_spi_reset();
    fake_uart_reset();
    feed_tc(5u, SVC_MODE, SUB_MODE_SET, &k_nominal, 1u, 50u);
    TEST_ASSERT_EQUAL_size_t(1u, cap_decode_all(tms, CAP_MAX_TM));
    TEST_ASSERT_EQUAL_UINT8(SUB_ACCEPT_FAIL, tms[0].pkt.subtype);
    TEST_ASSERT_EQUAL_UINT16(TC_FAIL_NOT_ALLOWED, pkt_get_u16(&tms[0].pkt.data[4]));
    const size_t reads = fake_i2c_count();
    for (uint32_t t = 1u; t <= 20u; t++) {
        obsw_tick(t * OBSW_TICK_MS);
    }
    TEST_ASSERT_EQUAL_INT(MODE_SAFE, mode_get());
    TEST_ASSERT_EQUAL_size_t(0u, fake_spi_count());
    TEST_ASSERT_EQUAL_size_t(reads + 20u, fake_i2c_count()); /* DENS-01 is still read */
    TEST_ASSERT_EQUAL_UINT16(0u, ppu_mon_state()->thrust_cmd_un);
}

static void test_REQ_PPU_002_no_device_stays_safe(void)
{
    fake_spi_set_stuck(true, 0x00u);
    check_failed_boot(PPU01_BAD_CRC, 0u);
}

static void test_REQ_PPU_002_wrong_id_stays_safe(void)
{
    fake_spi_set_id(0x5Au);
    check_failed_boot(PPU01_BAD_ID, 0x5Au);
}

/* REQ-PPU-002, REQ-SENS-002: both checks run and both failures are reported. */
static void test_REQ_PPU_002_both_devices_missing(void)
{
    fake_spi_set_stuck(true, 0xFFu);
    fake_i2c_set_result(HAL_I2C_NACK);
    obsw_init(&cfg, 0u);
    TEST_ASSERT_EQUAL_size_t(5u, cap_decode_all(tms, CAP_MAX_TM));
    TEST_ASSERT_EQUAL_UINT16(EVT_DENS_INIT_FAILED, pkt_get_u16(tms[1].pkt.data));
    TEST_ASSERT_EQUAL_UINT16(EVT_PPU_INIT_FAILED, pkt_get_u16(tms[2].pkt.data));
}

/* REQ-PPU-002: the next reset runs the check again. */
static void test_REQ_PPU_002_reset_clears_the_failure(void)
{
    uint16_t fail_data = 0u;
    fake_spi_set_stuck(true, 0x00u);
    obsw_init(&cfg, 0u);
    TEST_ASSERT_EQUAL_UINT16(TC_FAIL_NOT_ALLOWED, mode_request(MODE_NOMINAL, &fail_data));
    fake_spi_reset();
    obsw_init(&cfg, 0u);
    TEST_ASSERT_EQUAL_UINT16(TC_FAIL_NONE, mode_request(MODE_NOMINAL, &fail_data));
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_REQ_PPU_001_one_exchange_per_tick);
    RUN_TEST(test_REQ_MOD_003_commands_follow_the_mode);
    RUN_TEST(test_REQ_CTL_003_mode_change_between_ticks);
    RUN_TEST(test_REQ_PPU_001_state_after_errors);
    RUN_TEST(test_REQ_PPU_001_hk_has_the_fresh_values);
    RUN_TEST(test_REQ_PPU_002_no_device_stays_safe);
    RUN_TEST(test_REQ_PPU_002_wrong_id_stays_safe);
    RUN_TEST(test_REQ_PPU_002_both_devices_missing);
    RUN_TEST(test_REQ_PPU_002_reset_clears_the_failure);
    return UNITY_END();
}
