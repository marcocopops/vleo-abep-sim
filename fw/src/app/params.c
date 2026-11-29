#include "app/params.h"

#include <stddef.h>

#include "app/tmtc_ids.h"

typedef struct {
    uint16_t id;
    bool writable;
    uint32_t min;
    uint32_t max;
    uint32_t step; /* valid values are multiples of it */
    uint32_t def;
} param_def_t;

/* ICD §8.2. Adding a parameter means adding a line here. const: it stays in flash. */
static const param_def_t k_params[] = {
    { PARAM_HK_PERIOD_MS, true, PARAM_HK_PERIOD_MIN_MS, PARAM_HK_PERIOD_MAX_MS,
      PARAM_HK_PERIOD_STEP_MS, PARAM_HK_PERIOD_DEFAULT_MS },
    { PARAM_FW_BUILD_ID, false, 0u, UINT32_MAX, 1u, 0u }, /* set by params_init() */
    { PARAM_DENSITY_MIN, true, 1000u, 1000000u, 1u, PARAM_DENSITY_MIN_DEFAULT },
    { PARAM_SENSOR_FAIL_LIMIT, true, 1u, 100u, 1u, PARAM_SENSOR_FAIL_LIMIT_DEFAULT },
    { PARAM_SENSOR_STUCK_LIMIT, true, 20u, 1000u, 1u, PARAM_SENSOR_STUCK_LIMIT_DEFAULT },
    { PARAM_PPU_FAIL_LIMIT, true, 1u, 100u, 1u, PARAM_PPU_FAIL_LIMIT_DEFAULT },
};

#define PARAM_COUNT (sizeof k_params / sizeof k_params[0])

static uint32_t s_values[PARAM_COUNT]; /* same order as k_params */

/* Index in k_params, or PARAM_COUNT if the ID is unknown. */
static size_t find(uint16_t id)
{
    size_t i = 0u;
    while ((i < PARAM_COUNT) && (k_params[i].id != id)) {
        i++;
    }
    return i;
}

void params_init(uint32_t fw_build_id)
{
    for (size_t i = 0u; i < PARAM_COUNT; i++) {
        s_values[i] = (k_params[i].id == PARAM_FW_BUILD_ID) ? fw_build_id : k_params[i].def;
    }
}

bool params_exists(uint16_t id)
{
    return find(id) < PARAM_COUNT;
}

uint32_t params_get(uint16_t id)
{
    const size_t i = find(id);
    return (i < PARAM_COUNT) ? s_values[i] : 0u;
}

uint16_t params_check(uint16_t id, uint32_t value)
{
    const size_t i = find(id);
    if (i >= PARAM_COUNT) {
        return TC_FAIL_BAD_PARAM_ID;
    }
    const param_def_t *p = &k_params[i];
    if (!p->writable) {
        return TC_FAIL_NOT_ALLOWED;
    }
    if ((value < p->min) || (value > p->max) || ((value % p->step) != 0u)) {
        return TC_FAIL_BAD_VALUE;
    }
    return TC_FAIL_NONE;
}

void params_set(uint16_t id, uint32_t value)
{
    const size_t i = find(id);
    if ((i < PARAM_COUNT) && k_params[i].writable) {
        s_values[i] = value;
    }
}
