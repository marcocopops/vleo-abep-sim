#include "app/fdir.h"

#include <stdbool.h>

#include "app/events.h"
#include "app/mode.h"
#include "app/params.h"
#include "app/tmtc_ids.h"
#include "services/packet.h"

/* Debounces one fault: `limit` bad cycles in a row start it, FDIR_CLEAR_LIMIT good ones end it. */
typedef struct {
    uint8_t bad;   /* consecutive bad cycles, saturating (every limit is at most 100) */
    uint8_t good;  /* consecutive good cycles while the fault is active */
    bool active;
} monitor_t;

static monitor_t s_sensor;
static monitor_t s_ppu_fault;
static monitor_t s_ppu_link;
static monitor_t s_shortfall;
static uint16_t s_prev_cmd_un; /* thrust command of the previous cycle */

/* Reset a monitor. If its fault was active, report that it has ended. */
static void monitor_end(monitor_t *m, uint8_t bit)
{
    if (m->active) {
        (void)events_raise(SUB_EVENT_INFO, EVT_FAULT_CLEARED, &bit, 1u);
    }
    *m = (monitor_t){ .active = false };
}

/* Count one cycle. Returns true if the fault starts in this cycle. */
static bool monitor_update(monitor_t *m, uint8_t bit, bool ok, uint32_t limit)
{
    if (ok) {
        m->bad = 0u;
        if (m->active) {
            m->good++;
            if (m->good >= FDIR_CLEAR_LIMIT) {
                monitor_end(m, bit);
            }
        }
        return false;
    }
    m->good = 0u;
    if (m->bad != UINT8_MAX) {
        m->bad++;
    }
    if (m->active || (m->bad < limit)) {
        return false;
    }
    m->active = true;
    return true;
}

/* Raise the fault event, then switch to SAFE, so that the cause comes before MODE_CHANGED. */
static void fault_to_safe(uint16_t event, uint8_t aux0, uint8_t aux1)
{
    const uint8_t aux[2] = { aux0, aux1 };
    (void)events_raise(SUB_EVENT_HIGH, event, aux, sizeof aux);
    mode_fdir_safe();
}

/* REQ-FDIR-006. MEAS is latched before the new command acts, so it answers the previous one. */
static void check_shortfall(const ppu_mon_state_t *ppu)
{
    if (mode_get() != MODE_NOMINAL) {
        monitor_end(&s_shortfall, FAULT_BIT_SHORTFALL);
        return;
    }
    if (ppu->status == PPU01_BAD_CRC) {
        return; /* no new measurement */
    }
    /* After a zero command, the right-hand side is 0: no shortfall. */
    const bool ok = ((uint32_t)ppu->reply.thrust_un * 100u) >=
                    ((uint32_t)s_prev_cmd_un * FDIR_SHORTFALL_PERCENT);
    if (monitor_update(&s_shortfall, FAULT_BIT_SHORTFALL, ok, FDIR_SHORTFALL_LIMIT)) {
        uint8_t aux[4];
        pkt_put_u16(&aux[0], s_prev_cmd_un);
        pkt_put_u16(&aux[2], ppu->reply.thrust_un);
        (void)events_raise(SUB_EVENT_MEDIUM, EVT_THRUST_SHORTFALL, aux, sizeof aux);
    }
}

void fdir_init(void)
{
    s_sensor = (monitor_t){ .active = false };
    s_ppu_fault = (monitor_t){ .active = false };
    s_ppu_link = (monitor_t){ .active = false };
    s_shortfall = (monitor_t){ .active = false };
    s_prev_cmd_un = 0u;
}

void fdir_check_sensor(const dens_mon_state_t *dens)
{
    /* REQ-FDIR-001, REQ-FDIR-002: any status other than OK is a failure. */
    if (monitor_update(&s_sensor, FAULT_BIT_SENSOR, dens->status == DENS01_OK,
                       params_get(PARAM_SENSOR_FAIL_LIMIT))) {
        fault_to_safe(EVT_SENSOR_FAULT, (uint8_t)dens->status, s_sensor.bad);
    }
}

void fdir_check_ppu(const ppu_mon_state_t *ppu)
{
    /* REQ-FDIR-003: one valid reply is enough. An invalid one says nothing about the fault. */
    if ((ppu->status != PPU01_BAD_CRC) &&
        monitor_update(&s_ppu_fault, FAULT_BIT_PPU, ppu->status != PPU01_FAULT, 1u)) {
        fault_to_safe(EVT_PPU_FAULT, ppu->reply.fault_code, ppu->reply.flags);
    }

    /*
     * REQ-FDIR-004: a valid reply with the command accepted is good, even with a fault. The
     * driver reports FAULT before CMD_REJECTED, so the flag is checked here as well.
     */
    const bool link_ok = (ppu->status != PPU01_BAD_CRC) &&
                         ((ppu->reply.flags & PPU01_FLAG_CMD_ERR) == 0u);
    if (monitor_update(&s_ppu_link, FAULT_BIT_PPU_LINK, link_ok,
                       params_get(PARAM_PPU_FAIL_LIMIT))) {
        fault_to_safe(EVT_PPU_LINK_FAULT, (uint8_t)ppu->status, s_ppu_link.bad);
    }

    check_shortfall(ppu);
    s_prev_cmd_un = ppu->thrust_cmd_un;
}

uint8_t fdir_active(void)
{
    uint32_t bits = 0u;
    bits |= s_sensor.active ? FAULT_BIT_SENSOR : 0u;
    bits |= s_ppu_fault.active ? FAULT_BIT_PPU : 0u;
    bits |= s_ppu_link.active ? FAULT_BIT_PPU_LINK : 0u;
    bits |= s_shortfall.active ? FAULT_BIT_SHORTFALL : 0u;
    return (uint8_t)bits;
}
