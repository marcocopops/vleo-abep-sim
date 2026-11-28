/* Housekeeping SID 1 (ICD §7.2, REQ-LINK-004, REQ-SENS-001). */
#include <string.h>

#include "app/hk.h"
#include "services/packet.h"
#include "unity.h"

static const dens_mon_state_t k_dens = {
    .density = 0x00ABCDEFu, .status = DENS01_OUT_OF_RANGE, .read_failures = 0x1234u,
};

void setUp(void)
{
    hk_init();
}
void tearDown(void) {}

/* REQ-LINK-004: mode, uptime, accepted/rejected/discarded counters at the ICD offsets. */
static void test_REQ_LINK_004_hk_sid1_layout(void)
{
    uint8_t out[HK_SID1_LEN];
    hk_count(HK_CNT_TC_ACCEPTED);
    hk_count(HK_CNT_TC_ACCEPTED);
    hk_count(HK_CNT_TC_ACCEPTED);
    hk_count(HK_CNT_TC_REJECTED);
    hk_count(HK_CNT_TC_DISCARDED);
    hk_count(HK_CNT_TC_DISCARDED);
    hk_count(HK_CNT_LINK_CRC_ERRORS);
    for (int i = 0; i < 4; i++) {
        hk_count(HK_CNT_EVENTS_SENT);
    }
    hk_count(HK_CNT_EVENTS_DROPPED);

    TEST_ASSERT_EQUAL_size_t(28u, hk_build_sid1(out, sizeof out, MODE_NOMINAL, 0x00012345u, &k_dens));
    TEST_ASSERT_EQUAL_UINT8(1u, out[0]);                   /* SID */
    TEST_ASSERT_EQUAL_UINT8(2u, out[1]);                   /* mode NOMINAL */
    TEST_ASSERT_EQUAL_UINT16(0u, pkt_get_u16(&out[2]));    /* reserved */
    TEST_ASSERT_EQUAL_UINT32(0x00012345u, pkt_get_u32(&out[4]));
    TEST_ASSERT_EQUAL_UINT16(3u, pkt_get_u16(&out[8]));    /* tc_accepted */
    TEST_ASSERT_EQUAL_UINT16(1u, pkt_get_u16(&out[10]));   /* tc_rejected */
    TEST_ASSERT_EQUAL_UINT16(2u, pkt_get_u16(&out[12]));   /* tc_discarded */
    TEST_ASSERT_EQUAL_UINT16(1u, pkt_get_u16(&out[14]));   /* link_crc_errors */
    TEST_ASSERT_EQUAL_UINT16(4u, pkt_get_u16(&out[16]));   /* events_sent */
    TEST_ASSERT_EQUAL_UINT16(1u, pkt_get_u16(&out[18]));   /* events_dropped */
}

/* REQ-SENS-001: the M2 fields are appended after the 20 bytes of M1. */
static void test_REQ_SENS_001_hk_sid1_density_fields(void)
{
    uint8_t out[HK_SID1_LEN];
    memset(out, 0xFF, sizeof out);
    TEST_ASSERT_EQUAL_size_t(28u, hk_build_sid1(out, sizeof out, MODE_SAFE, 0u, &k_dens));
    TEST_ASSERT_EQUAL_HEX32(0x00ABCDEFu, pkt_get_u32(&out[20]));
    TEST_ASSERT_EQUAL_UINT8(6u, out[24]);                  /* OUT_OF_RANGE */
    TEST_ASSERT_EQUAL_UINT8(0u, out[25]);                  /* reserved */
    TEST_ASSERT_EQUAL_HEX16(0x1234u, pkt_get_u16(&out[26]));
}

static void test_counters_saturate(void)
{
    for (uint32_t i = 0u; i < 70000u; i++) {
        hk_count(HK_CNT_TC_DISCARDED);
    }
    TEST_ASSERT_EQUAL_UINT16(65535u, hk_get(HK_CNT_TC_DISCARDED));
}

static void test_small_buffer_refused(void)
{
    uint8_t out[HK_SID1_LEN];
    TEST_ASSERT_EQUAL_size_t(0u, hk_build_sid1(out, HK_SID1_LEN - 1u, MODE_SAFE, 0u, &k_dens));
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_REQ_LINK_004_hk_sid1_layout);
    RUN_TEST(test_REQ_SENS_001_hk_sid1_density_fields);
    RUN_TEST(test_counters_saturate);
    RUN_TEST(test_small_buffer_refused);
    return UNITY_END();
}
