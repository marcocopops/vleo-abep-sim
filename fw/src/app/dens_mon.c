#include "app/dens_mon.h"

#include "app/events.h"
#include "app/tmtc_ids.h"

static dens_mon_state_t s_state;
static bool s_available; /* the boot check passed */

bool dens_mon_init(void)
{
    uint8_t id = 0u;
    const dens01_status_t st = dens01_init(&id);

    s_available = (st == DENS01_OK);
    s_state.density = 0u;
    s_state.status = s_available ? DENS01_NOT_READY : st;
    s_state.read_failures = 0u;

    if (!s_available) {
        const uint8_t aux[3] = { (uint8_t)st, DENS01_ID, id };
        (void)events_raise(SUB_EVENT_MEDIUM, EVT_DENS_INIT_FAILED, aux, sizeof aux);
    }
    return s_available;
}

void dens_mon_tick(void)
{
    if (!s_available) {
        return;
    }
    /* On failure dens01_read() leaves density alone: the last valid value stays. */
    s_state.status = dens01_read(&s_state.density);
    if ((s_state.status != DENS01_OK) && (s_state.read_failures != UINT16_MAX)) {
        s_state.read_failures++;
    }
}

const dens_mon_state_t *dens_mon_state(void)
{
    return &s_state;
}
