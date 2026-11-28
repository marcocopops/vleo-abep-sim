/* Packet codec (ICD §4). */
#include <string.h>

#include "services/crc16.h"
#include "services/packet.h"
#include "unity.h"

void setUp(void) {}
void tearDown(void) {}

static void fix_crc(uint8_t *p, size_t len)
{
    pkt_put_u16(&p[len - 2u], crc16_ccitt_false(p, len - 2u));
}

/* REQ-LINK-001 */
static void test_REQ_LINK_001_header_fields(void)
{
    const uint8_t data[] = { 0xAA, 0x00, 0xBB };
    const pkt_t tm = {
        .type = PKT_TYPE_TM, .apid = 0x010u, .seq_count = 0x2345u, .service = 3u, .subtype = 25u,
        .time_ms = 0x01020304u, .data = data, .data_len = sizeof data,
    };
    uint8_t out[PKT_MAX_LEN];
    const size_t n = pkt_encode(&tm, out, sizeof out);

    TEST_ASSERT_EQUAL_size_t(PKT_TM_MIN_LEN + 3u, n);
    TEST_ASSERT_EQUAL_HEX8(0x08, out[0]); /* version 0, TM, sec. header flag, APID high bits */
    TEST_ASSERT_EQUAL_HEX8(0x10, out[1]);
    TEST_ASSERT_EQUAL_HEX8(0xE3, out[2]); /* sequence flags 0b11 + count 0x2345 */
    TEST_ASSERT_EQUAL_HEX8(0x45, out[3]);
    TEST_ASSERT_EQUAL_UINT16(n - 6u - 1u, pkt_get_u16(&out[4])); /* data field length - 1 */
    TEST_ASSERT_EQUAL_UINT8(3u, out[6]);
    TEST_ASSERT_EQUAL_UINT8(25u, out[7]);
    TEST_ASSERT_EQUAL_HEX32(0x01020304u, pkt_get_u32(&out[8])); /* big-endian time */
    TEST_ASSERT_EQUAL_HEX8_ARRAY(data, &out[12], 3u);
    TEST_ASSERT_EQUAL_HEX16(0x0000u, crc16_ccitt_false(out, n));

    pkt_t back;
    TEST_ASSERT_EQUAL_INT(PKT_OK, pkt_decode(out, n, &back));
    TEST_ASSERT_EQUAL_INT(PKT_TYPE_TM, back.type);
    TEST_ASSERT_EQUAL_UINT16(0x010u, back.apid);
    TEST_ASSERT_EQUAL_UINT16(0x2345u, back.seq_count);
    TEST_ASSERT_EQUAL_UINT32(0x01020304u, back.time_ms);
    TEST_ASSERT_EQUAL_size_t(3u, back.data_len);
    TEST_ASSERT_EQUAL_HEX16(0x0810u, back.packet_id);
    TEST_ASSERT_EQUAL_HEX16(0xE345u, back.seq_ctrl);
}

static void test_encode_limits(void)
{
    static uint8_t data[PKT_MAX_LEN];
    uint8_t out[PKT_MAX_LEN];
    pkt_t tc = { .type = PKT_TYPE_TC, .apid = 0x010u, .data = data, .data_len = PKT_TC_MAX_DATA_LEN };

    TEST_ASSERT_EQUAL_size_t(PKT_MAX_LEN, pkt_encode(&tc, out, sizeof out));
    tc.data_len++;
    TEST_ASSERT_EQUAL_size_t(0u, pkt_encode(&tc, out, sizeof out));
    tc.data_len = 0u;
    tc.apid = 0x800u;
    TEST_ASSERT_EQUAL_size_t(0u, pkt_encode(&tc, out, sizeof out));
    tc.apid = 0x010u;
    tc.seq_count = 0x4000u;
    TEST_ASSERT_EQUAL_size_t(0u, pkt_encode(&tc, out, sizeof out));
    tc.seq_count = 0u;
    TEST_ASSERT_EQUAL_size_t(0u, pkt_encode(&tc, out, PKT_TC_MIN_LEN - 1u));
}

/* REQ-LINK-002: each check in its documented order. */
static void test_REQ_LINK_002_decode_error_classes(void)
{
    const pkt_t ping = { .type = PKT_TYPE_TC, .apid = 0x010u, .service = 17u, .subtype = 1u };
    uint8_t p[PKT_MAX_LEN];
    const size_t n = pkt_encode(&ping, p, sizeof p);
    pkt_t out;

    TEST_ASSERT_EQUAL_INT(PKT_ERR_TOO_SHORT, pkt_decode(p, 7u, &out));
    TEST_ASSERT_EQUAL_INT(PKT_ERR_LENGTH, pkt_decode(p, n - 1u, &out));

    uint8_t bad[PKT_MAX_LEN];
    memcpy(bad, p, n);
    bad[7] ^= 0x01u;
    TEST_ASSERT_EQUAL_INT(PKT_ERR_CRC, pkt_decode(bad, n, &out));

    memcpy(bad, p, n);
    bad[0] |= 0x20u; /* version 1 */
    fix_crc(bad, n);
    TEST_ASSERT_EQUAL_INT(PKT_ERR_HEADER, pkt_decode(bad, n, &out));

    memcpy(bad, p, n);
    bad[0] &= (uint8_t)~0x08u; /* no secondary header */
    fix_crc(bad, n);
    TEST_ASSERT_EQUAL_INT(PKT_ERR_HEADER, pkt_decode(bad, n, &out));

    memcpy(bad, p, n);
    bad[2] &= 0x7Fu; /* sequence flags 0b01 */
    fix_crc(bad, n);
    TEST_ASSERT_EQUAL_INT(PKT_ERR_HEADER, pkt_decode(bad, n, &out));

    memcpy(bad, p, n);
    bad[0] &= (uint8_t)~0x10u; /* TM type: 10 bytes is too short for a TM */
    fix_crc(bad, n);
    TEST_ASSERT_EQUAL_INT(PKT_ERR_TOO_SHORT, pkt_decode(bad, n, &out));

    TEST_ASSERT_EQUAL_INT(PKT_OK, pkt_decode(p, n, &out));
}

/* REQ-LINK-002 */
static void test_REQ_LINK_002_frame_apid_and_cobs(void)
{
    const pkt_t ping = { .type = PKT_TYPE_TC, .apid = 0x011u, .service = 17u, .subtype = 1u };
    uint8_t f[PKT_FRAME_MAX_LEN];
    uint8_t buf[PKT_MAX_LEN];
    pkt_t out;
    const size_t n = pkt_encode_frame(&ping, f, sizeof f);

    TEST_ASSERT_EQUAL_HEX8(0x00, f[n - 1u]);
    TEST_ASSERT_EQUAL_INT(PKT_ERR_APID, pkt_decode_frame(f, n - 1u, buf, sizeof buf, 0x010u, &out));
    TEST_ASSERT_EQUAL_INT(PKT_OK, pkt_decode_frame(f, n - 1u, buf, sizeof buf, 0x011u, &out));
    TEST_ASSERT_EQUAL_INT(PKT_ERR_COBS, pkt_decode_frame(f, n - 2u, buf, sizeof buf, 0x011u, &out));
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_REQ_LINK_001_header_fields);
    RUN_TEST(test_encode_limits);
    RUN_TEST(test_REQ_LINK_002_decode_error_classes);
    RUN_TEST(test_REQ_LINK_002_frame_apid_and_cobs);
    return UNITY_END();
}
