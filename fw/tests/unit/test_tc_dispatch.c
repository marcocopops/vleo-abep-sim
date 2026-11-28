/* TC acceptance and execution (ICD §6, §8; REQ-LINK-006). */
#include "app/events.h"
#include "app/hk.h"
#include "app/mode.h"
#include "app/obsw.h"
#include "app/params.h"
#include "app/tmtc_ids.h"
#include "fake_hal_uart.h"
#include "tm_capture.h"
#include "unity.h"

static cap_tm_t tms[CAP_MAX_TM];

void setUp(void)
{
    const obsw_config_t cfg = { .fw_version = "test", .fw_build_id = 0x1234ABCDu, .reset_cause = 0u };
    obsw_init(&cfg, 0u);
    fake_uart_reset(); /* drop the boot TM */
}
void tearDown(void) {}

/* The one verification report a TC produced: returns its subtype, checks the echo. */
static uint8_t only_report(size_t n, uint16_t seq, uint16_t *code, uint16_t *fail_data)
{
    size_t found = 0u;
    uint8_t subtype = 0u;
    for (size_t i = 0u; i < n; i++) {
        if (tms[i].pkt.service != SVC_VERIFICATION) {
            continue;
        }
        found++;
        subtype = tms[i].pkt.subtype;
        TEST_ASSERT_EQUAL_HEX16(0x1810u, pkt_get_u16(&tms[i].pkt.data[0])); /* TC packet ID */
        TEST_ASSERT_EQUAL_HEX16(0xC000u | seq, pkt_get_u16(&tms[i].pkt.data[2]));
        if (subtype == SUB_ACCEPT_FAIL) {
            TEST_ASSERT_EQUAL_size_t(8u, tms[i].pkt.data_len);
            *code = pkt_get_u16(&tms[i].pkt.data[4]);
            *fail_data = pkt_get_u16(&tms[i].pkt.data[6]);
        } else {
            TEST_ASSERT_EQUAL_size_t(4u, tms[i].pkt.data_len);
            *code = TC_FAIL_NONE;
            *fail_data = 0u;
        }
    }
    TEST_ASSERT_EQUAL_size_t_MESSAGE(1u, found, "exactly one verification report per TC");
    return subtype;
}

static void expect_reject(uint16_t seq, uint8_t service, uint8_t subtype, const uint8_t *data,
                          size_t len, uint16_t code, uint16_t fail_data)
{
    uint16_t c = 0u;
    uint16_t fd = 0u;
    fake_uart_reset();
    feed_tc(seq, service, subtype, data, len, 10u);
    const size_t n = cap_decode_all(tms, CAP_MAX_TM);
    TEST_ASSERT_EQUAL_UINT8(SUB_ACCEPT_FAIL, only_report(n, seq, &c, &fd));
    TEST_ASSERT_EQUAL_UINT16(code, c);
    TEST_ASSERT_EQUAL_UINT16(fail_data, fd);
    TEST_ASSERT_EQUAL_size_t_MESSAGE(1u, n, "a rejected TC produces nothing but TM(1,2)");
}

/* REQ-LINK-006, REQ-LINK-003 (logic): ping gets TM(1,1) then TM(17,2). */
static void test_REQ_LINK_006_accept_report_echoes_seq(void)
{
    uint16_t c = 0u;
    uint16_t fd = 0u;
    feed_tc(0x0123u, SVC_TEST, SUB_ARE_YOU_ALIVE, NULL, 0u, 10u);
    const size_t n = cap_decode_all(tms, CAP_MAX_TM);
    TEST_ASSERT_EQUAL_size_t(2u, n);
    TEST_ASSERT_EQUAL_UINT8(SUB_ACCEPT_OK, only_report(n, 0x0123u, &c, &fd));
    TEST_ASSERT_EQUAL_UINT8(SVC_VERIFICATION, tms[0].pkt.service); /* report first */
    TEST_ASSERT_EQUAL_UINT8(SVC_TEST, tms[1].pkt.service);
    TEST_ASSERT_EQUAL_UINT8(SUB_ALIVE_REPORT, tms[1].pkt.subtype);
    TEST_ASSERT_EQUAL_size_t(0u, tms[1].pkt.data_len);
    TEST_ASSERT_EQUAL_UINT16(1u, hk_get(HK_CNT_TC_ACCEPTED));
}

/* REQ-LINK-006: each acceptance failure, with its code and failure data. */
static void test_REQ_LINK_006_reject_report_echoes_seq(void)
{
    const uint8_t one = 0x00u;
    const uint8_t get_unknown[] = { 1u, 0x00u, 0x99u };
    const uint8_t get_bad_n[] = { 0u };
    const uint8_t set_ro[] = { 1u, 0x00u, 0x02u, 0u, 0u, 0u, 1u };
    const uint8_t set_bad_value[] = { 1u, 0x00u, 0x01u, 0u, 0u, 0x00u, 150u };
    const uint8_t mode_boot = MODE_BOOT;

    expect_reject(1u, 99u, 1u, NULL, 0u, TC_FAIL_BAD_SERVICE, 99u);
    expect_reject(2u, SVC_TEST, 9u, NULL, 0u, TC_FAIL_BAD_SUBTYPE, 9u);
    expect_reject(3u, SVC_TEST, SUB_ARE_YOU_ALIVE, &one, 1u, TC_FAIL_BAD_LENGTH, 1u);
    expect_reject(4u, SVC_PARAM, SUB_PARAM_GET, get_unknown, sizeof get_unknown, TC_FAIL_BAD_PARAM_ID, 0x0099u);
    expect_reject(5u, SVC_PARAM, SUB_PARAM_GET, get_bad_n, sizeof get_bad_n, TC_FAIL_BAD_LENGTH, 1u);
    expect_reject(6u, SVC_PARAM, SUB_PARAM_SET, set_ro, sizeof set_ro, TC_FAIL_NOT_ALLOWED, PARAM_FW_BUILD_ID);
    expect_reject(7u, SVC_PARAM, SUB_PARAM_SET, set_bad_value, sizeof set_bad_value, TC_FAIL_BAD_VALUE,
                  PARAM_HK_PERIOD_MS);
    expect_reject(8u, SVC_MODE, SUB_MODE_SET, &mode_boot, 1u, TC_FAIL_BAD_VALUE, MODE_BOOT);
    expect_reject(9u, SVC_MODE, SUB_MODE_SET, NULL, 0u, TC_FAIL_BAD_LENGTH, 0u);
    TEST_ASSERT_EQUAL_UINT16(9u, hk_get(HK_CNT_TC_REJECTED));
    TEST_ASSERT_EQUAL_UINT16(0u, hk_get(HK_CNT_TC_ACCEPTED));
}

/* ICD §6: a TM sent to the satellite is rejected with BAD_TYPE. */
static void test_tm_sent_to_satellite_is_bad_type(void)
{
    uint8_t frame[PKT_FRAME_MAX_LEN];
    const pkt_t tm = { .type = PKT_TYPE_TM, .apid = PKT_APID_OBSW, .seq_count = 5u,
                       .service = 17u, .subtype = 1u };
    const size_t len = pkt_encode_frame(&tm, frame, sizeof frame);
    feed_bytes(frame, len, 0u);
    const size_t n = cap_decode_all(tms, CAP_MAX_TM);
    TEST_ASSERT_EQUAL_size_t(1u, n);
    TEST_ASSERT_EQUAL_UINT8(SUB_ACCEPT_FAIL, tms[0].pkt.subtype);
    TEST_ASSERT_EQUAL_HEX16(0x0810u, pkt_get_u16(&tms[0].pkt.data[0]));
    TEST_ASSERT_EQUAL_UINT16(TC_FAIL_BAD_TYPE, pkt_get_u16(&tms[0].pkt.data[4]));
}

/* ICD §8.2: get returns values in request order. */
static void test_param_get_report(void)
{
    const uint8_t get[] = { 2u, 0x00u, 0x02u, 0x00u, 0x01u };
    feed_tc(1u, SVC_PARAM, SUB_PARAM_GET, get, sizeof get, 0u);
    const size_t n = cap_decode_all(tms, CAP_MAX_TM);
    TEST_ASSERT_EQUAL_size_t(2u, n);
    TEST_ASSERT_EQUAL_UINT8(SUB_PARAM_REPORT, tms[1].pkt.subtype);
    const uint8_t *d = tms[1].pkt.data;
    TEST_ASSERT_EQUAL_size_t(13u, tms[1].pkt.data_len);
    TEST_ASSERT_EQUAL_UINT8(2u, d[0]);
    TEST_ASSERT_EQUAL_UINT16(PARAM_FW_BUILD_ID, pkt_get_u16(&d[1]));
    TEST_ASSERT_EQUAL_HEX32(0x1234ABCDu, pkt_get_u32(&d[3]));
    TEST_ASSERT_EQUAL_UINT16(PARAM_HK_PERIOD_MS, pkt_get_u16(&d[7]));
    TEST_ASSERT_EQUAL_UINT32(1000u, pkt_get_u32(&d[9]));
}

/* ICD §8.2: set is all or nothing. */
static void test_param_set_all_or_nothing(void)
{
    const uint8_t set_ok[] = { 1u, 0x00u, 0x01u, 0u, 0u, 0x01u, 0xF4u };            /* 500 ms */
    const uint8_t set_mixed[] = { 2u, 0x00u, 0x01u, 0u, 0u, 0x07u, 0xD0u,            /* 2000 ms */
                                  0x00u, 0x01u, 0u, 0u, 0u, 0x05u };                 /* 5 ms: bad */
    feed_tc(1u, SVC_PARAM, SUB_PARAM_SET, set_ok, sizeof set_ok, 0u);
    TEST_ASSERT_EQUAL_UINT32(500u, params_get(PARAM_HK_PERIOD_MS));
    feed_tc(2u, SVC_PARAM, SUB_PARAM_SET, set_mixed, sizeof set_mixed, 0u);
    TEST_ASSERT_EQUAL_UINT32(500u, params_get(PARAM_HK_PERIOD_MS));
}

/* ICD §8.3: TM(1,1) first, then MODE_CHANGED; a repeated request sends no event. */
static void test_mode_change_order(void)
{
    const uint8_t nominal = MODE_NOMINAL;
    feed_tc(1u, SVC_MODE, SUB_MODE_SET, &nominal, 1u, 0u);
    size_t n = cap_decode_all(tms, CAP_MAX_TM);
    TEST_ASSERT_EQUAL_size_t(2u, n);
    TEST_ASSERT_EQUAL_UINT8(SVC_VERIFICATION, tms[0].pkt.service);
    TEST_ASSERT_EQUAL_UINT8(SUB_ACCEPT_OK, tms[0].pkt.subtype);
    TEST_ASSERT_EQUAL_UINT8(SVC_EVENT, tms[1].pkt.service);
    TEST_ASSERT_EQUAL_UINT16(EVT_MODE_CHANGED, pkt_get_u16(tms[1].pkt.data));
    TEST_ASSERT_EQUAL_UINT8(MODE_CAUSE_TC, tms[1].pkt.data[4]);

    fake_uart_reset();
    feed_tc(2u, SVC_MODE, SUB_MODE_SET, &nominal, 1u, 0u);
    n = cap_decode_all(tms, CAP_MAX_TM);
    TEST_ASSERT_EQUAL_size_t(1u, n);
    TEST_ASSERT_EQUAL_UINT8(SUB_ACCEPT_OK, tms[0].pkt.subtype);
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_REQ_LINK_006_accept_report_echoes_seq);
    RUN_TEST(test_REQ_LINK_006_reject_report_echoes_seq);
    RUN_TEST(test_tm_sent_to_satellite_is_bad_type);
    RUN_TEST(test_param_get_report);
    RUN_TEST(test_param_set_all_or_nothing);
    RUN_TEST(test_mode_change_order);
    return UNITY_END();
}
