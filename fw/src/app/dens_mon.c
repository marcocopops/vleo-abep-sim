#include "app/dens_mon.h"

#include "app/events.h"
#include "app/params.h"
#include "app/tmtc_ids.h"

static dens_mon_state_t s_state;
static bool s_available; /* the boot check passed */

/* Stuck-value check: the latest sample that passed the driver's checks, and its count. */
static uint32_t s_last_sample;
static uint32_t s_same_count; /* 0: no sample to compare with */

/* Apply the counting rule of dens01.md §5 to this read. Returns its final status. */
static dens01_status_t check_stuck(dens01_status_t status, uint32_t sample)
{
    if (status == DENS01_OUT_OF_RANGE) {
        s_same_count = 0u; /* a sample, and certainly a different one */
    }
    if (status != DENS01_OK) {
        return status; /* otherwise no usable sample: the count does not change */
    }
    if ((s_same_count == 0u) || (sample != s_last_sample)) {
        s_last_sample = sample;
        s_same_count = 1u;
    } else if (s_same_count != UINT32_MAX) {
        s_same_count++;
    } else {
        /* saturated */
    }
    return (s_same_count >= params_get(PARAM_SENSOR_STUCK_LIMIT)) ? DENS01_STUCK : DENS01_OK;
}

bool dens_mon_init(void)
{
    uint8_t id = 0u;
    const dens01_status_t st = dens01_init(&id);

    s_available = (st == DENS01_OK);
    s_state.density = 0u;
    s_state.status = s_available ? DENS01_NOT_READY : st;
    s_state.read_failures = 0u;
    s_same_count = 0u;

    if (!s_available) {
        const uint8_t aux[3] = { (uint8_t)st, DENS01_ID, id };
        (void)events_raise(SUB_EVENT_MEDIUM, EVT_DENS_INIT_FAILED, aux, sizeof aux);
    }
    return s_available;
}

bool dens_mon_tick(void)
{
    if (!s_available) {
        return false;
    }
    /*
     * On failure dens01_read() leaves density alone: the last valid value stays. A stuck
     * sample is equal to that value, so writing it changes nothing.
     */
    const dens01_status_t status = dens01_read(&s_state.density);
    s_state.status = check_stuck(status, s_state.density);
    if ((s_state.status != DENS01_OK) && (s_state.read_failures != UINT16_MAX)) {
        s_state.read_failures++;
    }
    return true;
}

const dens_mon_state_t *dens_mon_state(void)
{
    return &s_state;
}
