#include "tm_capture.h"

#include "app/obsw.h"
#include "fake_hal_uart.h"
#include "services/deframer.h"
#include "unity.h"

size_t cap_decode_all(cap_tm_t *out, size_t max)
{
    static deframer_t d;
    size_t len = 0u;
    const uint8_t *tx = fake_uart_tx(&len);
    size_t n = 0u;

    deframer_init(&d);
    for (size_t i = 0u; i < len; i++) {
        const uint8_t *frame = NULL;
        size_t frame_len = 0u;
        const deframer_event_t ev = deframer_push(&d, tx[i], &frame, &frame_len);
        TEST_ASSERT_NOT_EQUAL_MESSAGE(DEFRAMER_OVERFLOW, ev, "TM frame too long");
        if (ev != DEFRAMER_FRAME) {
            continue;
        }
        TEST_ASSERT_LESS_THAN_size_t_MESSAGE(max, n, "too many TM for the capture buffer");
        const pkt_status_t st = pkt_decode_frame(frame, frame_len, out[n].buf, sizeof out[n].buf,
                                                 PKT_APID_OBSW, &out[n].pkt);
        TEST_ASSERT_EQUAL_INT_MESSAGE(PKT_OK, st, "TM frame does not decode");
        TEST_ASSERT_EQUAL_INT(PKT_TYPE_TM, out[n].pkt.type);
        n++;
    }
    TEST_ASSERT_EQUAL_UINT8_MESSAGE(0u, (len > 0u) ? tx[len - 1u] : 0u, "TM stream must end with a delimiter");
    return n;
}

size_t cap_count(const cap_tm_t *tms, size_t n, uint8_t service, uint8_t subtype)
{
    size_t c = 0u;
    for (size_t i = 0u; i < n; i++) {
        if ((tms[i].pkt.service == service) && (tms[i].pkt.subtype == subtype)) {
            c++;
        }
    }
    return c;
}

void feed_bytes(const uint8_t *bytes, size_t len, uint32_t now_ms)
{
    for (size_t i = 0u; i < len; i++) {
        obsw_rx_byte(bytes[i], now_ms);
    }
}

void feed_tc(uint16_t seq, uint8_t service, uint8_t subtype,
             const uint8_t *data, size_t len, uint32_t now_ms)
{
    uint8_t frame[PKT_FRAME_MAX_LEN];
    const pkt_t p = {
        .type = PKT_TYPE_TC,
        .apid = PKT_APID_OBSW,
        .seq_count = seq,
        .service = service,
        .subtype = subtype,
        .data = data,
        .data_len = len,
    };
    const size_t n = pkt_encode_frame(&p, frame, sizeof frame);
    TEST_ASSERT_GREATER_THAN_size_t(0u, n);
    feed_bytes(frame, n, now_ms);
}
