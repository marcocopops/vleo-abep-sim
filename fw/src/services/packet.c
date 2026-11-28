#include "services/packet.h"

#include <string.h>

#include "services/cobs.h"
#include "services/crc16.h"

/* Primary header word 0 (packet ID) and word 1 (sequence control) fields. */
#define HDR_VERSION_MASK   0xE000u
#define HDR_TYPE_MASK      0x1000u
#define HDR_SEC_FLAG_MASK  0x0800u
#define HDR_SEQ_FLAGS_MASK 0xC000u
#define HDR_SEQ_UNSEGMENTED 0xC000u

static size_t sec_hdr_len(pkt_type_t type)
{
    return (type == PKT_TYPE_TC) ? PKT_TC_SEC_HDR_LEN : PKT_TM_SEC_HDR_LEN;
}

size_t pkt_encode(const pkt_t *p, uint8_t *out, size_t cap)
{
    const size_t sec = sec_hdr_len(p->type);
    const size_t total = PKT_PRIMARY_HDR_LEN + sec + p->data_len + PKT_CRC_LEN;

    if ((p->apid > PKT_APID_MASK) || (p->seq_count > PKT_SEQ_COUNT_MASK) ||
        (total > PKT_MAX_LEN) || (total > cap)) {
        return 0u;
    }

    const uint16_t packet_id = (uint16_t)(((p->type == PKT_TYPE_TC) ? HDR_TYPE_MASK : 0u) |
                                          HDR_SEC_FLAG_MASK | p->apid);
    pkt_put_u16(&out[0], packet_id);
    pkt_put_u16(&out[2], (uint16_t)(HDR_SEQ_UNSEGMENTED | p->seq_count));
    /* CCSDS convention: packet data field length minus one. */
    pkt_put_u16(&out[4], (uint16_t)(total - PKT_PRIMARY_HDR_LEN - 1u));
    out[6] = p->service;
    out[7] = p->subtype;
    if (p->type == PKT_TYPE_TM) {
        pkt_put_u32(&out[8], p->time_ms);
    }
    if (p->data_len > 0u) {
        memcpy(&out[PKT_PRIMARY_HDR_LEN + sec], p->data, p->data_len);
    }
    const size_t crc_at = total - PKT_CRC_LEN;
    pkt_put_u16(&out[crc_at], crc16_ccitt_false(out, crc_at));
    return total;
}

size_t pkt_encode_frame(const pkt_t *p, uint8_t *out, size_t cap)
{
    uint8_t pkt[PKT_MAX_LEN];
    const size_t len = pkt_encode(p, pkt, sizeof pkt);
    size_t enc_len = 0u;

    if ((len == 0u) || (cap == 0u)) {
        return 0u;
    }
    /* Leave room for the delimiter. */
    if (cobs_encode(pkt, len, out, cap - 1u, &enc_len) != COBS_OK) {
        return 0u;
    }
    out[enc_len] = 0x00u;
    return enc_len + 1u;
}

pkt_status_t pkt_decode(const uint8_t *pkt, size_t len, pkt_t *out)
{
    if (len < (PKT_PRIMARY_HDR_LEN + PKT_CRC_LEN)) {
        return PKT_ERR_TOO_SHORT;
    }
    const uint16_t packet_id = pkt_get_u16(&pkt[0]);
    const uint16_t seq_ctrl = pkt_get_u16(&pkt[2]);
    const size_t data_field_len = (size_t)pkt_get_u16(&pkt[4]) + 1u;

    if ((PKT_PRIMARY_HDR_LEN + data_field_len) != len) {
        return PKT_ERR_LENGTH;
    }
    /* CRC over the packet including its own CRC: the remainder is 0 if intact. */
    if (crc16_ccitt_false(pkt, len) != 0u) {
        return PKT_ERR_CRC;
    }
    if (((packet_id & HDR_VERSION_MASK) != 0u) ||
        ((packet_id & HDR_SEC_FLAG_MASK) == 0u) ||
        ((seq_ctrl & HDR_SEQ_FLAGS_MASK) != HDR_SEQ_UNSEGMENTED)) {
        return PKT_ERR_HEADER;
    }
    const pkt_type_t type = ((packet_id & HDR_TYPE_MASK) != 0u) ? PKT_TYPE_TC : PKT_TYPE_TM;
    const size_t min_len = (type == PKT_TYPE_TC) ? PKT_TC_MIN_LEN : PKT_TM_MIN_LEN;
    if (len < min_len) {
        return PKT_ERR_TOO_SHORT;
    }

    const size_t sec = sec_hdr_len(type);
    out->type = type;
    out->apid = (uint16_t)(packet_id & PKT_APID_MASK);
    out->seq_count = (uint16_t)(seq_ctrl & PKT_SEQ_COUNT_MASK);
    out->service = pkt[6];
    out->subtype = pkt[7];
    out->time_ms = (type == PKT_TYPE_TM) ? pkt_get_u32(&pkt[8]) : 0u;
    out->data = &pkt[PKT_PRIMARY_HDR_LEN + sec];
    out->data_len = len - min_len;
    out->packet_id = packet_id;
    out->seq_ctrl = seq_ctrl;
    return PKT_OK;
}

pkt_status_t pkt_decode_frame(const uint8_t *frame, size_t frame_len,
                              uint8_t *buf, size_t buf_cap,
                              uint16_t accept_apid, pkt_t *out)
{
    size_t len = 0u;
    const size_t cap = (buf_cap < PKT_MAX_LEN) ? buf_cap : PKT_MAX_LEN;

    switch (cobs_decode(frame, frame_len, buf, cap, &len)) {
    case COBS_OK:
        break;
    case COBS_ERR_OUTPUT_TOO_SMALL:
        return PKT_ERR_TOO_LONG;
    default:
        return PKT_ERR_COBS;
    }
    const pkt_status_t st = pkt_decode(buf, len, out);
    if (st != PKT_OK) {
        return st;
    }
    if (out->apid != accept_apid) {
        return PKT_ERR_APID;
    }
    return PKT_OK;
}
