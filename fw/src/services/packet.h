/*
 * TM/TC packet codec (docs/icd-tmtc.md §4): CCSDS-inspired primary header,
 * PUS-inspired secondary header, CRC-16 trailer, and COBS framing.
 * All multi-byte fields are big-endian.
 */
#ifndef SERVICES_PACKET_H
#define SERVICES_PACKET_H

#include <stddef.h>
#include <stdint.h>

#define PKT_PRIMARY_HDR_LEN 6u
#define PKT_TC_SEC_HDR_LEN  2u
#define PKT_TM_SEC_HDR_LEN  6u
#define PKT_CRC_LEN         2u
#define PKT_MAX_LEN         256u
#define PKT_TC_MIN_LEN      (PKT_PRIMARY_HDR_LEN + PKT_TC_SEC_HDR_LEN + PKT_CRC_LEN)
#define PKT_TM_MIN_LEN      (PKT_PRIMARY_HDR_LEN + PKT_TM_SEC_HDR_LEN + PKT_CRC_LEN)
#define PKT_TC_MAX_DATA_LEN (PKT_MAX_LEN - PKT_TC_MIN_LEN)
#define PKT_TM_MAX_DATA_LEN (PKT_MAX_LEN - PKT_TM_MIN_LEN)
/* COBS(256 bytes) = 258 bytes, plus the 0x00 delimiter (FR-2). */
#define PKT_FRAME_MAX_LEN   259u

#define PKT_APID_OBSW       0x010u
#define PKT_APID_MASK       0x07FFu
#define PKT_SEQ_COUNT_MASK  0x3FFFu

typedef enum {
    PKT_TYPE_TM = 0,
    PKT_TYPE_TC = 1,
} pkt_type_t;

typedef struct {
    pkt_type_t type;
    uint16_t apid;
    uint16_t seq_count;
    uint8_t service;
    uint8_t subtype;
    uint32_t time_ms;       /* TM only: on-board time, ms since boot */
    const uint8_t *data;    /* application data */
    size_t data_len;
    uint16_t packet_id;     /* decode only: raw header bytes 0-1 */
    uint16_t seq_ctrl;      /* decode only: raw header bytes 2-3 */
} pkt_t;

/*
 * Decode results. The checks run in this order and the first failure is
 * returned; the TypeScript codec (web/src/link/packet.ts) uses the same order,
 * so both sides classify every golden vector identically (REQ-QUA-004).
 */
typedef enum {
    PKT_OK = 0,
    PKT_ERR_COBS,       /* invalid COBS encoding */
    PKT_ERR_TOO_LONG,   /* decoded packet longer than PKT_MAX_LEN */
    PKT_ERR_TOO_SHORT,  /* shorter than header + CRC, or than the minimum for its type */
    PKT_ERR_LENGTH,     /* packet data length field disagrees with the real length */
    PKT_ERR_CRC,        /* CRC check failed */
    PKT_ERR_HEADER,     /* version, secondary header flag or sequence flags wrong */
    PKT_ERR_APID,       /* APID not accepted by this receiver */
} pkt_status_t;

/* Encode a packet (headers, data, CRC). Returns its length, or 0 if it does not fit. */
size_t pkt_encode(const pkt_t *p, uint8_t *out, size_t cap);

/* Encode a packet and frame it: COBS + 0x00. Returns the frame length, or 0. */
size_t pkt_encode_frame(const pkt_t *p, uint8_t *out, size_t cap);

/* Decode a packet (no COBS). out->data points into pkt. */
pkt_status_t pkt_decode(const uint8_t *pkt, size_t len, pkt_t *out);

/*
 * Decode a frame (delimiter already removed) into buf, then check the APID.
 * buf must hold PKT_MAX_LEN bytes. out->data points into buf.
 */
pkt_status_t pkt_decode_frame(const uint8_t *frame, size_t frame_len,
                              uint8_t *buf, size_t buf_cap,
                              uint16_t accept_apid, pkt_t *out);

static inline void pkt_put_u16(uint8_t *p, uint16_t v)
{
    p[0] = (uint8_t)(v >> 8);
    p[1] = (uint8_t)v;
}

static inline void pkt_put_u32(uint8_t *p, uint32_t v)
{
    p[0] = (uint8_t)(v >> 24);
    p[1] = (uint8_t)(v >> 16);
    p[2] = (uint8_t)(v >> 8);
    p[3] = (uint8_t)v;
}

static inline uint16_t pkt_get_u16(const uint8_t *p)
{
    return (uint16_t)(((uint16_t)p[0] << 8) | p[1]);
}

static inline uint32_t pkt_get_u32(const uint8_t *p)
{
    return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) |
           ((uint32_t)p[2] << 8) | (uint32_t)p[3];
}

#endif
