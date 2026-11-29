/* Parameter table (ICD §8.2). */
#include "app/obsw.h"
#include "app/params.h"
#include "app/tmtc_ids.h"
#include "fake_hal_uart.h"
#include "tm_capture.h"
#include "unity.h"

static cap_tm_t tms[CAP_MAX_TM];

/* The writable parameters, with literal values from the ICD. */
static const struct {
    uint16_t id;
    uint32_t min;
    uint32_t max;
    uint32_t def;
} k_writable[] = {
    { 0x0001u, 100u, 10000u, 1000u },
    { 0x0100u, 1000u, 1000000u, 20000u },
    { 0x0110u, 1u, 100u, 3u },
    { 0x0111u, 20u, 1000u, 50u },
    { 0x0112u, 1u, 100u, 3u },
};
#define WRITABLE_COUNT (sizeof k_writable / sizeof k_writable[0])

void setUp(void)
{
    fake_uart_reset();
    params_init(0x1234ABCDu);
}
void tearDown(void) {}

static void test_defaults_and_limits(void)
{
    for (size_t i = 0u; i < WRITABLE_COUNT; i++) {
        const uint16_t id = k_writable[i].id;
        TEST_ASSERT_TRUE(params_exists(id));
        TEST_ASSERT_EQUAL_UINT32(k_writable[i].def, params_get(id));
        TEST_ASSERT_EQUAL_UINT16(TC_FAIL_NONE, params_check(id, k_writable[i].min));
        TEST_ASSERT_EQUAL_UINT16(TC_FAIL_NONE, params_check(id, k_writable[i].max));
        TEST_ASSERT_EQUAL_UINT16(TC_FAIL_BAD_VALUE, params_check(id, k_writable[i].min - 1u));
        TEST_ASSERT_EQUAL_UINT16(TC_FAIL_BAD_VALUE, params_check(id, k_writable[i].max + 1u));
        TEST_ASSERT_EQUAL_UINT16(TC_FAIL_BAD_VALUE, params_check(id, 0u));
        TEST_ASSERT_EQUAL_UINT16(TC_FAIL_BAD_VALUE, params_check(id, UINT32_MAX));
    }
    TEST_ASSERT_EQUAL_UINT16(TC_FAIL_BAD_VALUE, params_check(0x0001u, 150u)); /* not a multiple of 100 */
}

static void test_set_changes_one_value_and_init_restores_the_defaults(void)
{
    for (size_t i = 0u; i < WRITABLE_COUNT; i++) {
        params_set(k_writable[i].id, k_writable[i].max);
        for (size_t k = 0u; k < WRITABLE_COUNT; k++) {
            TEST_ASSERT_EQUAL_UINT32((k <= i) ? k_writable[k].max : k_writable[k].def,
                                     params_get(k_writable[k].id));
        }
    }
    params_init(0u);
    for (size_t i = 0u; i < WRITABLE_COUNT; i++) {
        TEST_ASSERT_EQUAL_UINT32(k_writable[i].def, params_get(k_writable[i].id));
    }
}

static void test_read_only_and_unknown(void)
{
    TEST_ASSERT_EQUAL_HEX32(0x1234ABCDu, params_get(0x0002u));
    TEST_ASSERT_EQUAL_UINT16(TC_FAIL_NOT_ALLOWED, params_check(0x0002u, 1u));
    params_set(0x0002u, 1u);
    TEST_ASSERT_EQUAL_HEX32(0x1234ABCDu, params_get(0x0002u));

    TEST_ASSERT_FALSE(params_exists(0x0101u));
    TEST_ASSERT_EQUAL_UINT32(0u, params_get(0x0101u));
    TEST_ASSERT_EQUAL_UINT16(TC_FAIL_BAD_PARAM_ID, params_check(0x0101u, 1u));
}

/* By TC: one bad entry and nothing changes; all good and all are set; one get reads all six. */
static void test_tc_set_is_all_or_nothing_and_get_reads_all(void)
{
    const obsw_config_t cfg = { .fw_version = "test", .fw_build_id = 7u, .reset_cause = 0u };
    uint8_t set[] = { 2u, 0x01u, 0x10u, 0u, 0u, 0u, 5u,   /* SENSOR_FAIL_LIMIT = 5 */
                      0x01u, 0x11u, 0u, 0u, 0u, 19u };    /* SENSOR_STUCK_LIMIT = 19: too low */
    const uint8_t get[] = { 6u, 0x00u, 0x01u, 0x00u, 0x02u, 0x01u, 0x00u,
                            0x01u, 0x10u, 0x01u, 0x11u, 0x01u, 0x12u };
    static const uint32_t expected[6] = { 1000u, 7u, 20000u, 5u, 20u, 3u };

    obsw_init(&cfg, 0u);
    feed_tc(0u, SVC_PARAM, SUB_PARAM_SET, set, sizeof set, 0u);
    TEST_ASSERT_EQUAL_UINT32(3u, params_get(PARAM_SENSOR_FAIL_LIMIT));
    set[12] = 20u;
    feed_tc(1u, SVC_PARAM, SUB_PARAM_SET, set, sizeof set, 0u);

    fake_uart_reset();
    feed_tc(2u, SVC_PARAM, SUB_PARAM_GET, get, sizeof get, 0u);
    TEST_ASSERT_EQUAL_size_t(2u, cap_decode_all(tms, CAP_MAX_TM));
    TEST_ASSERT_EQUAL_size_t(37u, tms[1].pkt.data_len);
    for (size_t i = 0u; i < 6u; i++) {
        TEST_ASSERT_EQUAL_UINT32(expected[i], pkt_get_u32(&tms[1].pkt.data[3u + (i * 6u)]));
    }
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_defaults_and_limits);
    RUN_TEST(test_set_changes_one_value_and_init_restores_the_defaults);
    RUN_TEST(test_read_only_and_unknown);
    RUN_TEST(test_tc_set_is_all_or_nothing_and_get_reads_all);
    return UNITY_END();
}
