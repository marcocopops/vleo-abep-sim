/* Fault detection in the whole application, with fake buses (REQ-FDIR-001..006). */
#include <string.h>

#include "app/fdir.h"
#include "app/mode.h"
#include "app/obsw.h"
#include "app/params.h"
#include "app/ppu_mon.h"
#include "app/tmtc_ids.h"
#include "fake_hal_i2c.h"
#include "fake_hal_spi.h"
#include "fake_hal_uart.h"
#include "tm_capture.h"
#include "unity.h"

/* State of DENS-01 in a cycle. GOOD alternates by 1 pg/m3, which does not change the command. */
typedef enum { GOOD, NACK, TIMEOUT, NOT_READY, FLAG, RANGE } sensor_t;
#define CMD_UN 2669u /* for 200000 and 200001 pg/m3 */
#define NO_LIMIT UINT16_MAX

typedef struct {
    uint16_t id;
    uint8_t severity;
    uint8_t aux[8];
    size_t aux_len;
} event_rec_t;

static cap_tm_t tms[CAP_MAX_TM];
static event_rec_t s_events[64];
static size_t s_event_count;
static uint32_t s_now;
static uint16_t s_seq;

/* Simulated thruster: 1000 uN per cycle towards the last command, then limited by the air. */
static uint16_t s_output;
static uint16_t s_air;
static uint8_t s_ppu_flags;
static uint8_t s_ppu_code;

/* Keep the events sent since the last call. */
static void collect(void)
{
    const size_t n = cap_decode_all(tms, CAP_MAX_TM);
    for (size_t i = 0u; i < n; i++) {
        if (tms[i].pkt.service != SVC_EVENT) {
            continue;
        }
        TEST_ASSERT_LESS_THAN_size_t(sizeof s_events / sizeof s_events[0], s_event_count);
        event_rec_t *e = &s_events[s_event_count];
        s_event_count++;
        e->id = pkt_get_u16(tms[i].pkt.data);
        e->severity = tms[i].pkt.subtype;
        e->aux_len = tms[i].pkt.data_len - 2u;
        memcpy(e->aux, &tms[i].pkt.data[2], (e->aux_len < sizeof e->aux) ? e->aux_len : sizeof e->aux);
    }
    fake_uart_reset();
}

static void boot(void)
{
    const obsw_config_t cfg = { .fw_version = "test", .fw_build_id = 0u, .reset_cause = 0u };
    s_now = 0u;
    s_output = 0u;
    obsw_init(&cfg, s_now);
    collect();
    s_event_count = 0u;
}

static uint16_t last_command(void)
{
    const fake_spi_frame_t *f = fake_spi_last();
    return (f->tx[0] == 0x10u) ? pkt_get_u16(&f->tx[1]) : 0u;
}

static void tick(sensor_t sensor)
{
    const uint16_t target = last_command();
    if (s_output < target) {
        s_output = (uint16_t)(((target - s_output) > 1000) ? (s_output + 1000) : target);
    } else {
        s_output = (uint16_t)(((s_output - target) > 1000) ? (s_output - 1000) : target);
    }
    fake_spi_set_reply(s_ppu_flags, s_ppu_code, (s_output < s_air) ? s_output : s_air);

    fake_i2c_set_result(HAL_I2C_OK);
    fake_i2c_set_sample(0x01u, 200000u + ((s_now / OBSW_TICK_MS) & 1u));
    switch (sensor) {
    case NACK:
        fake_i2c_set_result(HAL_I2C_NACK);
        break;
    case TIMEOUT:
        fake_i2c_set_result(HAL_I2C_TIMEOUT);
        break;
    case NOT_READY:
        fake_i2c_set_sample(0x00u, 200000u);
        break;
    case FLAG:
        fake_i2c_set_sample(0x03u, 200000u);
        break;
    case RANGE:
        fake_i2c_set_sample(0x01u, 0xFFFFFFu);
        break;
    case GOOD:
    default:
        break;
    }
    s_now += OBSW_TICK_MS;
    obsw_tick(s_now);
    collect();
}

static void ticks(uint32_t n, sensor_t sensor)
{
    for (uint32_t i = 0u; i < n; i++) {
        tick(sensor);
    }
}

/* Send a mode TC. Returns whether it was accepted. */
static bool command_mode(uint8_t mode)
{
    fake_uart_reset();
    feed_tc(s_seq, SVC_MODE, SUB_MODE_SET, &mode, 1u, s_now);
    s_seq++;
    const size_t n = cap_decode_all(tms, CAP_MAX_TM);
    const size_t ok = cap_count(tms, n, SVC_VERIFICATION, SUB_ACCEPT_OK);
    const size_t fail = cap_count(tms, n, SVC_VERIFICATION, SUB_ACCEPT_FAIL);
    TEST_ASSERT_EQUAL_size_t(1u, ok + fail);
    if (fail == 1u) {
        TEST_ASSERT_EQUAL_UINT16(TC_FAIL_NOT_ALLOWED, pkt_get_u16(&tms[0].pkt.data[4]));
        TEST_ASSERT_EQUAL_UINT16(MODE_SAFE, pkt_get_u16(&tms[0].pkt.data[6]));
    }
    fake_uart_reset(); /* the events of a TC are not recorded */
    return ok == 1u;
}

/* Boot, command NOMINAL, and let the thrust settle. */
static void go_nominal(void)
{
    boot();
    tick(GOOD);
    TEST_ASSERT_TRUE(command_mode(MODE_NOMINAL));
    ticks(5u, GOOD);
    TEST_ASSERT_EQUAL_UINT16(CMD_UN, last_command());
    TEST_ASSERT_EQUAL_UINT16(CMD_UN, ppu_mon_state()->reply.thrust_un);
    TEST_ASSERT_EQUAL_size_t(0u, s_event_count);
}

static void expect_event(size_t i, uint16_t id, uint8_t severity, uint8_t a0, uint8_t a1)
{
    TEST_ASSERT_GREATER_THAN_size_t(i, s_event_count);
    TEST_ASSERT_EQUAL_HEX16(id, s_events[i].id);
    TEST_ASSERT_EQUAL_UINT8(severity, s_events[i].severity);
    TEST_ASSERT_EQUAL_size_t(2u, s_events[i].aux_len);
    TEST_ASSERT_EQUAL_UINT8(a0, s_events[i].aux[0]);
    TEST_ASSERT_EQUAL_UINT8(a1, s_events[i].aux[1]);
}

/* MODE_CHANGED NOMINAL -> SAFE, cause FDIR. */
static void expect_safe_event(size_t i)
{
    static const uint8_t aux[3] = { 2u, 1u, 1u };
    TEST_ASSERT_GREATER_THAN_size_t(i, s_event_count);
    TEST_ASSERT_EQUAL_HEX16(0x0002u, s_events[i].id);
    TEST_ASSERT_EQUAL_size_t(3u, s_events[i].aux_len);
    TEST_ASSERT_EQUAL_UINT8_ARRAY(aux, s_events[i].aux, 3u);
}

static void expect_cleared(size_t i, uint8_t bit)
{
    TEST_ASSERT_GREATER_THAN_size_t(i, s_event_count);
    TEST_ASSERT_EQUAL_HEX16(0x0107u, s_events[i].id);
    TEST_ASSERT_EQUAL_UINT8(1u, s_events[i].severity);
    TEST_ASSERT_EQUAL_size_t(1u, s_events[i].aux_len);
    TEST_ASSERT_EQUAL_HEX8(bit, s_events[i].aux[0]);
}

void setUp(void)
{
    fake_uart_reset();
    fake_i2c_reset();
    fake_spi_reset();
    s_event_count = 0u;
    s_air = NO_LIMIT;
    s_ppu_flags = 0u;
    s_ppu_code = 0u;
}
void tearDown(void) {}

/* REQ-FDIR-001, REQ-FDIR-002: the third failure, whatever the reason; zero thrust from the first. */
static void test_REQ_FDIR_001_every_reason_at_the_limit(void)
{
    static const struct {
        sensor_t sensor;
        uint8_t status;
    } k_cases[] = { { NOT_READY, 1u }, { NACK, 2u }, { TIMEOUT, 3u }, { FLAG, 5u }, { RANGE, 6u } };

    for (size_t c = 0u; c < (sizeof k_cases / sizeof k_cases[0]); c++) {
        setUp();
        go_nominal();
        for (uint32_t i = 1u; i <= 2u; i++) {
            tick(k_cases[c].sensor);
            TEST_ASSERT_EQUAL_UINT16(0u, last_command());
            TEST_ASSERT_EQUAL_INT(MODE_NOMINAL, mode_get());
            TEST_ASSERT_EQUAL_HEX8(0u, fdir_active());
        }
        TEST_ASSERT_EQUAL_size_t(0u, s_event_count);
        tick(k_cases[c].sensor);
        TEST_ASSERT_EQUAL_UINT16(0u, last_command());
        TEST_ASSERT_EQUAL_INT(MODE_SAFE, mode_get());
        TEST_ASSERT_EQUAL_HEX8(0x01u, fdir_active());
        TEST_ASSERT_EQUAL_size_t(2u, s_event_count);
        expect_event(0u, 0x0103u, 4u, k_cases[c].status, 3u);
        expect_safe_event(1u);
    }
}

/* REQ-FDIR-001: different reasons add up, and a valid value restarts the count. */
static void test_REQ_FDIR_001_mixed_reasons_and_consecutive_only(void)
{
    go_nominal();
    for (uint32_t i = 0u; i < 20u; i++) {
        tick(NACK);
        tick(RANGE);
        tick(GOOD);
    }
    TEST_ASSERT_EQUAL_INT(MODE_NOMINAL, mode_get());
    TEST_ASSERT_EQUAL_size_t(0u, s_event_count);
    tick(NACK);
    tick(RANGE);
    tick(FLAG);
    TEST_ASSERT_EQUAL_INT(MODE_SAFE, mode_get());
    expect_event(0u, 0x0103u, 4u, 5u, 3u);
}

/* REQ-FDIR-001, REQ-FDIR-005: in SAFE, one event when it starts, and no mode change. */
static void test_REQ_FDIR_005_reported_once_in_safe(void)
{
    boot();
    ticks(100u, NACK);
    TEST_ASSERT_EQUAL_size_t(1u, s_event_count);
    expect_event(0u, 0x0103u, 4u, 2u, 3u);
    TEST_ASSERT_EQUAL_INT(MODE_SAFE, mode_get());
}

/* REQ-FDIR-005: ends at the 10th good cycle in a row. NOMINAL is refused before, and needs a TC after. */
static void test_REQ_FDIR_005_clearing_and_nominal(void)
{
    go_nominal();
    ticks(3u, NACK);
    TEST_ASSERT_FALSE(command_mode(MODE_NOMINAL));
    ticks(9u, GOOD);
    TEST_ASSERT_FALSE(command_mode(MODE_NOMINAL));
    tick(NACK); /* starts the good count again */
    ticks(9u, GOOD);
    TEST_ASSERT_EQUAL_HEX8(0x01u, fdir_active());
    TEST_ASSERT_FALSE(command_mode(MODE_NOMINAL));
    TEST_ASSERT_TRUE(command_mode(MODE_SAFE)); /* only NOMINAL is blocked */
    TEST_ASSERT_EQUAL_size_t(2u, s_event_count);

    tick(GOOD);
    TEST_ASSERT_EQUAL_HEX8(0u, fdir_active());
    TEST_ASSERT_EQUAL_size_t(3u, s_event_count);
    expect_cleared(2u, 0x01u);
    ticks(20u, GOOD);
    TEST_ASSERT_EQUAL_INT(MODE_SAFE, mode_get());
    TEST_ASSERT_EQUAL_UINT16(0u, last_command());
    TEST_ASSERT_TRUE(command_mode(MODE_NOMINAL));
    tick(GOOD);
    TEST_ASSERT_EQUAL_UINT16(CMD_UN, last_command());
    TEST_ASSERT_EQUAL_size_t(3u, s_event_count);
}

/* REQ-FDIR-005: a flapping fault does not flood the link. */
static void test_REQ_FDIR_005_flapping(void)
{
    boot();
    ticks(3u, NACK);
    for (uint32_t i = 0u; i < 20u; i++) {
        ticks(9u, GOOD);
        ticks(3u, NACK);
    }
    TEST_ASSERT_EQUAL_size_t(1u, s_event_count);
}

/* REQ-FDIR-002: the 50th identical sample is invalid, so SAFE comes at the 52nd. */
static void test_REQ_FDIR_002_stuck_goes_to_safe(void)
{
    go_nominal();
    for (uint32_t i = 1u; i <= 52u; i++) {
        fake_i2c_set_sample(0x01u, 260000u);
        s_now += OBSW_TICK_MS;
        fake_spi_set_reply(0u, 0u, 3470u);
        TEST_ASSERT_EQUAL_INT(MODE_NOMINAL, mode_get());
        obsw_tick(s_now);
        collect();
        TEST_ASSERT_EQUAL_UINT16((i < 50u) ? 3470u : 0u, last_command());
    }
    TEST_ASSERT_EQUAL_INT(MODE_SAFE, mode_get());
    TEST_ASSERT_EQUAL_size_t(2u, s_event_count);
    expect_event(0u, 0x0103u, 4u, 7u, 3u);
    expect_safe_event(1u);
}

/* ICD §8.2: the limits are parameters, and a new one also applies to a count in progress. */
static void test_limits_are_parameters(void)
{
    go_nominal();
    params_set(PARAM_SENSOR_FAIL_LIMIT, 100u);
    ticks(99u, NACK);
    TEST_ASSERT_EQUAL_INT(MODE_NOMINAL, mode_get());
    params_set(PARAM_SENSOR_FAIL_LIMIT, 50u);
    tick(NACK);
    TEST_ASSERT_EQUAL_INT(MODE_SAFE, mode_get());
    expect_event(0u, 0x0103u, 4u, 2u, 100u);

    setUp();
    go_nominal();
    params_set(PARAM_PPU_FAIL_LIMIT, 1u);
    fake_spi_set_crc_error(0x01u);
    tick(GOOD);
    TEST_ASSERT_EQUAL_INT(MODE_SAFE, mode_get());
    expect_event(0u, 0x0105u, 4u, 2u, 1u);
}

/* REQ-FDIR-005: a device that failed its boot check is not monitored; the other one is. */
static void test_REQ_FDIR_005_failed_boot_check_not_monitored(void)
{
    fake_i2c_set_result(HAL_I2C_NACK);
    boot();
    ticks(100u, NACK);
    TEST_ASSERT_EQUAL_size_t(0u, s_event_count);
    TEST_ASSERT_EQUAL_HEX8(0u, fdir_active());
    s_ppu_flags = PPU01_FLAG_FAULT;
    s_ppu_code = 1u;
    tick(NACK);
    TEST_ASSERT_EQUAL_HEX8(0x02u, fdir_active());
    /* The end of that fault must not unblock NOMINAL: the boot check still failed. */
    s_ppu_flags = 0u;
    s_ppu_code = 0u;
    ticks(10u, NACK);
    TEST_ASSERT_EQUAL_HEX8(0u, fdir_active());
    TEST_ASSERT_FALSE(command_mode(MODE_NOMINAL));

    setUp();
    fake_spi_set_stuck(true, 0x00u);
    boot();
    ticks(100u, GOOD);
    TEST_ASSERT_EQUAL_size_t(0u, s_event_count);
    TEST_ASSERT_EQUAL_HEX8(0u, fdir_active());
}

/* REQ-FDIR-005: a reset clears the faults. */
static void test_reset_clears_the_faults(void)
{
    go_nominal();
    ticks(3u, NACK);
    fake_i2c_reset();
    boot();
    TEST_ASSERT_EQUAL_HEX8(0u, fdir_active());
    TEST_ASSERT_TRUE(command_mode(MODE_NOMINAL));
    ticks(2u, NACK); /* the count restarted too */
    TEST_ASSERT_EQUAL_INT(MODE_NOMINAL, mode_get());
}

/* REQ-FDIR-003: the first reply with FAULT. Invalid replies do not count either way. */
static void test_REQ_FDIR_003_ppu_fault(void)
{
    go_nominal();
    s_ppu_flags = PPU01_FLAG_FAULT;
    s_ppu_code = 2u;
    tick(GOOD);
    TEST_ASSERT_EQUAL_INT(MODE_SAFE, mode_get());
    TEST_ASSERT_EQUAL_HEX8(0x02u, fdir_active());
    TEST_ASSERT_EQUAL_size_t(2u, s_event_count);
    expect_event(0u, 0x0104u, 4u, 2u, 0x80u);
    expect_safe_event(1u);
    tick(GOOD);
    TEST_ASSERT_EQUAL_UINT16(0u, last_command());

    s_ppu_code = 3u; /* a new code: HK shows it, with no second event */
    ticks(5u, GOOD);
    TEST_ASSERT_EQUAL_HEX8(3u, ppu_mon_state()->reply.fault_code);
    TEST_ASSERT_FALSE(command_mode(MODE_NOMINAL));

    s_ppu_flags = 0u;
    s_ppu_code = 0u;
    ticks(5u, GOOD);
    fake_spi_set_crc_error(0x01u);
    ticks(2u, GOOD); /* neither good nor bad for the fault */
    fake_spi_set_crc_error(0x00u);
    ticks(4u, GOOD);
    TEST_ASSERT_EQUAL_HEX8(0x02u, fdir_active());
    TEST_ASSERT_EQUAL_size_t(2u, s_event_count);
    tick(GOOD);
    TEST_ASSERT_EQUAL_HEX8(0x00u, fdir_active());
    expect_cleared(2u, 0x02u);
    TEST_ASSERT_TRUE(command_mode(MODE_NOMINAL));
}

/* REQ-FDIR-004: the third invalid reply or rejected command in a row. */
static void test_REQ_FDIR_004_link_fault(void)
{
    go_nominal();
    for (uint32_t i = 0u; i < 10u; i++) {
        fake_spi_set_crc_error(0x01u);
        ticks(2u, GOOD);
        fake_spi_set_crc_error(0x00u);
        tick(GOOD);
    }
    TEST_ASSERT_EQUAL_INT(MODE_NOMINAL, mode_get());
    TEST_ASSERT_EQUAL_size_t(0u, s_event_count);

    fake_spi_set_crc_error(0x01u);
    ticks(2u, GOOD);
    fake_spi_set_crc_error(0x00u);
    s_ppu_flags = PPU01_FLAG_CMD_ERR;
    tick(GOOD);
    TEST_ASSERT_EQUAL_INT(MODE_SAFE, mode_get());
    TEST_ASSERT_EQUAL_HEX8(0x04u, fdir_active());
    TEST_ASSERT_EQUAL_size_t(2u, s_event_count);
    expect_event(0u, 0x0105u, 4u, 5u, 3u);
    expect_safe_event(1u);
    TEST_ASSERT_FALSE(command_mode(MODE_NOMINAL));
}

/* REQ-FDIR-005: for the link, a reply with FAULT is good, unless the command was also rejected. */
static void test_REQ_FDIR_005_link_and_fault_are_separate(void)
{
    boot();
    fake_spi_set_stuck(true, 0x00u);
    ticks(3u, GOOD);
    TEST_ASSERT_EQUAL_HEX8(0x04u, fdir_active());
    fake_spi_set_stuck(false, 0u);
    s_ppu_flags = PPU01_FLAG_FAULT;
    s_ppu_code = 1u;
    ticks(9u, GOOD);
    TEST_ASSERT_EQUAL_HEX8(0x06u, fdir_active());
    tick(GOOD);
    TEST_ASSERT_EQUAL_HEX8(0x02u, fdir_active());
    TEST_ASSERT_EQUAL_size_t(3u, s_event_count);
    expect_event(0u, 0x0105u, 4u, 2u, 3u);
    expect_event(1u, 0x0104u, 4u, 1u, 0x80u);
    expect_cleared(2u, 0x04u);

    s_ppu_flags = PPU01_FLAG_FAULT | PPU01_FLAG_CMD_ERR;
    ticks(3u, GOOD);
    TEST_ASSERT_EQUAL_HEX8(0x06u, fdir_active());
    expect_event(3u, 0x0105u, 4u, 4u, 3u);
}

/* REQ-FDIR-006: the longest ramp (0 to 6000 uN) is not a shortfall. */
static void test_REQ_FDIR_006_ramp_is_not_a_shortfall(void)
{
    boot();
    tick(GOOD);
    TEST_ASSERT_TRUE(command_mode(MODE_NOMINAL));
    uint32_t low_cycles = 0u;
    for (uint32_t i = 0u; i < 30u; i++) {
        const uint16_t prev_cmd = last_command();
        const uint16_t target = prev_cmd;
        s_output = (uint16_t)(((target - s_output) > 1000) ? (s_output + 1000) : target);
        fake_spi_set_reply(0u, 0u, s_output);
        if (((uint32_t)s_output * 10u) < ((uint32_t)prev_cmd * 9u)) {
            low_cycles++;
        }
        fake_i2c_set_sample(0x01u, 900000u + (i & 1u));
        s_now += OBSW_TICK_MS;
        obsw_tick(s_now);
        collect();
    }
    TEST_ASSERT_EQUAL_UINT16(6000u, last_command());
    TEST_ASSERT_EQUAL_UINT32(5u, low_cycles); /* ppu01.md §5 */
    TEST_ASSERT_EQUAL_size_t(0u, s_event_count);
}

/* REQ-FDIR-006: exact 90 % limit, the 10th cycle, no mode change, and the end. */
static void test_REQ_FDIR_006_limits_and_end(void)
{
    go_nominal();
    s_air = 2403u; /* 90.04 % of 2669 */
    ticks(30u, GOOD);
    TEST_ASSERT_EQUAL_size_t(0u, s_event_count);
    s_air = 2402u; /* 89.996 % */
    ticks(9u, GOOD);
    TEST_ASSERT_EQUAL_size_t(0u, s_event_count);
    tick(GOOD);
    TEST_ASSERT_EQUAL_size_t(1u, s_event_count);
    TEST_ASSERT_EQUAL_HEX16(0x0106u, s_events[0].id);
    TEST_ASSERT_EQUAL_UINT8(3u, s_events[0].severity);
    TEST_ASSERT_EQUAL_size_t(4u, s_events[0].aux_len);
    TEST_ASSERT_EQUAL_UINT16(CMD_UN, pkt_get_u16(&s_events[0].aux[0]));
    TEST_ASSERT_EQUAL_UINT16(2402u, pkt_get_u16(&s_events[0].aux[2]));

    ticks(50u, GOOD);
    TEST_ASSERT_EQUAL_INT(MODE_NOMINAL, mode_get());
    TEST_ASSERT_EQUAL_UINT16(CMD_UN, last_command());
    TEST_ASSERT_EQUAL_HEX8(0x08u, fdir_active());
    s_air = NO_LIMIT;
    ticks(9u, GOOD);
    TEST_ASSERT_EQUAL_size_t(1u, s_event_count);
    tick(GOOD);
    expect_cleared(1u, 0x08u);
    TEST_ASSERT_EQUAL_HEX8(0x00u, fdir_active());
}

/* REQ-FDIR-006: it ends in the first cycle outside NOMINAL, and never blocks NOMINAL. */
static void test_REQ_FDIR_006_leaving_nominal(void)
{
    go_nominal();
    s_air = 1000u;
    ticks(10u, GOOD);
    TEST_ASSERT_EQUAL_HEX8(0x08u, fdir_active());
    TEST_ASSERT_TRUE(command_mode(MODE_SAFE));
    TEST_ASSERT_TRUE(command_mode(MODE_NOMINAL)); /* active, but not blocking */
    tick(GOOD);
    TEST_ASSERT_EQUAL_size_t(1u, s_event_count);
    TEST_ASSERT_TRUE(command_mode(MODE_SAFE));
    tick(GOOD);
    TEST_ASSERT_EQUAL_size_t(2u, s_event_count);
    expect_cleared(1u, 0x08u);
    TEST_ASSERT_EQUAL_HEX8(0x00u, fdir_active());

    /* Back in NOMINAL, the count starts from zero. */
    TEST_ASSERT_TRUE(command_mode(MODE_NOMINAL));
    ticks(10u, GOOD); /* the first one follows a zero command */
    TEST_ASSERT_EQUAL_size_t(2u, s_event_count);
    tick(GOOD);
    TEST_ASSERT_EQUAL_size_t(3u, s_event_count);
    TEST_ASSERT_EQUAL_HEX16(0x0106u, s_events[2].id);
}

/* REQ-FDIR-006: a zero command restarts the count. An invalid reply does not count. */
static void test_REQ_FDIR_006_zero_command_and_invalid_reply(void)
{
    go_nominal();
    s_air = 1000u;
    ticks(8u, GOOD);
    tick(NACK); /* 9th low cycle, and a zero command */
    tick(GOOD); /* follows the zero command: not a shortfall */
    ticks(5u, GOOD);
    fake_spi_set_crc_error(0x01u);
    ticks(2u, GOOD);
    fake_spi_set_crc_error(0x00u);
    ticks(4u, GOOD);
    TEST_ASSERT_EQUAL_size_t(0u, s_event_count);
    tick(GOOD);
    TEST_ASSERT_EQUAL_size_t(1u, s_event_count);
    TEST_ASSERT_EQUAL_HEX16(0x0106u, s_events[0].id);
}

/* REQ-FDIR-005, REQ-MOD-003: HK reports the fault in the cycle where it starts. */
static void test_REQ_FDIR_005_hk_reports_active_faults(void)
{
    boot();
    params_set(PARAM_HK_PERIOD_MS, 100u);
    ticks(10u, GOOD); /* the new period starts after the current one */
    for (uint32_t i = 1u; i <= 3u; i++) {
        fake_i2c_set_result(HAL_I2C_NACK);
        s_now += OBSW_TICK_MS;
        obsw_tick(s_now);
        const size_t n = cap_decode_all(tms, CAP_MAX_TM);
        TEST_ASSERT_EQUAL_size_t(1u, cap_count(tms, n, SVC_HOUSEKEEPING, SUB_HK_REPORT));
        TEST_ASSERT_EQUAL_UINT8(SVC_HOUSEKEEPING, tms[0].pkt.service);
        TEST_ASSERT_EQUAL_HEX8((i < 3u) ? 0x00u : 0x01u, tms[0].pkt.data[40]);
        fake_uart_reset();
    }
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_REQ_FDIR_001_every_reason_at_the_limit);
    RUN_TEST(test_REQ_FDIR_001_mixed_reasons_and_consecutive_only);
    RUN_TEST(test_REQ_FDIR_005_reported_once_in_safe);
    RUN_TEST(test_REQ_FDIR_005_clearing_and_nominal);
    RUN_TEST(test_REQ_FDIR_005_flapping);
    RUN_TEST(test_REQ_FDIR_002_stuck_goes_to_safe);
    RUN_TEST(test_limits_are_parameters);
    RUN_TEST(test_REQ_FDIR_005_failed_boot_check_not_monitored);
    RUN_TEST(test_reset_clears_the_faults);
    RUN_TEST(test_REQ_FDIR_003_ppu_fault);
    RUN_TEST(test_REQ_FDIR_004_link_fault);
    RUN_TEST(test_REQ_FDIR_005_link_and_fault_are_separate);
    RUN_TEST(test_REQ_FDIR_006_ramp_is_not_a_shortfall);
    RUN_TEST(test_REQ_FDIR_006_limits_and_end);
    RUN_TEST(test_REQ_FDIR_006_leaving_nominal);
    RUN_TEST(test_REQ_FDIR_006_zero_command_and_invalid_reply);
    RUN_TEST(test_REQ_FDIR_005_hk_reports_active_faults);
    return UNITY_END();
}
