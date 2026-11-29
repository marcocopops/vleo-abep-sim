/* Control law v1 (REQ-CTL-001, REQ-CTL-002, REQ-CTL-003, REQ-MOD-003). */
#include "app/ctrl.h"
#include "app/events.h"
#include "app/hk.h"
#include "app/params.h"
#include "app/tm.h"
#include "app/tmtc_ids.h"
#include "fake_hal_uart.h"
#include "tm_capture.h"
#include "unity.h"

static cap_tm_t tms[CAP_MAX_TM];

static uint16_t step(obsw_mode_t mode, uint32_t density, dens01_status_t status)
{
    const dens_mon_state_t dens = { .density = density, .status = status, .read_failures = 0u };
    return ctrl_step(mode, &dens);
}

static uint16_t nominal(uint32_t density)
{
    return step(MODE_NOMINAL, density, DENS01_OK);
}

/* INSUFFICIENT_INTAKE events sent since the last call. */
static size_t intake_events(void)
{
    events_flush(0u);
    const size_t n = cap_decode_all(tms, CAP_MAX_TM);
    for (size_t i = 0u; i < n; i++) {
        TEST_ASSERT_EQUAL_UINT16(EVT_INSUFFICIENT_INTAKE, pkt_get_u16(tms[i].pkt.data));
    }
    fake_uart_reset();
    return n;
}

void setUp(void)
{
    fake_uart_reset();
    tm_init();
    hk_init();
    events_init();
    params_init(0u);
    ctrl_init();
}
void tearDown(void) {}

/* REQ-CTL-001: density x 13345 pN per pg/m3, rounded to 1 uN. */
static void test_REQ_CTL_001_drag_compensation(void)
{
    TEST_ASSERT_EQUAL_UINT16(2669u, nominal(200000u));  /* average at 200 km */
    TEST_ASSERT_EQUAL_UINT16(3470u, nominal(260000u));  /* day side */
    TEST_ASSERT_EQUAL_UINT16(1868u, nominal(140000u));  /* night side */
    TEST_ASSERT_EQUAL_UINT16(267u, nominal(20044u));    /* 267.49 */
    TEST_ASSERT_EQUAL_UINT16(268u, nominal(20045u));    /* 267.50 */
}

/* REQ-CTL-001: never use an older value when this cycle has no valid measurement. */
static void test_REQ_CTL_001_zero_without_a_valid_measurement(void)
{
    static const dens01_status_t k_bad[] = {
        DENS01_NOT_READY, DENS01_NACK, DENS01_TIMEOUT,
        DENS01_BAD_ID, DENS01_FAULT, DENS01_OUT_OF_RANGE,
    };
    for (size_t i = 0u; i < (sizeof k_bad / sizeof k_bad[0]); i++) {
        TEST_ASSERT_EQUAL_UINT16(2669u, nominal(200000u));
        TEST_ASSERT_EQUAL_UINT16(0u, step(MODE_NOMINAL, 200000u, k_bad[i]));
        /* An old value below the limit is not a measurement either: no event. */
        TEST_ASSERT_EQUAL_UINT16(0u, step(MODE_NOMINAL, 5000u, k_bad[i]));
    }
    TEST_ASSERT_EQUAL_size_t(0u, intake_events());
}

/* REQ-CTL-002: including the largest valid density, whose product needs 64 bits. */
static void test_REQ_CTL_002_saturation(void)
{
    TEST_ASSERT_EQUAL_UINT16(5999u, nominal(449560u));  /* 5999.38 */
    TEST_ASSERT_EQUAL_UINT16(6000u, nominal(449607u));  /* 6000.01 */
    TEST_ASSERT_EQUAL_UINT16(6000u, nominal(449645u));  /* 6000.51: 6001 without the limit */
    TEST_ASSERT_EQUAL_UINT16(6000u, nominal(4910903u)); /* 65536.0: 0 if cut to 16 bits first */
    TEST_ASSERT_EQUAL_UINT16(6000u, nominal(DENS01_VALID_MAX));
    TEST_ASSERT_EQUAL_UINT16(6000u, nominal(UINT32_MAX));
}

/* REQ-MOD-003: zero in SAFE (and in the other modes), without events. */
static void test_REQ_MOD_003_zero_outside_nominal(void)
{
    static const obsw_mode_t k_modes[] = { MODE_BOOT, MODE_SAFE, MODE_LOW_POWER };
    for (size_t i = 0u; i < (sizeof k_modes / sizeof k_modes[0]); i++) {
        TEST_ASSERT_EQUAL_UINT16(0u, step(k_modes[i], 200000u, DENS01_OK));
        TEST_ASSERT_EQUAL_UINT16(0u, step(k_modes[i], 5000u, DENS01_OK));
    }
    TEST_ASSERT_EQUAL_size_t(0u, intake_events());
}

/* REQ-CTL-003: zero below DENSITY_MIN, with one event that carries both values. */
static void test_REQ_CTL_003_below_the_minimum(void)
{
    TEST_ASSERT_EQUAL_UINT16(267u, nominal(20001u));
    TEST_ASSERT_EQUAL_UINT16(267u, nominal(20000u)); /* not below the limit */
    TEST_ASSERT_EQUAL_size_t(0u, intake_events());

    TEST_ASSERT_EQUAL_UINT16(0u, nominal(19999u));
    events_flush(0u);
    TEST_ASSERT_EQUAL_size_t(1u, cap_decode_all(tms, CAP_MAX_TM));
    TEST_ASSERT_EQUAL_UINT8(SVC_EVENT, tms[0].pkt.service);
    TEST_ASSERT_EQUAL_UINT8(SUB_EVENT_MEDIUM, tms[0].pkt.subtype);
    TEST_ASSERT_EQUAL_size_t(10u, tms[0].pkt.data_len);
    TEST_ASSERT_EQUAL_HEX16(0x0102u, pkt_get_u16(&tms[0].pkt.data[0]));
    TEST_ASSERT_EQUAL_UINT32(19999u, pkt_get_u32(&tms[0].pkt.data[2]));
    TEST_ASSERT_EQUAL_UINT32(20000u, pkt_get_u32(&tms[0].pkt.data[6]));
}

/*
 * REQ-CTL-003: noise around the limit changes the thrust but not the number of
 * events. The condition ends at 110 % of DENSITY_MIN.
 */
static void test_REQ_CTL_003_event_hysteresis(void)
{
    for (uint32_t i = 0u; i < 20u; i++) {
        TEST_ASSERT_EQUAL_UINT16(0u, nominal(19990u));
        TEST_ASSERT_EQUAL_UINT16(267u, nominal(20010u));
    }
    TEST_ASSERT_EQUAL_size_t(1u, intake_events());

    (void)nominal(21999u);
    (void)nominal(19999u);
    TEST_ASSERT_EQUAL_size_t(0u, intake_events());

    (void)nominal(22000u);
    (void)nominal(19999u);
    TEST_ASSERT_EQUAL_size_t(1u, intake_events());

    /* An invalid reading does not end the condition. */
    (void)step(MODE_NOMINAL, 200000u, DENS01_NACK);
    (void)nominal(19999u);
    TEST_ASSERT_EQUAL_size_t(0u, intake_events());
}

/* REQ-CTL-003: leaving NOMINAL ends the condition, even between two ticks. */
static void test_REQ_CTL_003_leaving_nominal_ends_the_condition(void)
{
    (void)nominal(10000u);
    (void)step(MODE_SAFE, 10000u, DENS01_OK);
    TEST_ASSERT_EQUAL_size_t(1u, intake_events());
    (void)nominal(10000u);
    TEST_ASSERT_EQUAL_size_t(1u, intake_events());

    ctrl_note_mode(MODE_NOMINAL); /* a TC that does not leave NOMINAL */
    (void)nominal(10000u);
    TEST_ASSERT_EQUAL_size_t(0u, intake_events());

    ctrl_note_mode(MODE_SAFE);
    ctrl_note_mode(MODE_NOMINAL);
    (void)nominal(10000u);
    TEST_ASSERT_EQUAL_size_t(1u, intake_events());
}

/* REQ-CTL-003: the limit, its 110 % and the event all follow the DENSITY_MIN parameter. */
static void test_REQ_CTL_003_limit_is_a_parameter(void)
{
    params_set(PARAM_DENSITY_MIN, 250000u);
    TEST_ASSERT_EQUAL_UINT16(0u, nominal(249999u));
    events_flush(0u);
    TEST_ASSERT_EQUAL_size_t(1u, cap_decode_all(tms, CAP_MAX_TM));
    TEST_ASSERT_EQUAL_UINT32(249999u, pkt_get_u32(&tms[0].pkt.data[2]));
    TEST_ASSERT_EQUAL_UINT32(250000u, pkt_get_u32(&tms[0].pkt.data[6]));
    fake_uart_reset();

    TEST_ASSERT_EQUAL_UINT16(3336u, nominal(250000u)); /* 3336.25 */
    (void)nominal(274999u); /* just below 110 %: the condition has not ended */
    (void)nominal(249999u);
    TEST_ASSERT_EQUAL_size_t(0u, intake_events());
    (void)nominal(275000u);
    (void)nominal(249999u);
    TEST_ASSERT_EQUAL_size_t(1u, intake_events());
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_REQ_CTL_001_drag_compensation);
    RUN_TEST(test_REQ_CTL_001_zero_without_a_valid_measurement);
    RUN_TEST(test_REQ_CTL_002_saturation);
    RUN_TEST(test_REQ_MOD_003_zero_outside_nominal);
    RUN_TEST(test_REQ_CTL_003_below_the_minimum);
    RUN_TEST(test_REQ_CTL_003_event_hysteresis);
    RUN_TEST(test_REQ_CTL_003_leaving_nominal_ends_the_condition);
    RUN_TEST(test_REQ_CTL_003_limit_is_a_parameter);
    return UNITY_END();
}
