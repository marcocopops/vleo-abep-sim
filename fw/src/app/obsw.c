#include "app/obsw.h"

#include <stdbool.h>
#include <stddef.h>

#include "app/ctrl.h"
#include "app/dens_mon.h"
#include "app/events.h"
#include "app/fdir.h"
#include "app/hk.h"
#include "app/mode.h"
#include "app/params.h"
#include "app/ppu_mon.h"
#include "app/tc_dispatch.h"
#include "app/tm.h"
#include "app/tmtc_ids.h"
#include "services/deframer.h"
#include "services/packet.h"

static deframer_t s_deframer;
static uint32_t s_hk_ticks_left;
static bool s_boot_check_failed; /* DENS-01 or PPU-01: until the next reset */

static void send_hk(uint32_t now_ms)
{
    uint8_t data[HK_SID1_LEN];
    const size_t n = hk_build_sid1(data, sizeof data, mode_get(), now_ms / 1000u,
                                   dens_mon_state(), ppu_mon_state(), fdir_active());
    (void)tm_send(SVC_HOUSEKEEPING, SUB_HK_REPORT, data, n, now_ms);
    s_hk_ticks_left = params_get(PARAM_HK_PERIOD_MS) / OBSW_TICK_MS;
}

static void raise_boot_event(const obsw_config_t *cfg)
{
    uint8_t aux[1u + OBSW_VERSION_LEN] = { 0u };
    aux[0] = cfg->reset_cause;
    /* ASCII, NUL-padded, truncated (ICD §7.3). */
    for (size_t i = 0u; (i < OBSW_VERSION_LEN) && (cfg->fw_version[i] != '\0'); i++) {
        aux[1u + i] = (uint8_t)cfg->fw_version[i];
    }
    (void)events_raise(SUB_EVENT_INFO, EVT_BOOT, aux, sizeof aux);
}

void obsw_init(const obsw_config_t *cfg, uint32_t now_ms)
{
    tm_init();
    hk_init();
    events_init();
    params_init(cfg->fw_build_id);
    mode_init();
    ctrl_init();
    fdir_init();
    deframer_init(&s_deframer);

    /* REQ-MOD-001: boot event, then the first HK reports SAFE. */
    raise_boot_event(cfg);
    /*
     * REQ-SENS-002, REQ-PPU-002: without both devices identified, NOMINAL is refused
     * until reset. Both checks always run, so both failures are reported.
     */
    const bool dens_ok = dens_mon_init();
    const bool ppu_ok = ppu_mon_init();
    s_boot_check_failed = !dens_ok || !ppu_ok;
    mode_inhibit_nominal(s_boot_check_failed);
    mode_boot_complete();
    events_flush(now_ms);
    send_hk(now_ms);
}

static void handle_frame(const uint8_t *frame, size_t len, uint32_t now_ms)
{
    uint8_t buf[PKT_MAX_LEN];
    pkt_t tc;
    const pkt_status_t st = pkt_decode_frame(frame, len, buf, sizeof buf, PKT_APID_OBSW, &tc);

    if (st == PKT_OK) {
        tc_dispatch(&tc, now_ms);
        ctrl_note_mode(mode_get());
        return;
    }
    /* REQ-LINK-002: discarded without execution or reply, and counted. */
    hk_count(HK_CNT_TC_DISCARDED);
    if (st == PKT_ERR_CRC) {
        hk_count(HK_CNT_LINK_CRC_ERRORS);
    }
    events_link_error(st == PKT_ERR_CRC);
}

void obsw_rx_byte(uint8_t byte, uint32_t now_ms)
{
    const uint8_t *frame = NULL;
    size_t len = 0u;

    switch (deframer_push(&s_deframer, byte, &frame, &len)) {
    case DEFRAMER_FRAME:
        handle_frame(frame, len, now_ms);
        break;
    case DEFRAMER_OVERFLOW:
        hk_count(HK_CNT_TC_DISCARDED);
        events_link_error(false);
        break;
    case DEFRAMER_NONE:
    default:
        return;
    }
    events_flush(now_ms);
}

void obsw_tick(uint32_t now_ms)
{
    /*
     * Measure, compute, act, then report: the command uses this cycle's density
     * (REQ-CTL-001, REQ-PPU-001), and HK has this cycle's values (REQ-SENS-001). Each
     * device is checked for faults right after it is used, if it passed its boot check.
     */
    if (dens_mon_tick()) {
        fdir_check_sensor(dens_mon_state());
    }
    if (ppu_mon_tick(ctrl_step(mode_get(), dens_mon_state()))) {
        fdir_check_ppu(ppu_mon_state());
    }
    /* REQ-FDIR-005. TCs are handled between ticks, so they always see the updated state. */
    mode_inhibit_nominal(s_boot_check_failed || ((fdir_active() & FAULT_MASK_BLOCKING) != 0u));

    if (s_hk_ticks_left > 0u) {
        s_hk_ticks_left--;
    }
    if (s_hk_ticks_left == 0u) {
        send_hk(now_ms);
    }
    events_flush(now_ms);
}
