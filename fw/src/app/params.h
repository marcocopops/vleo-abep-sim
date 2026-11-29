/* Parameter table (ICD §8.2). Values live in RAM and reset to defaults at boot. */
#ifndef APP_PARAMS_H
#define APP_PARAMS_H

#include <stdbool.h>
#include <stdint.h>

#define PARAM_HK_PERIOD_MS       0x0001u
#define PARAM_FW_BUILD_ID        0x0002u
#define PARAM_DENSITY_MIN        0x0100u /* pg/m3 */
#define PARAM_SENSOR_FAIL_LIMIT  0x0110u
#define PARAM_SENSOR_STUCK_LIMIT 0x0111u
#define PARAM_PPU_FAIL_LIMIT     0x0112u

#define PARAM_HK_PERIOD_DEFAULT_MS 1000u
#define PARAM_HK_PERIOD_MIN_MS     100u
#define PARAM_HK_PERIOD_MAX_MS     10000u
/* HK is sent on the 100 ms scheduler tick, so the period must be a multiple of it. */
#define PARAM_HK_PERIOD_STEP_MS    100u

#define PARAM_DENSITY_MIN_DEFAULT        20000u
#define PARAM_SENSOR_FAIL_LIMIT_DEFAULT  3u
#define PARAM_SENSOR_STUCK_LIMIT_DEFAULT 50u
#define PARAM_PPU_FAIL_LIMIT_DEFAULT     3u

/* Set every value to its default. Call it before anything that uses a parameter. */
void params_init(uint32_t fw_build_id);

bool params_exists(uint16_t id);

/* Value of an existing parameter (0 for an unknown ID). */
uint32_t params_get(uint16_t id);

/*
 * Check whether `value` may be written to `id`. Returns TC_FAIL_NONE, or the
 * TM(1,2) failure code (BAD_PARAM_ID, NOT_ALLOWED, BAD_VALUE); the failure
 * data is always the parameter ID.
 */
uint16_t params_check(uint16_t id, uint32_t value);

/* Write a value that passed params_check. */
void params_set(uint16_t id, uint32_t value);

#endif
