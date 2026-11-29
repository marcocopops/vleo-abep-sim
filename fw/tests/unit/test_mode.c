/* Mode manager (ICD §8.3; REQ-MOD-001, REQ-MOD-002, REQ-MOD-004, REQ-FDIR-001..004). */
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

void setUp(void)
{
    fake_uart_reset();
    tm_init();
    hk_init();
    events_init();
    mode_init();
}
void tearDown(void) {}

/* REQ-MOD-001 */
static void test_REQ_MOD_001_boot_goes_to_safe(void)
{
    TEST_ASSERT_EQUAL_INT(MODE_BOOT, mode_get());
    mode_boot_complete();
    TEST_ASSERT_EQUAL_INT(MODE_SAFE, mode_get());
    events_flush(0u);
    const size_t n = cap_decode_all(tms, CAP_MAX_TM);
    TEST_ASSERT_EQUAL_size_t(1u, n);
    TEST_ASSERT_EQUAL_UINT16(EVT_MODE_CHANGED, pkt_get_u16(tms[0].pkt.data));
    TEST_ASSERT_EQUAL_UINT8(MODE_BOOT, tms[0].pkt.data[2]);
    TEST_ASSERT_EQUAL_UINT8(MODE_SAFE, tms[0].pkt.data[3]);
    TEST_ASSERT_EQUAL_UINT8(MODE_CAUSE_BOOT, tms[0].pkt.data[4]);
}

/* REQ-MOD-002: SAFE is left for NOMINAL only through an accepted mode TC. */
static void test_REQ_MOD_002_safe_to_nominal_only_by_tc(void)
{
    const obsw_config_t cfg = { .fw_version = "test", .fw_build_id = 0u, .reset_cause = 0u };
    obsw_init(&cfg, 0u);
    for (uint32_t t = 1u; t <= 1000u; t++) {
        /* The value changes, as with a real sensor. Otherwise it is stuck (REQ-FDIR-002). */
        fake_i2c_set_sample(0x01u, 200000u + (t & 1u));
        obsw_tick(t * OBSW_TICK_MS);
        TEST_ASSERT_EQUAL_INT(MODE_SAFE, mode_get());
    }
    const uint8_t nominal = MODE_NOMINAL;
    feed_tc(0u, SVC_MODE, SUB_MODE_SET, &nominal, 1u, 100001u);
    TEST_ASSERT_EQUAL_INT(MODE_NOMINAL, mode_get());
}

/* REQ-MOD-004: every (current, requested) pair against the ICD §8.3 table. */
static void test_REQ_MOD_004_transition_table(void)
{
    /* expected[current][requested]: 0 = accepted no change, 1 = accepted change,
     * 'V' = BAD_VALUE, 'N' = NOT_ALLOWED. Requested 0..5 (4 and 5 are out of range). */
    static const char expected[3][6] = {
        /* BOOT    */ { 'V', 'N', 'N', 'V', 'V', 'V' },
        /* SAFE    */ { 'V', 0, 1, 'V', 'V', 'V' },
        /* NOMINAL */ { 'V', 1, 0, 'V', 'V', 'V' },
    };
    for (uint8_t cur = 0u; cur < 3u; cur++) {
        for (uint8_t req = 0u; req < 6u; req++) {
            mode_init();
            if (cur >= MODE_SAFE) {
                mode_boot_complete();
            }
            if (cur == MODE_NOMINAL) {
                uint16_t fd0 = 0u;
                TEST_ASSERT_EQUAL_UINT16(TC_FAIL_NONE, mode_request(MODE_NOMINAL, &fd0));
            }
            TEST_ASSERT_EQUAL_INT(cur, mode_get());
            uint16_t fd = 0xFFFFu;
            const uint16_t code = mode_request(req, &fd);
            switch (expected[cur][req]) {
            case 0:
                TEST_ASSERT_EQUAL_UINT16(TC_FAIL_NONE, code);
                TEST_ASSERT_EQUAL_INT(cur, mode_get());
                break;
            case 1:
                TEST_ASSERT_EQUAL_UINT16(TC_FAIL_NONE, code);
                TEST_ASSERT_EQUAL_INT(req, mode_get());
                break;
            case 'V':
                TEST_ASSERT_EQUAL_UINT16(TC_FAIL_BAD_VALUE, code);
                TEST_ASSERT_EQUAL_UINT16(req, fd);
                TEST_ASSERT_EQUAL_INT(cur, mode_get());
                break;
            default:
                TEST_ASSERT_EQUAL_UINT16(TC_FAIL_NOT_ALLOWED, code);
                TEST_ASSERT_EQUAL_UINT16(cur, fd);
                TEST_ASSERT_EQUAL_INT(cur, mode_get());
                break;
            }
        }
    }
}

/* REQ-FDIR-001..004: NOMINAL -> SAFE with cause FDIR, and no change or event in the other modes. */
static void test_REQ_FDIR_fault_goes_to_safe(void)
{
    uint16_t fd = 0u;
    mode_fdir_safe();
    TEST_ASSERT_EQUAL_INT(MODE_BOOT, mode_get());
    mode_boot_complete();
    mode_fdir_safe();
    TEST_ASSERT_EQUAL_INT(MODE_SAFE, mode_get());
    TEST_ASSERT_EQUAL_UINT16(TC_FAIL_NONE, mode_request(MODE_NOMINAL, &fd));
    mode_fdir_safe();
    TEST_ASSERT_EQUAL_INT(MODE_SAFE, mode_get());
    events_flush(0u);
    TEST_ASSERT_EQUAL_size_t(3u, cap_decode_all(tms, CAP_MAX_TM)); /* boot, TC, FDIR */
    TEST_ASSERT_EQUAL_UINT8(MODE_NOMINAL, tms[2].pkt.data[2]);
    TEST_ASSERT_EQUAL_UINT8(MODE_SAFE, tms[2].pkt.data[3]);
    TEST_ASSERT_EQUAL_UINT8(MODE_CAUSE_FDIR, tms[2].pkt.data[4]);
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_REQ_MOD_001_boot_goes_to_safe);
    RUN_TEST(test_REQ_MOD_002_safe_to_nominal_only_by_tc);
    RUN_TEST(test_REQ_MOD_004_transition_table);
    RUN_TEST(test_REQ_FDIR_fault_goes_to_safe);
    return UNITY_END();
}
