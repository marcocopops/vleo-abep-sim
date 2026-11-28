/* TM sender: sequence counts (REQ-LINK-005). */
#include "app/tm.h"
#include "fake_hal_uart.h"
#include "services/deframer.h"
#include "services/packet.h"
#include "unity.h"

void setUp(void)
{
    fake_uart_reset();
    tm_init();
}
void tearDown(void) {}

/* Sequence count of the last TM written to the fake UART. */
static uint16_t last_seq(void)
{
    size_t len = 0u;
    const uint8_t *tx = fake_uart_tx(&len);
    size_t start = len - 1u; /* tx[len-1] is the delimiter */
    while ((start > 0u) && (tx[start - 1u] != 0u)) {
        start--;
    }
    uint8_t buf[PKT_MAX_LEN];
    pkt_t p;
    TEST_ASSERT_EQUAL_INT(PKT_OK, pkt_decode_frame(&tx[start], len - 1u - start, buf, sizeof buf,
                                                   PKT_APID_OBSW, &p));
    return p.seq_count;
}

/* REQ-LINK-005 */
static void test_REQ_LINK_005_seq_count_wraps(void)
{
    for (uint32_t i = 0u; i < 16385u; i++) {
        if ((i % 4096u) == 0u) {
            fake_uart_reset(); /* keep the capture buffer small */
        }
        TEST_ASSERT_TRUE(tm_send(17u, 2u, NULL, 0u, i));
        TEST_ASSERT_EQUAL_UINT16((uint16_t)(i & 0x3FFFu), last_seq());
    }
    TEST_ASSERT_EQUAL_UINT16(1u, tm_next_seq_count()); /* 16385 sent: 0..0x3FFF, then 0 */
}

/* REQ-LINK-005: a TM that could not be queued does not consume a count. */
static void test_REQ_LINK_005_no_gap_when_tx_full(void)
{
    TEST_ASSERT_TRUE(tm_send(17u, 2u, NULL, 0u, 0u));
    fake_uart_set_full(true);
    TEST_ASSERT_FALSE(tm_send(17u, 2u, NULL, 0u, 0u));
    fake_uart_set_full(false);
    TEST_ASSERT_TRUE(tm_send(17u, 2u, NULL, 0u, 0u));
    TEST_ASSERT_EQUAL_UINT16(1u, last_seq());
}

static void test_too_long_tm_is_refused(void)
{
    static const uint8_t data[PKT_TM_MAX_DATA_LEN + 1u] = { 0 };
    TEST_ASSERT_TRUE(tm_send(5u, 1u, data, PKT_TM_MAX_DATA_LEN, 0u));
    TEST_ASSERT_FALSE(tm_send(5u, 1u, data, PKT_TM_MAX_DATA_LEN + 1u, 0u));
    TEST_ASSERT_EQUAL_UINT16(1u, tm_next_seq_count());
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_REQ_LINK_005_seq_count_wraps);
    RUN_TEST(test_REQ_LINK_005_no_gap_when_tx_full);
    RUN_TEST(test_too_long_tm_is_refused);
    return UNITY_END();
}
