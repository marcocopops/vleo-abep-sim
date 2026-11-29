#include "app/hk.h"

#include "app/tmtc_ids.h"
#include "services/packet.h"

static uint16_t s_counters[HK_CNT_COUNT];

void hk_init(void)
{
    for (size_t i = 0u; i < (size_t)HK_CNT_COUNT; i++) {
        s_counters[i] = 0u;
    }
}

void hk_count(hk_counter_t c)
{
    if (s_counters[c] != UINT16_MAX) {
        s_counters[c]++;
    }
}

uint16_t hk_get(hk_counter_t c)
{
    return s_counters[c];
}

size_t hk_build_sid1(uint8_t *out, size_t cap, obsw_mode_t mode, uint32_t uptime_s,
                     const dens_mon_state_t *dens, const ppu_mon_state_t *ppu,
                     uint8_t active_faults)
{
    if (cap < HK_SID1_LEN) {
        return 0u;
    }
    out[0] = HK_SID_PLATFORM;
    out[1] = (uint8_t)mode;
    pkt_put_u16(&out[2], 0u); /* reserved */
    pkt_put_u32(&out[4], uptime_s);
    pkt_put_u16(&out[8], s_counters[HK_CNT_TC_ACCEPTED]);
    pkt_put_u16(&out[10], s_counters[HK_CNT_TC_REJECTED]);
    pkt_put_u16(&out[12], s_counters[HK_CNT_TC_DISCARDED]);
    pkt_put_u16(&out[14], s_counters[HK_CNT_LINK_CRC_ERRORS]);
    pkt_put_u16(&out[16], s_counters[HK_CNT_EVENTS_SENT]);
    pkt_put_u16(&out[18], s_counters[HK_CNT_EVENTS_DROPPED]);
    pkt_put_u32(&out[20], dens->density);
    out[24] = (uint8_t)dens->status;
    out[25] = 0u; /* reserved */
    pkt_put_u16(&out[26], dens->read_failures);
    out[28] = (uint8_t)ppu->status;
    out[29] = ppu->reply.flags;
    out[30] = ppu->reply.fault_code;
    out[31] = 0u; /* reserved */
    pkt_put_u16(&out[32], ppu->thrust_cmd_un);
    pkt_put_u16(&out[34], ppu->reply.thrust_un);
    pkt_put_u16(&out[36], ppu->errors);
    pkt_put_u16(&out[38], 0u); /* reserved */
    out[40] = active_faults;
    out[41] = 0u; /* reserved */
    pkt_put_u16(&out[42], 0u); /* reserved */
    return HK_SID1_LEN;
}
