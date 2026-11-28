/*
 * CRC-16/CCITT-FALSE, the packet error control of the ground link
 * (docs/icd-tmtc.md §4.3).
 *
 * Parameters: width 16, polynomial 0x1021, initial value 0xFFFF, no input or
 * output reflection, final XOR 0x0000. Check value: CRC("123456789") = 0x29B1.
 */
#ifndef SERVICES_CRC16_H
#define SERVICES_CRC16_H

#include <stddef.h>
#include <stdint.h>

#define CRC16_INIT 0xFFFFu

/* Continue a CRC over more data. Start with CRC16_INIT. */
uint16_t crc16_update(uint16_t crc, const uint8_t *data, size_t len);

/* CRC of a whole buffer. */
uint16_t crc16_ccitt_false(const uint8_t *data, size_t len);

#endif
