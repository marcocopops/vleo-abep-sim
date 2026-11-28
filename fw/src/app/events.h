/* Event reporting, TM(5,x) (ICD §7.3). */
#ifndef APP_EVENTS_H
#define APP_EVENTS_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define EVENTS_QUEUE_LEN    8u
#define EVENTS_AUX_MAX      64u
#define EVENTS_LINK_MIN_GAP_MS 1000u

void events_init(void);

/*
 * Queue an event (subtype = severity 1..4). Returns false if the queue is
 * full or aux is too long: the event is dropped and events_dropped counted.
 */
bool events_raise(uint8_t severity, uint16_t id, const uint8_t *aux, size_t aux_len);

/* Debug log line as a LOG event (text truncated to EVENTS_AUX_MAX bytes). */
bool events_log(const char *text);

/*
 * Note one discarded frame for the rate-limited LINK_ERRORS event.
 * crc_error: the frame failed the CRC check.
 */
void events_link_error(bool crc_error);

/*
 * Send queued events, oldest first, then LINK_ERRORS if errors are pending and
 * at least EVENTS_LINK_MIN_GAP_MS passed since the previous one.
 */
void events_flush(uint32_t now_ms);

#endif
