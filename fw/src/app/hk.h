/* Housekeeping counters and the SID 1 report layout (ICD §7.2, REQ-LINK-004). */
#ifndef APP_HK_H
#define APP_HK_H

#include <stddef.h>
#include <stdint.h>

#include "app/dens_mon.h"
#include "app/mode.h"
#include "app/ppu_mon.h"

typedef enum {
    HK_CNT_TC_ACCEPTED = 0,
    HK_CNT_TC_REJECTED,
    HK_CNT_TC_DISCARDED,
    HK_CNT_LINK_CRC_ERRORS,
    HK_CNT_EVENTS_SENT,
    HK_CNT_EVENTS_DROPPED,
    HK_CNT_COUNT,
} hk_counter_t;

/* SID 1 application data length (M1: 20 bytes; M2 appended 8, M4 12, M5 4). */
#define HK_SID1_LEN 44u

void hk_init(void);

/* Add one to a counter; counters saturate at 65535 instead of wrapping. */
void hk_count(hk_counter_t c);
uint16_t hk_get(hk_counter_t c);

/*
 * Write SID 1 into out (HK_SID1_LEN bytes). active_faults: FAULT_BIT_x (ICD §7.4).
 * Returns the length written.
 */
size_t hk_build_sid1(uint8_t *out, size_t cap, obsw_mode_t mode, uint32_t uptime_s,
                     const dens_mon_state_t *dens, const ppu_mon_state_t *ppu,
                     uint8_t active_faults);

#endif
