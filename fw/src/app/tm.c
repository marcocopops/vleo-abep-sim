#include "app/tm.h"

#include "hal/hal_uart.h"
#include "services/packet.h"

static uint16_t s_seq_count;

void tm_init(void)
{
    s_seq_count = 0u;
}

bool tm_send(uint8_t service, uint8_t subtype, const uint8_t *data, size_t len, uint32_t now_ms)
{
    static uint8_t frame[PKT_FRAME_MAX_LEN];
    const pkt_t p = {
        .type = PKT_TYPE_TM,
        .apid = PKT_APID_OBSW,
        .seq_count = s_seq_count,
        .service = service,
        .subtype = subtype,
        .time_ms = now_ms,
        .data = data,
        .data_len = len,
    };
    const size_t n = pkt_encode_frame(&p, frame, sizeof frame);

    if ((n == 0u) || !hal_uart_write(frame, n)) {
        return false;
    }
    s_seq_count = (uint16_t)((s_seq_count + 1u) & PKT_SEQ_COUNT_MASK);
    return true;
}

uint16_t tm_next_seq_count(void)
{
    return s_seq_count;
}
