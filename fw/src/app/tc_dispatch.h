/*
 * Telecommand acceptance and execution (ICD §6, §8; REQ-LINK-006).
 * Input: a TC that already passed the frame checks of REQ-LINK-002.
 */
#ifndef APP_TC_DISPATCH_H
#define APP_TC_DISPATCH_H

#include <stdint.h>

#include "services/packet.h"

/*
 * Check and execute one TC. Sends exactly one verification report, TM(1,1) or
 * TM(1,2), then the service reply if there is one (TM(17,2), TM(20,2)).
 * Events raised by the TC (MODE_CHANGED) are only queued; the caller flushes them.
 */
void tc_dispatch(const pkt_t *tc, uint32_t now_ms);

#endif
