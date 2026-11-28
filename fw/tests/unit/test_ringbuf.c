/* SPSC ring buffer (used between the UART ISR and the main loop). */
#include "services/ringbuf.h"
#include "unity.h"

static uint8_t storage[8];
static ringbuf_t rb;

void setUp(void)
{
    ringbuf_init(&rb, storage, sizeof storage);
}
void tearDown(void) {}

static void test_fill_and_drain(void)
{
    uint8_t b = 0u;
    TEST_ASSERT_FALSE(ringbuf_get(&rb, &b));
    for (uint8_t i = 0u; i < 8u; i++) {
        TEST_ASSERT_TRUE(ringbuf_put(&rb, i));
    }
    TEST_ASSERT_FALSE(ringbuf_put(&rb, 99u));
    TEST_ASSERT_EQUAL_UINT32(0u, ringbuf_free(&rb));
    for (uint8_t i = 0u; i < 8u; i++) {
        TEST_ASSERT_TRUE(ringbuf_get(&rb, &b));
        TEST_ASSERT_EQUAL_UINT8(i, b);
    }
    TEST_ASSERT_EQUAL_UINT32(8u, ringbuf_free(&rb));
}

/* Free-running indices stay correct when they wrap at 2^32. */
static void test_index_wrap(void)
{
    uint8_t b = 0u;
    rb.head = 0xFFFFFFFEu;
    rb.tail = 0xFFFFFFFEu;
    for (uint8_t i = 0u; i < 5u; i++) {
        TEST_ASSERT_TRUE(ringbuf_put(&rb, (uint8_t)(10u + i)));
    }
    TEST_ASSERT_EQUAL_UINT32(5u, ringbuf_used(&rb));
    for (uint8_t i = 0u; i < 5u; i++) {
        TEST_ASSERT_TRUE(ringbuf_get(&rb, &b));
        TEST_ASSERT_EQUAL_UINT8(10u + i, b);
    }
    TEST_ASSERT_EQUAL_UINT32(0u, ringbuf_used(&rb));
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_fill_and_drain);
    RUN_TEST(test_index_wrap);
    return UNITY_END();
}
