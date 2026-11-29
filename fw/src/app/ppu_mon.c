#include "app/ppu_mon.h"

#include "app/events.h"
#include "app/tmtc_ids.h"

static ppu_mon_state_t s_state;
static bool s_available; /* the boot check passed */

bool ppu_mon_init(void)
{
    uint8_t id = 0u;
    const ppu01_status_t st = ppu01_init(&id);

    s_available = (st == PPU01_OK);
    s_state = (ppu_mon_state_t){ .status = s_available ? PPU01_NOT_READ : st };

    if (!s_available) {
        const uint8_t aux[3] = { (uint8_t)st, PPU01_ID, id };
        (void)events_raise(SUB_EVENT_MEDIUM, EVT_PPU_INIT_FAILED, aux, sizeof aux);
    }
    return s_available;
}

bool ppu_mon_tick(uint16_t thrust_un)
{
    if (!s_available) {
        return false;
    }
    s_state.thrust_cmd_un = thrust_un;
    /* After a bad checksum, ppu01_set_thrust() leaves the last valid reply alone. */
    s_state.status = ppu01_set_thrust(thrust_un, &s_state.reply);
    if ((s_state.status != PPU01_OK) && (s_state.errors != UINT16_MAX)) {
        s_state.errors++;
    }
    return true;
}

const ppu_mon_state_t *ppu_mon_state(void)
{
    return &s_state;
}
