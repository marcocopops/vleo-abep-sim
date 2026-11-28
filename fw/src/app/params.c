#include "app/params.h"

#include "app/tmtc_ids.h"

static uint32_t s_hk_period_ms;
static uint32_t s_fw_build_id;

void params_init(uint32_t fw_build_id)
{
    s_hk_period_ms = PARAM_HK_PERIOD_DEFAULT_MS;
    s_fw_build_id = fw_build_id;
}

bool params_exists(uint16_t id)
{
    return (id == PARAM_HK_PERIOD_MS) || (id == PARAM_FW_BUILD_ID);
}

uint32_t params_get(uint16_t id)
{
    switch (id) {
    case PARAM_HK_PERIOD_MS:
        return s_hk_period_ms;
    case PARAM_FW_BUILD_ID:
        return s_fw_build_id;
    default:
        return 0u;
    }
}

uint16_t params_check(uint16_t id, uint32_t value)
{
    switch (id) {
    case PARAM_HK_PERIOD_MS:
        if ((value < PARAM_HK_PERIOD_MIN_MS) || (value > PARAM_HK_PERIOD_MAX_MS) ||
            ((value % PARAM_HK_PERIOD_STEP_MS) != 0u)) {
            return TC_FAIL_BAD_VALUE;
        }
        return TC_FAIL_NONE;
    case PARAM_FW_BUILD_ID:
        return TC_FAIL_NOT_ALLOWED; /* read-only */
    default:
        return TC_FAIL_BAD_PARAM_ID;
    }
}

void params_set(uint16_t id, uint32_t value)
{
    if (id == PARAM_HK_PERIOD_MS) {
        s_hk_period_ms = value;
    }
}
