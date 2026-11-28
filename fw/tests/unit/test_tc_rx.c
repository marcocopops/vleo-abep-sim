/* Frame-level discard of bad TCs (ICD §3 FR-3/FR-4, REQ-LINK-002). */
#include <string.h>

#include "app/hk.h"
#include "app/mode.h"
#include "app/obsw.h"
#include "app/tmtc_ids.h"
#include "fake_hal_uart.h"
#include "services/cobs.h"
#include "services/crc16.h"
#include "tm_capture.h"
#include "unity.h"

static cap_tm_t tms[CAP_MAX_TM];
static uint32_t s_now;

void setUp(void)
{
    const obsw_config_t cfg = { .fw_version = "test", .fw_build_id = 0u, .reset_cause = 0u };
    s_now = 0u;
    obsw_init(&cfg, s_now);
    fake_uart_reset();
}
void tearDown(void) {}

/* Ping TC packet (not framed) with sequence count seq and the given APID. */
static size_t ping_packet(uint8_t *out, uint16_t apid, uint16_t seq)
{
    const pkt_t p = { .type = PKT_TYPE_TC, .apid = apid, .seq_count = seq, .service = 17u, .subtype = 1u };
    return pkt_encode(&p, out, PKT_MAX_LEN);
}

/* COBS-encode `pkt` and feed it with its delimiter. */
static void feed_packet(const uint8_t *pkt, size_t len)
{
    uint8_t f[PKT_FRAME_MAX_LEN + 8u];
    size_t n = 0u;
    TEST_ASSERT_EQUAL_INT(COBS_OK, cobs_encode(pkt, len, f, sizeof f - 1u, &n));
    f[n++] = 0u;
    feed_bytes(f, n, s_now);
}

/*
 * Common checks after feeding one bad frame: no verification report, the
 * discard counter went up by one, a LINK_ERRORS event was sent, and a valid
 * ping right after is still answered (the receiver resynchronised).
 */
static void expect_discarded(bool crc_error)
{
    size_t n = cap_decode_all(tms, CAP_MAX_TM);
    TEST_ASSERT_EQUAL_size_t_MESSAGE(0u, cap_count(tms, n, SVC_VERIFICATION, SUB_ACCEPT_OK), "no TM(1,1)");
    TEST_ASSERT_EQUAL_size_t_MESSAGE(0u, cap_count(tms, n, SVC_VERIFICATION, SUB_ACCEPT_FAIL), "no TM(1,2)");
    TEST_ASSERT_EQUAL_size_t(0u, cap_count(tms, n, SVC_TEST, SUB_ALIVE_REPORT));
    TEST_ASSERT_EQUAL_size_t_MESSAGE(1u, cap_count(tms, n, SVC_EVENT, SUB_EVENT_LOW), "LINK_ERRORS event");
    TEST_ASSERT_EQUAL_UINT16(1u, hk_get(HK_CNT_TC_DISCARDED));
    TEST_ASSERT_EQUAL_UINT16(crc_error ? 1u : 0u, hk_get(HK_CNT_LINK_CRC_ERRORS));
    TEST_ASSERT_EQUAL_UINT16(0u, hk_get(HK_CNT_TC_REJECTED));
    TEST_ASSERT_EQUAL_UINT16(0u, hk_get(HK_CNT_TC_ACCEPTED));

    fake_uart_reset();
    feed_tc(42u, SVC_TEST, SUB_ARE_YOU_ALIVE, NULL, 0u, s_now);
    n = cap_decode_all(tms, CAP_MAX_TM);
    TEST_ASSERT_EQUAL_size_t_MESSAGE(1u, cap_count(tms, n, SVC_TEST, SUB_ALIVE_REPORT), "resync: ping answered");
}

/* REQ-LINK-002 */
static void test_REQ_LINK_002_bad_cobs_discarded(void)
{
    const uint8_t bad[] = { 0x05, 0x18, 0x10, 0x00 }; /* code 05 runs past the delimiter */
    feed_bytes(bad, sizeof bad, s_now);
    expect_discarded(false);
}

/* REQ-LINK-002 */
static void test_REQ_LINK_002_bad_crc_discarded(void)
{
    uint8_t p[PKT_MAX_LEN];
    const size_t n = ping_packet(p, PKT_APID_OBSW, 1u);
    p[n - 1u] ^= 0x01u;
    feed_packet(p, n);
    expect_discarded(true);
}

/* REQ-LINK-002 */
static void test_REQ_LINK_002_bad_length_discarded(void)
{
    uint8_t p[PKT_MAX_LEN];
    const size_t n = ping_packet(p, PKT_APID_OBSW, 1u);
    pkt_put_u16(&p[4], (uint16_t)(pkt_get_u16(&p[4]) + 1u));
    pkt_put_u16(&p[n - 2u], crc16_ccitt_false(p, n - 2u)); /* only the length is wrong */
    feed_packet(p, n);
    expect_discarded(false);
}

/* REQ-LINK-002 */
static void test_REQ_LINK_002_unknown_apid_discarded(void)
{
    uint8_t p[PKT_MAX_LEN];
    const size_t n = ping_packet(p, 0x011u, 1u);
    feed_packet(p, n);
    expect_discarded(false);
}

/* REQ-LINK-002, FR-3 */
static void test_REQ_LINK_002_oversize_frame_discarded(void)
{
    uint8_t junk[300];
    memset(junk, 0x01, sizeof junk);
    feed_bytes(junk, sizeof junk, s_now);
    const uint8_t delim = 0u;
    feed_bytes(&delim, 1u, s_now);
    expect_discarded(false);
}

/* REQ-LINK-002: the TC is not executed. */
static void test_REQ_LINK_002_discarded_mode_tc_not_executed(void)
{
    uint8_t p[PKT_MAX_LEN];
    const uint8_t nominal = MODE_NOMINAL;
    const pkt_t tc = { .type = PKT_TYPE_TC, .apid = PKT_APID_OBSW, .service = SVC_MODE,
                       .subtype = SUB_MODE_SET, .data = &nominal, .data_len = 1u };
    const size_t n = pkt_encode(&tc, p, sizeof p);
    p[n - 2u] ^= 0x80u;
    feed_packet(p, n);
    TEST_ASSERT_EQUAL_INT(MODE_SAFE, mode_get());
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_REQ_LINK_002_bad_cobs_discarded);
    RUN_TEST(test_REQ_LINK_002_bad_crc_discarded);
    RUN_TEST(test_REQ_LINK_002_bad_length_discarded);
    RUN_TEST(test_REQ_LINK_002_unknown_apid_discarded);
    RUN_TEST(test_REQ_LINK_002_oversize_frame_discarded);
    RUN_TEST(test_REQ_LINK_002_discarded_mode_tc_not_executed);
    return UNITY_END();
}
