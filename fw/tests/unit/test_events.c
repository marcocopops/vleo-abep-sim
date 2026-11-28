/* Event queue and LINK_ERRORS rate limit (ICD §7.3). */
#include <string.h>

#include "app/events.h"
#include "app/hk.h"
#include "app/tm.h"
#include "app/tmtc_ids.h"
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
}
void tearDown(void) {}

static void test_queue_order_and_overflow(void)
{
    for (uint8_t i = 0u; i < EVENTS_QUEUE_LEN; i++) {
        TEST_ASSERT_TRUE(events_raise(SUB_EVENT_INFO, (uint16_t)(0x100u + i), &i, 1u));
    }
    TEST_ASSERT_FALSE(events_raise(SUB_EVENT_HIGH, 0x1FFu, NULL, 0u));
    TEST_ASSERT_EQUAL_UINT16(1u, hk_get(HK_CNT_EVENTS_DROPPED));
    events_flush(5u);
    const size_t n = cap_decode_all(tms, CAP_MAX_TM);
    TEST_ASSERT_EQUAL_size_t(EVENTS_QUEUE_LEN, n);
    for (uint8_t i = 0u; i < EVENTS_QUEUE_LEN; i++) {
        TEST_ASSERT_EQUAL_UINT8(SVC_EVENT, tms[i].pkt.service);
        TEST_ASSERT_EQUAL_UINT16(0x100u + i, pkt_get_u16(tms[i].pkt.data));
        TEST_ASSERT_EQUAL_UINT8(i, tms[i].pkt.data[2]);
    }
    TEST_ASSERT_EQUAL_UINT16(EVENTS_QUEUE_LEN, hk_get(HK_CNT_EVENTS_SENT));
}

static void test_aux_too_long_is_dropped(void)
{
    static const uint8_t aux[EVENTS_AUX_MAX + 1u] = { 0 };
    TEST_ASSERT_TRUE(events_raise(SUB_EVENT_INFO, 1u, aux, EVENTS_AUX_MAX));
    TEST_ASSERT_FALSE(events_raise(SUB_EVENT_INFO, 1u, aux, EVENTS_AUX_MAX + 1u));
}

static void test_log_event_text(void)
{
    TEST_ASSERT_TRUE(events_log("hello"));
    events_flush(0u);
    TEST_ASSERT_EQUAL_size_t(1u, cap_decode_all(tms, CAP_MAX_TM));
    TEST_ASSERT_EQUAL_UINT16(EVT_LOG, pkt_get_u16(tms[0].pkt.data));
    TEST_ASSERT_EQUAL_size_t(7u, tms[0].pkt.data_len);
    TEST_ASSERT_EQUAL_MEMORY("hello", &tms[0].pkt.data[2], 5u);
}

/* LINK_ERRORS: at most one per second, aggregating the errors in between. */
static void test_link_errors_rate_limited(void)
{
    events_link_error(true);
    events_flush(1000u); /* first one goes out at once */
    events_link_error(false);
    events_link_error(true);
    events_flush(1500u); /* too early */
    events_link_error(false);
    events_flush(1999u); /* still too early */
    events_flush(2000u); /* 1 s after the first: 3 discarded, 1 CRC */
    events_flush(4000u); /* nothing pending: nothing sent */

    const size_t n = cap_decode_all(tms, CAP_MAX_TM);
    TEST_ASSERT_EQUAL_size_t(2u, n);
    TEST_ASSERT_EQUAL_UINT8(SUB_EVENT_LOW, tms[0].pkt.subtype);
    TEST_ASSERT_EQUAL_UINT16(EVT_LINK_ERRORS, pkt_get_u16(&tms[0].pkt.data[0]));
    TEST_ASSERT_EQUAL_UINT16(1u, pkt_get_u16(&tms[0].pkt.data[2]));
    TEST_ASSERT_EQUAL_UINT16(1u, pkt_get_u16(&tms[0].pkt.data[4]));
    TEST_ASSERT_EQUAL_UINT32(2000u, tms[1].pkt.time_ms);
    TEST_ASSERT_EQUAL_UINT16(3u, pkt_get_u16(&tms[1].pkt.data[2]));
    TEST_ASSERT_EQUAL_UINT16(1u, pkt_get_u16(&tms[1].pkt.data[4]));
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_queue_order_and_overflow);
    RUN_TEST(test_aux_too_long_is_dropped);
    RUN_TEST(test_log_event_text);
    RUN_TEST(test_link_errors_rate_limited);
    return UNITY_END();
}
