/*
 * Golden vectors (ICD §12, REQ-QUA-004): the C codec against shared/vectors/.
 * The TypeScript twin is web/tests/link/golden-vectors.test.ts.
 *
 * The vector tables come from golden_vectors.h, generated at build time from
 * the JSON files. Every vector ID checked here is written to GV_IDS_OUT, and
 * `make vectors-check` compares that list with the vector files (GV-3).
 */
#include <stdio.h>
#include <string.h>

#include "golden_vectors.h"
#include "services/crc16.h"
#include "unity.h"

#ifndef GV_IDS_OUT
#error "GV_IDS_OUT must name the file that receives the checked vector IDs"
#endif

static FILE *s_ids;

void setUp(void) {}
void tearDown(void) {}

static void checked(const char *id)
{
    fprintf(s_ids, "%s\n", id);
}

/* REQ-QUA-004 */
static void test_REQ_QUA_004_crc(void)
{
    for (size_t i = 0u; i < GV_CRC_COUNT; i++) {
        const gv_crc_t *v = &GV_CRC[i];
        TEST_ASSERT_EQUAL_HEX16_MESSAGE(v->crc, crc16_ccitt_false(v->input, v->input_len), v->id);
        checked(v->id);
    }
}

/* REQ-QUA-004 */
static void test_REQ_QUA_004_cobs(void)
{
    uint8_t buf[600];
    size_t len = 0u;
    for (size_t i = 0u; i < GV_COBS_COUNT; i++) {
        const gv_cobs_t *v = &GV_COBS[i];
        TEST_ASSERT_EQUAL_INT_MESSAGE(COBS_OK, cobs_encode(v->decoded, v->decoded_len, buf, sizeof buf, &len), v->id);
        TEST_ASSERT_EQUAL_size_t_MESSAGE(v->encoded_len, len, v->id);
        TEST_ASSERT_EQUAL_MEMORY_MESSAGE(v->encoded, buf, len, v->id);
        TEST_ASSERT_EQUAL_INT_MESSAGE(COBS_OK, cobs_decode(v->encoded, v->encoded_len, buf, sizeof buf, &len), v->id);
        TEST_ASSERT_EQUAL_size_t_MESSAGE(v->decoded_len, len, v->id);
        if (len > 0u) {
            TEST_ASSERT_EQUAL_MEMORY_MESSAGE(v->decoded, buf, len, v->id);
        }
        checked(v->id);
    }
    for (size_t i = 0u; i < GV_COBS_ERROR_COUNT; i++) {
        const gv_cobs_error_t *v = &GV_COBS_ERROR[i];
        TEST_ASSERT_EQUAL_INT_MESSAGE(v->error, cobs_decode(v->encoded, v->encoded_len, buf, sizeof buf, &len), v->id);
        checked(v->id);
    }
}

/* REQ-QUA-004: fields -> packet -> frame, and frame -> fields. */
static void test_REQ_QUA_004_packet(void)
{
    uint8_t out[PKT_FRAME_MAX_LEN];
    uint8_t dec[PKT_MAX_LEN];
    for (size_t i = 0u; i < GV_PACKET_COUNT; i++) {
        const gv_packet_t *v = &GV_PACKET[i];
        const pkt_t p = {
            .type = v->type, .apid = v->apid, .seq_count = v->seq_count, .service = v->service,
            .subtype = v->subtype, .time_ms = v->time_ms, .data = v->data, .data_len = v->data_len,
        };
        size_t n = pkt_encode(&p, out, sizeof out);
        TEST_ASSERT_EQUAL_size_t_MESSAGE(v->packet_len, n, v->id);
        TEST_ASSERT_EQUAL_MEMORY_MESSAGE(v->packet, out, n, v->id);

        n = pkt_encode_frame(&p, out, sizeof out);
        TEST_ASSERT_EQUAL_size_t_MESSAGE(v->frame_len, n, v->id);
        TEST_ASSERT_EQUAL_MEMORY_MESSAGE(v->frame, out, n, v->id);

        pkt_t back;
        TEST_ASSERT_EQUAL_INT_MESSAGE(PKT_OK, pkt_decode_frame(v->frame, v->frame_len - 1u, dec, sizeof dec,
                                                               v->apid, &back), v->id);
        TEST_ASSERT_EQUAL_INT_MESSAGE(v->type, back.type, v->id);
        TEST_ASSERT_EQUAL_UINT16_MESSAGE(v->apid, back.apid, v->id);
        TEST_ASSERT_EQUAL_UINT16_MESSAGE(v->seq_count, back.seq_count, v->id);
        TEST_ASSERT_EQUAL_UINT8_MESSAGE(v->service, back.service, v->id);
        TEST_ASSERT_EQUAL_UINT8_MESSAGE(v->subtype, back.subtype, v->id);
        TEST_ASSERT_EQUAL_UINT32_MESSAGE(v->time_ms, back.time_ms, v->id);
        TEST_ASSERT_EQUAL_size_t_MESSAGE(v->data_len, back.data_len, v->id);
        if (v->data_len > 0u) {
            TEST_ASSERT_EQUAL_MEMORY_MESSAGE(v->data, back.data, v->data_len, v->id);
        }
        checked(v->id);
    }
}

/* REQ-QUA-004 (GV-2): same rejection class as the TypeScript codec. */
static void test_REQ_QUA_004_frame_errors(void)
{
    uint8_t dec[PKT_MAX_LEN];
    for (size_t i = 0u; i < GV_FRAME_ERROR_COUNT; i++) {
        const gv_frame_error_t *v = &GV_FRAME_ERROR[i];
        pkt_t out;
        TEST_ASSERT_EQUAL_INT_MESSAGE(v->error, pkt_decode_frame(v->frame, v->frame_len, dec, sizeof dec,
                                                                 v->accept_apid, &out), v->id);
        checked(v->id);
    }
}

/* REQ-QUA-004: byte stream -> frames. */
static void test_REQ_QUA_004_stream(void)
{
    static deframer_t d;
    for (size_t i = 0u; i < GV_STREAM_COUNT; i++) {
        const gv_stream_t *v = &GV_STREAM[i];
        size_t ev = 0u;
        deframer_init(&d);
        for (size_t k = 0u; k < v->input_len; k++) {
            const uint8_t *frame = NULL;
            size_t len = 0u;
            const deframer_event_t e = deframer_push(&d, v->input[k], &frame, &len);
            if (e == DEFRAMER_NONE) {
                continue;
            }
            TEST_ASSERT_LESS_THAN_size_t_MESSAGE(v->event_count, ev, v->id);
            TEST_ASSERT_EQUAL_INT_MESSAGE(v->events[ev].event, e, v->id);
            if (e == DEFRAMER_FRAME) {
                TEST_ASSERT_EQUAL_size_t_MESSAGE(v->events[ev].frame_len, len, v->id);
                TEST_ASSERT_EQUAL_MEMORY_MESSAGE(v->events[ev].frame, frame, len, v->id);
            }
            ev++;
        }
        TEST_ASSERT_EQUAL_size_t_MESSAGE(v->event_count, ev, v->id);
        checked(v->id);
    }
}

int main(void)
{
    s_ids = fopen(GV_IDS_OUT, "w");
    if (s_ids == NULL) {
        perror(GV_IDS_OUT);
        return 1;
    }
    UNITY_BEGIN();
    RUN_TEST(test_REQ_QUA_004_crc);
    RUN_TEST(test_REQ_QUA_004_cobs);
    RUN_TEST(test_REQ_QUA_004_packet);
    RUN_TEST(test_REQ_QUA_004_frame_errors);
    RUN_TEST(test_REQ_QUA_004_stream);
    const int failures = UNITY_END();
    (void)fclose(s_ids);
    return failures;
}
