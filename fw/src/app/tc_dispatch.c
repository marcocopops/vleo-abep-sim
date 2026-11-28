#include "app/tc_dispatch.h"

#include <stdbool.h>
#include <stddef.h>

#include "app/hk.h"
#include "app/mode.h"
#include "app/params.h"
#include "app/tm.h"
#include "app/tmtc_ids.h"

#define PARAM_MAX_PER_TC 8u
#define PARAM_GET_ENTRY  2u   /* u16 ID */
#define PARAM_SET_ENTRY  6u   /* u16 ID + 4-byte value */

typedef struct {
    bool present;
    uint8_t service;
    uint8_t subtype;
    uint8_t data[1u + (PARAM_MAX_PER_TC * PARAM_SET_ENTRY)];
    size_t len;
} reply_t;

/* Number of entries announced by a (20,x) TC, or 0 if the length is wrong. */
static size_t param_entry_count(const pkt_t *tc, size_t entry_len)
{
    if (tc->data_len < 1u) {
        return 0u;
    }
    const size_t n = tc->data[0];
    if ((n < 1u) || (n > PARAM_MAX_PER_TC) || (tc->data_len != (1u + (n * entry_len)))) {
        return 0u;
    }
    return n;
}

static uint16_t handle_test(const pkt_t *tc, uint16_t *fail_data, reply_t *reply)
{
    if (tc->subtype != SUB_ARE_YOU_ALIVE) {
        *fail_data = tc->subtype;
        return TC_FAIL_BAD_SUBTYPE;
    }
    if (tc->data_len != 0u) {
        *fail_data = (uint16_t)tc->data_len;
        return TC_FAIL_BAD_LENGTH;
    }
    reply->present = true;
    reply->service = SVC_TEST;
    reply->subtype = SUB_ALIVE_REPORT;
    reply->len = 0u;
    return TC_FAIL_NONE;
}

static uint16_t handle_param_get(const pkt_t *tc, uint16_t *fail_data, reply_t *reply)
{
    const size_t n = param_entry_count(tc, PARAM_GET_ENTRY);
    if (n == 0u) {
        *fail_data = (uint16_t)tc->data_len;
        return TC_FAIL_BAD_LENGTH;
    }
    for (size_t i = 0u; i < n; i++) {
        const uint16_t id = pkt_get_u16(&tc->data[1u + (i * PARAM_GET_ENTRY)]);
        if (!params_exists(id)) {
            *fail_data = id;
            return TC_FAIL_BAD_PARAM_ID;
        }
    }
    reply->present = true;
    reply->service = SVC_PARAM;
    reply->subtype = SUB_PARAM_REPORT;
    reply->data[0] = (uint8_t)n;
    for (size_t i = 0u; i < n; i++) {
        const uint16_t id = pkt_get_u16(&tc->data[1u + (i * PARAM_GET_ENTRY)]);
        uint8_t *entry = &reply->data[1u + (i * PARAM_SET_ENTRY)];
        pkt_put_u16(&entry[0], id);
        pkt_put_u32(&entry[2], params_get(id));
    }
    reply->len = 1u + (n * PARAM_SET_ENTRY);
    return TC_FAIL_NONE;
}

static uint16_t handle_param_set(const pkt_t *tc, uint16_t *fail_data)
{
    const size_t n = param_entry_count(tc, PARAM_SET_ENTRY);
    if (n == 0u) {
        *fail_data = (uint16_t)tc->data_len;
        return TC_FAIL_BAD_LENGTH;
    }
    /* Check every entry before applying any: all or nothing. */
    for (size_t i = 0u; i < n; i++) {
        const uint8_t *entry = &tc->data[1u + (i * PARAM_SET_ENTRY)];
        const uint16_t id = pkt_get_u16(&entry[0]);
        const uint16_t code = params_check(id, pkt_get_u32(&entry[2]));
        if (code != TC_FAIL_NONE) {
            *fail_data = id;
            return code;
        }
    }
    for (size_t i = 0u; i < n; i++) {
        const uint8_t *entry = &tc->data[1u + (i * PARAM_SET_ENTRY)];
        params_set(pkt_get_u16(&entry[0]), pkt_get_u32(&entry[2]));
    }
    return TC_FAIL_NONE;
}

static uint16_t handle_param(const pkt_t *tc, uint16_t *fail_data, reply_t *reply)
{
    switch (tc->subtype) {
    case SUB_PARAM_GET:
        return handle_param_get(tc, fail_data, reply);
    case SUB_PARAM_SET:
        return handle_param_set(tc, fail_data);
    default:
        *fail_data = tc->subtype;
        return TC_FAIL_BAD_SUBTYPE;
    }
}

static uint16_t handle_mode(const pkt_t *tc, uint16_t *fail_data)
{
    if (tc->subtype != SUB_MODE_SET) {
        *fail_data = tc->subtype;
        return TC_FAIL_BAD_SUBTYPE;
    }
    if (tc->data_len != 1u) {
        *fail_data = (uint16_t)tc->data_len;
        return TC_FAIL_BAD_LENGTH;
    }
    return mode_request(tc->data[0], fail_data);
}

static void send_verification(const pkt_t *tc, uint16_t code, uint16_t fail_data, uint32_t now_ms)
{
    uint8_t data[8];
    pkt_put_u16(&data[0], tc->packet_id);
    pkt_put_u16(&data[2], tc->seq_ctrl);
    if (code == TC_FAIL_NONE) {
        hk_count(HK_CNT_TC_ACCEPTED);
        (void)tm_send(SVC_VERIFICATION, SUB_ACCEPT_OK, data, 4u, now_ms);
    } else {
        hk_count(HK_CNT_TC_REJECTED);
        pkt_put_u16(&data[4], code);
        pkt_put_u16(&data[6], fail_data);
        (void)tm_send(SVC_VERIFICATION, SUB_ACCEPT_FAIL, data, sizeof data, now_ms);
    }
}

void tc_dispatch(const pkt_t *tc, uint32_t now_ms)
{
    uint16_t fail_data = 0u;
    uint16_t code;
    reply_t reply = { .present = false };

    /* Acceptance checks in ICD §6 order: type, service/subtype, length, arguments, mode. */
    if (tc->type != PKT_TYPE_TC) {
        fail_data = (uint16_t)tc->type;
        code = TC_FAIL_BAD_TYPE;
    } else {
        switch (tc->service) {
        case SVC_TEST:
            code = handle_test(tc, &fail_data, &reply);
            break;
        case SVC_PARAM:
            code = handle_param(tc, &fail_data, &reply);
            break;
        case SVC_MODE:
            code = handle_mode(tc, &fail_data);
            break;
        default:
            fail_data = tc->service;
            code = TC_FAIL_BAD_SERVICE;
            break;
        }
    }

    send_verification(tc, code, fail_data, now_ms);
    if ((code == TC_FAIL_NONE) && reply.present) {
        (void)tm_send(reply.service, reply.subtype, reply.data, reply.len, now_ms);
    }
}
