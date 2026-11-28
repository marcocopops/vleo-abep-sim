/*
 * Bitwise CRC-16/CCITT-FALSE.
 *
 * A CRC is the remainder of a polynomial division over GF(2): the message bits
 * are the dividend, the polynomial 0x1021 (x^16 + x^12 + x^5 + 1) the divisor,
 * and subtraction is XOR. This loop processes one bit at a time, MSB first
 * (no reflection). A 256-entry table would be about 8x faster, but at 115200
 * baud the link carries at most ~11.5 bytes/ms, so the bitwise form costs
 * nothing that matters and stays easy to check by hand.
 */
#include "services/crc16.h"

#define CRC16_POLY 0x1021u

uint16_t crc16_update(uint16_t crc, const uint8_t *data, size_t len)
{
    for (size_t i = 0u; i < len; i++) {
        crc = (uint16_t)(crc ^ (uint16_t)((uint16_t)data[i] << 8));
        for (unsigned bit = 0u; bit < 8u; bit++) {
            if ((crc & 0x8000u) != 0u) {
                crc = (uint16_t)((uint16_t)(crc << 1) ^ CRC16_POLY);
            } else {
                crc = (uint16_t)(crc << 1);
            }
        }
    }
    return crc;
}

uint16_t crc16_ccitt_false(const uint8_t *data, size_t len)
{
    return crc16_update(CRC16_INIT, data, len);
}
