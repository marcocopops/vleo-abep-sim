/* COBS (ICD §3). Published examples are covered by the golden vectors. */
#include <string.h>

#include "services/cobs.h"
#include "unity.h"

void setUp(void) {}
void tearDown(void) {}

static void roundtrip(const uint8_t *in, size_t len)
{
    uint8_t enc[COBS_MAX_ENCODED_LEN(600u)];
    uint8_t dec[600];
    size_t enc_len = 0u;
    size_t dec_len = 0u;

    TEST_ASSERT_EQUAL_INT(COBS_OK, cobs_encode(in, len, enc, sizeof enc, &enc_len));
    TEST_ASSERT_LESS_OR_EQUAL_size_t(COBS_MAX_ENCODED_LEN(len), enc_len);
    for (size_t i = 0u; i < enc_len; i++) {
        TEST_ASSERT_NOT_EQUAL_UINT8(0u, enc[i]);
    }
    TEST_ASSERT_EQUAL_INT(COBS_OK, cobs_decode(enc, enc_len, dec, sizeof dec, &dec_len));
    TEST_ASSERT_EQUAL_size_t(len, dec_len);
    if (len > 0u) {
        TEST_ASSERT_EQUAL_MEMORY(in, dec, len);
    }
}

/* REQ-LINK-001 */
static void test_REQ_LINK_001_cobs_roundtrip(void)
{
    uint8_t buf[600];

    roundtrip(NULL, 0u);
    memset(buf, 0, sizeof buf);
    for (size_t n = 1u; n <= 600u; n++) {
        roundtrip(buf, n); /* all zeros */
    }
    for (size_t i = 0u; i < sizeof buf; i++) {
        buf[i] = (uint8_t)((i % 255u) + 1u); /* no zeros: 254-byte block boundaries */
    }
    for (size_t n = 1u; n <= 600u; n++) {
        roundtrip(buf, n);
    }
    for (size_t i = 0u; i < sizeof buf; i++) {
        buf[i] = ((i % 7u) == 3u) ? 0u : (uint8_t)i; /* mixed */
    }
    for (size_t n = 1u; n <= 600u; n++) {
        roundtrip(buf, n);
    }
}

static void test_cobs_encode_rejects_small_output(void)
{
    const uint8_t in[] = { 0x11, 0x22, 0x00, 0x33 }; /* encodes to 5 bytes */
    uint8_t out[5];
    size_t len = 0u;
    for (size_t cap = 0u; cap < 5u; cap++) {
        TEST_ASSERT_EQUAL_INT(COBS_ERR_OUTPUT_TOO_SMALL, cobs_encode(in, sizeof in, out, cap, &len));
    }
    TEST_ASSERT_EQUAL_INT(COBS_OK, cobs_encode(in, sizeof in, out, 5u, &len));
    TEST_ASSERT_EQUAL_size_t(5u, len);
}

/* REQ-LINK-002: invalid encodings are reported, never decoded into garbage. */
static void test_REQ_LINK_002_cobs_decode_errors(void)
{
    uint8_t out[16];
    size_t len = 0u;
    const uint8_t zero_code[] = { 0x00 };
    const uint8_t zero_in_block[] = { 0x03, 0x11, 0x00 };
    const uint8_t truncated[] = { 0x04, 0x11, 0x22 };

    TEST_ASSERT_EQUAL_INT(COBS_ERR_EMPTY, cobs_decode(zero_code, 0u, out, sizeof out, &len));
    TEST_ASSERT_EQUAL_INT(COBS_ERR_ZERO_BYTE, cobs_decode(zero_code, sizeof zero_code, out, sizeof out, &len));
    TEST_ASSERT_EQUAL_INT(COBS_ERR_ZERO_BYTE, cobs_decode(zero_in_block, sizeof zero_in_block, out, sizeof out, &len));
    TEST_ASSERT_EQUAL_INT(COBS_ERR_TRUNCATED, cobs_decode(truncated, sizeof truncated, out, sizeof out, &len));
}

static void test_cobs_decode_rejects_small_output(void)
{
    const uint8_t enc[] = { 0x03, 0x11, 0x22, 0x02, 0x33 }; /* 4 bytes decoded */
    uint8_t out[4];
    size_t len = 0u;
    TEST_ASSERT_EQUAL_INT(COBS_ERR_OUTPUT_TOO_SMALL, cobs_decode(enc, sizeof enc, out, 3u, &len));
    TEST_ASSERT_EQUAL_INT(COBS_OK, cobs_decode(enc, sizeof enc, out, 4u, &len));
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_REQ_LINK_001_cobs_roundtrip);
    RUN_TEST(test_cobs_encode_rejects_small_output);
    RUN_TEST(test_REQ_LINK_002_cobs_decode_errors);
    RUN_TEST(test_cobs_decode_rejects_small_output);
    return UNITY_END();
}
