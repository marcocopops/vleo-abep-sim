#include "app/ctrl.h"

#include <stdbool.h>

#include "app/events.h"
#include "app/params.h"
#include "app/tmtc_ids.h"
#include "services/packet.h"

#define PN_PER_UN 1000000u

static bool s_insufficient; /* INSUFFICIENT_INTAKE raised, and the condition has not ended */

/* Estimated drag, rounded to 1 uN and limited to THRUST_MAX. */
static uint16_t drag_compensation(uint32_t density)
{
    /* 64-bit product: at 10 000 000 pg/m3 it is 1.3e11, too large for 32 bits. */
    const uint64_t drag_pn = (uint64_t)density * CTRL_DRAG_PN_PER_PG;
    const uint64_t thrust_un = (drag_pn + (PN_PER_UN / 2u)) / PN_PER_UN;

    /* Limit before converting to 16 bits: the conversion would wrap. */
    return (thrust_un > CTRL_THRUST_MAX_UN) ? (uint16_t)CTRL_THRUST_MAX_UN
                                            : (uint16_t)thrust_un;
}

/* The condition ends at 110 % of the limit (REQ-CTL-003). The largest limit, 1 000 000, fits. */
static void check_intake(uint32_t density, uint32_t density_min)
{
    if (density >= (density_min + (density_min / 10u))) {
        s_insufficient = false;
    } else if ((density < density_min) && !s_insufficient) {
        uint8_t aux[8];
        pkt_put_u32(&aux[0], density);
        pkt_put_u32(&aux[4], density_min);
        (void)events_raise(SUB_EVENT_MEDIUM, EVT_INSUFFICIENT_INTAKE, aux, sizeof aux);
        s_insufficient = true;
    } else {
        /* Between the two limits, or already reported: no change. */
    }
}

void ctrl_init(void)
{
    s_insufficient = false;
}

void ctrl_note_mode(obsw_mode_t mode)
{
    if (mode != MODE_NOMINAL) {
        s_insufficient = false;
    }
}

uint16_t ctrl_step(obsw_mode_t mode, const dens_mon_state_t *dens)
{
    ctrl_note_mode(mode);
    /* On any other status, dens->density is an older value: never use it. */
    if ((mode != MODE_NOMINAL) || (dens->status != DENS01_OK)) {
        return 0u;
    }
    const uint32_t density_min = params_get(PARAM_DENSITY_MIN);
    check_intake(dens->density, density_min);
    return (dens->density < density_min) ? (uint16_t)0u : drag_compensation(dens->density);
}
