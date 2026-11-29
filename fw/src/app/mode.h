/* Mode manager (ICD §8.3, §9; REQ-MOD-001, REQ-MOD-002, REQ-MOD-004, REQ-SENS-002,
 * REQ-PPU-002, REQ-FDIR-001..005). */
#ifndef APP_MODE_H
#define APP_MODE_H

#include <stdbool.h>
#include <stdint.h>

/* Not called mode_t: that name is taken by <sys/types.h> on the host. */
typedef enum {
    MODE_BOOT = 0,
    MODE_SAFE = 1,
    MODE_NOMINAL = 2,
    MODE_LOW_POWER = 3, /* reserved (M7) */
} obsw_mode_t;

void mode_init(void);
obsw_mode_t mode_get(void);

/* End of initialisation: BOOT -> SAFE, raises MODE_CHANGED (cause boot). */
void mode_boot_complete(void);

/* A fault was detected: NOMINAL -> SAFE, raises MODE_CHANGED (cause FDIR). Otherwise no change. */
void mode_fdir_safe(void);

/*
 * While inhibited, SAFE -> NOMINAL is NOT_ALLOWED (REQ-SENS-002, REQ-PPU-002,
 * REQ-FDIR-005). Cleared by mode_init().
 */
void mode_inhibit_nominal(bool inhibit);

/*
 * Handle a mode-change TC. Returns TC_FAIL_NONE if accepted, else the TM(1,2)
 * failure code with its failure data in *fail_data. On an accepted change the
 * mode is switched and MODE_CHANGED (cause TC) is raised.
 */
uint16_t mode_request(uint8_t requested, uint16_t *fail_data);

#endif
