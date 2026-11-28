/*
 * Polled SPI0 on the Pico SDK (hardware_spi).
 *
 * The chip select is a plain GPIO, so that it stays low for a whole frame whatever
 * the SPI block does between bytes. A frame of 10 bytes takes about 80 us in each
 * 100 ms cycle. Ground link bytes are still received meanwhile, because the UART
 * interrupt keeps running.
 */
#include "hal/hal_spi.h"

#include <stdbool.h>

#include "hardware/clocks.h"
#include "hardware/gpio.h"
#include "hardware/spi.h"
#include "pico/platform.h"

#define PPU_SPI          spi0
#define PPU_SPI_RX_PIN   16u
#define PPU_SPI_CSN_PIN  17u
#define PPU_SPI_SCK_PIN  18u
#define PPU_SPI_TX_PIN   19u
#define PPU_SPI_BAUD     1000000u

/*
 * CSn low to the first clock, last clock to CSn high, and CSn high between two
 * frames: at least 1 us each (ppu01.md §1).
 */
#define CSN_SETUP_US     1u
/*
 * The SDK call can return as soon as the last bit has been sampled, on a rising clock
 * edge. The last falling edge comes half a clock period (0.5 us) later, so waiting
 * only 1 us would leave 0.5 us after it.
 */
#define CSN_HOLD_US      2u
#define CSN_HIGH_US      1u

/* Counted in clk_sys cycles, rounded up. */
static void delay_us(uint32_t us)
{
    busy_wait_at_least_cycles(us * ((clock_get_hz(clk_sys) + 999999u) / 1000000u));
}

void hal_spi_init(void)
{
    /*
     * gpio_init() makes the pin an input with an output value of 0. Set the value to
     * 1 before enabling the output, or CSn would go low and select PPU-01.
     */
    gpio_init(PPU_SPI_CSN_PIN);
    gpio_put(PPU_SPI_CSN_PIN, true);
    gpio_set_dir(PPU_SPI_CSN_PIN, GPIO_OUT);

    (void)spi_init(PPU_SPI, PPU_SPI_BAUD);
    spi_set_format(PPU_SPI, 8u, SPI_CPOL_0, SPI_CPHA_0, SPI_MSB_FIRST);
    gpio_set_function(PPU_SPI_RX_PIN, GPIO_FUNC_SPI);
    gpio_set_function(PPU_SPI_SCK_PIN, GPIO_FUNC_SPI);
    gpio_set_function(PPU_SPI_TX_PIN, GPIO_FUNC_SPI);
}

void hal_spi_transfer(const uint8_t *tx, uint8_t *rx, size_t len)
{
    gpio_put(PPU_SPI_CSN_PIN, false);
    delay_us(CSN_SETUP_US);
    (void)spi_write_read_blocking(PPU_SPI, tx, rx, len);
    delay_us(CSN_HOLD_US);
    gpio_put(PPU_SPI_CSN_PIN, true);
    delay_us(CSN_HIGH_US); /* so that the next frame can start at once */
}
