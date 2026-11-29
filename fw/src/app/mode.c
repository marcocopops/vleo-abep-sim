#include "app/mode.h"

#include <stddef.h>

#include "app/events.h"
#include "app/tmtc_ids.h"

typedef enum {
    TR_BAD_VALUE = 0,   /* mode can never be commanded */
    TR_NOT_ALLOWED,     /* mode cannot be commanded from the current mode */
    TR_NO_CHANGE,       /* already in that mode: accepted, nothing happens */
    TR_CHANGE,          /* accepted, switch mode */
} transition_t;

#define MODE_VALUES 4u /* BOOT, SAFE, NOMINAL, LOW_POWER */

/* ICD §8.3. Rows: current mode. Columns: requested mode. Values >= 4: BAD_VALUE. */
static const transition_t k_transitions[3][MODE_VALUES] = {
    /*              BOOT          SAFE            NOMINAL         LOW_POWER   */
    /* BOOT    */ { TR_BAD_VALUE, TR_NOT_ALLOWED, TR_NOT_ALLOWED, TR_BAD_VALUE },
    /* SAFE    */ { TR_BAD_VALUE, TR_NO_CHANGE,   TR_CHANGE,      TR_BAD_VALUE },
    /* NOMINAL */ { TR_BAD_VALUE, TR_CHANGE,      TR_NO_CHANGE,   TR_BAD_VALUE },
};

static obsw_mode_t s_mode;
static bool s_nominal_inhibited;

static void switch_mode(obsw_mode_t to, uint8_t cause)
{
    const uint8_t aux[3] = { (uint8_t)s_mode, (uint8_t)to, cause };
    s_mode = to;
    (void)events_raise(SUB_EVENT_INFO, EVT_MODE_CHANGED, aux, sizeof aux);
}

void mode_init(void)
{
    s_mode = MODE_BOOT;
    s_nominal_inhibited = false;
}

void mode_inhibit_nominal(bool inhibit)
{
    s_nominal_inhibited = inhibit;
}

obsw_mode_t mode_get(void)
{
    return s_mode;
}

void mode_boot_complete(void)
{
    if (s_mode == MODE_BOOT) {
        switch_mode(MODE_SAFE, MODE_CAUSE_BOOT);
    }
}

void mode_fdir_safe(void)
{
    if (s_mode == MODE_NOMINAL) {
        switch_mode(MODE_SAFE, MODE_CAUSE_FDIR);
    }
}

uint16_t mode_request(uint8_t requested, uint16_t *fail_data)
{
    transition_t tr = TR_BAD_VALUE;

    if (requested < MODE_VALUES) {
        const size_t row = (size_t)s_mode;
        tr = (row < 3u) ? k_transitions[row][requested] : TR_NOT_ALLOWED;
    }
    /* The only change to NOMINAL in the table is from SAFE. */
    if ((tr == TR_CHANGE) && (requested == (uint8_t)MODE_NOMINAL) && s_nominal_inhibited) {
        tr = TR_NOT_ALLOWED;
    }
    switch (tr) {
    case TR_CHANGE:
        switch_mode((obsw_mode_t)requested, MODE_CAUSE_TC);
        return TC_FAIL_NONE;
    case TR_NO_CHANGE:
        return TC_FAIL_NONE;
    case TR_NOT_ALLOWED:
        *fail_data = (uint16_t)s_mode;
        return TC_FAIL_NOT_ALLOWED;
    case TR_BAD_VALUE:
    default:
        *fail_data = requested;
        return TC_FAIL_BAD_VALUE;
    }
}
