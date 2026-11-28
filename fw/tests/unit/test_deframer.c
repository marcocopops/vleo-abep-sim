/* Deframer: FR-1 and FR-3 (ICD §3). */
#include "services/deframer.h"
#include "unity.h"

static deframer_t d;

void setUp(void)
{
    deframer_init(&d);
}
void tearDown(void) {}

static deframer_event_t push(uint8_t b, const uint8_t **f, size_t *n)
{
    return deframer_push(&d, b, f, n);
}

/* FR-1 */
static void test_empty_frames_are_ignored(void)
{
    const uint8_t *f = NULL;
    size_t n = 0u;
    TEST_ASSERT_EQUAL_INT(DEFRAMER_NONE, push(0x00, &f, &n));
    TEST_ASSERT_EQUAL_INT(DEFRAMER_NONE, push(0x00, &f, &n));
    TEST_ASSERT_EQUAL_INT(DEFRAMER_NONE, push(0x01, &f, &n));
    TEST_ASSERT_EQUAL_INT(DEFRAMER_FRAME, push(0x00, &f, &n));
    TEST_ASSERT_EQUAL_size_t(1u, n);
    TEST_ASSERT_EQUAL_HEX8(0x01, f[0]);
}

/* REQ-LINK-002, FR-3: 258 bytes accepted, 259 discarded once, then resync. */
static void test_REQ_LINK_002_oversize_frame_discarded_then_resync(void)
{
    const uint8_t *f = NULL;
    size_t n = 0u;
    for (size_t i = 0u; i < DEFRAMER_MAX_FRAME; i++) {
        TEST_ASSERT_EQUAL_INT(DEFRAMER_NONE, push(0x01, &f, &n));
    }
    TEST_ASSERT_EQUAL_INT(DEFRAMER_FRAME, push(0x00, &f, &n));
    TEST_ASSERT_EQUAL_size_t(258u, n);

    for (size_t i = 0u; i < DEFRAMER_MAX_FRAME; i++) {
        (void)push(0x01, &f, &n);
    }
    TEST_ASSERT_EQUAL_INT(DEFRAMER_OVERFLOW, push(0x01, &f, &n));
    TEST_ASSERT_EQUAL_INT(DEFRAMER_NONE, push(0x01, &f, &n)); /* reported once */
    TEST_ASSERT_EQUAL_INT(DEFRAMER_NONE, push(0x00, &f, &n)); /* end of discarded frame */
    TEST_ASSERT_EQUAL_INT(DEFRAMER_NONE, push(0x02, &f, &n));
    TEST_ASSERT_EQUAL_INT(DEFRAMER_FRAME, push(0x00, &f, &n));
    TEST_ASSERT_EQUAL_size_t(1u, n);
    TEST_ASSERT_EQUAL_HEX8(0x02, f[0]);
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_empty_frames_are_ignored);
    RUN_TEST(test_REQ_LINK_002_oversize_frame_discarded_then_resync);
    return UNITY_END();
}
