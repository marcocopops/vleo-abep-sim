#include "app/events.h"

#include <string.h>

#include "app/hk.h"
#include "app/tm.h"
#include "app/tmtc_ids.h"
#include "services/packet.h"

typedef struct {
    uint8_t severity;
    uint8_t len;                           /* event ID + aux bytes */
    uint8_t data[2u + EVENTS_AUX_MAX];     /* TM(5,x) application data */
} event_t;

/* FIFO of pending events: s_count entries starting at s_first. */
static event_t s_queue[EVENTS_QUEUE_LEN];
static uint32_t s_first;
static uint32_t s_count;

static uint16_t s_link_discarded;
static uint16_t s_link_crc;
static bool s_link_sent_once;
static uint32_t s_link_last_ms;

static void sat_inc(uint16_t *v)
{
    if (*v != UINT16_MAX) {
        (*v)++;
    }
}

void events_init(void)
{
    s_first = 0u;
    s_count = 0u;
    s_link_discarded = 0u;
    s_link_crc = 0u;
    s_link_sent_once = false;
    s_link_last_ms = 0u;
}

bool events_raise(uint8_t severity, uint16_t id, const uint8_t *aux, size_t aux_len)
{
    if ((s_count >= EVENTS_QUEUE_LEN) || (aux_len > EVENTS_AUX_MAX)) {
        hk_count(HK_CNT_EVENTS_DROPPED);
        return false;
    }
    event_t *e = &s_queue[(s_first + s_count) % EVENTS_QUEUE_LEN];
    e->severity = severity;
    e->len = (uint8_t)(2u + aux_len);
    pkt_put_u16(&e->data[0], id);
    if (aux_len > 0u) {
        memcpy(&e->data[2], aux, aux_len);
    }
    s_count++;
    return true;
}

bool events_log(const char *text)
{
    size_t n = strlen(text);
    if (n > EVENTS_AUX_MAX) {
        n = EVENTS_AUX_MAX;
    }
    return events_raise(SUB_EVENT_INFO, EVT_LOG, (const uint8_t *)text, n);
}

void events_link_error(bool crc_error)
{
    sat_inc(&s_link_discarded);
    if (crc_error) {
        sat_inc(&s_link_crc);
    }
}

static void send_event(uint8_t severity, const uint8_t *data, size_t len, uint32_t now_ms)
{
    if (tm_send(SVC_EVENT, severity, data, len, now_ms)) {
        hk_count(HK_CNT_EVENTS_SENT);
    } else {
        hk_count(HK_CNT_EVENTS_DROPPED);
    }
}

void events_flush(uint32_t now_ms)
{
    while (s_count > 0u) {
        const event_t *e = &s_queue[s_first];
        send_event(e->severity, e->data, e->len, now_ms);
        s_first = (s_first + 1u) % EVENTS_QUEUE_LEN;
        s_count--;
    }

    if ((s_link_discarded > 0u) &&
        (!s_link_sent_once || ((uint32_t)(now_ms - s_link_last_ms) >= EVENTS_LINK_MIN_GAP_MS))) {
        uint8_t data[6];
        pkt_put_u16(&data[0], EVT_LINK_ERRORS);
        pkt_put_u16(&data[2], s_link_discarded);
        pkt_put_u16(&data[4], s_link_crc);
        send_event(SUB_EVENT_LOW, data, sizeof data, now_ms);
        s_link_discarded = 0u;
        s_link_crc = 0u;
        s_link_sent_once = true;
        s_link_last_ms = now_ms;
    }
}
