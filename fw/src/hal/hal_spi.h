/*
 * Thruster bus: SPI0 controller (GP18 SCK, GP19 TX, GP16 RX, 1 MHz, mode 0, 8 bits),
 * with the PPU-01 chip select on GP17, driven by software. Only standard types in
 * this header, so drivers/ can be built on the host with a fake implementation
 * (fw/tests/fakes/fake_hal_spi.c).
 */
#ifndef HAL_SPI_H
#define HAL_SPI_H

#include <stddef.h>
#include <stdint.h>

void hal_spi_init(void);

/*
 * One frame with PPU-01: CSn low, len bytes in each direction, CSn high. There is
 * nothing to report: SPI has no acknowledge, and the controller generates the clock,
 * so the transfer always ends, in a known time.
 */
void hal_spi_transfer(const uint8_t *tx, uint8_t *rx, size_t len);

#endif
