/*
 * Interrupt-driven UART0 for the ground link.
 *
 * RX: the RP2040 UART (an Arm PL011) has a 32-byte RX FIFO. The interrupt
 * handler empties it into a 512-byte ring so that the main loop can take its
 * time. Two interrupt sources are enabled (Pico SDK uart_set_irqs_enabled(),
 * hardware/uart.h): RX, raised when the FIFO reaches its trigger level
 * (4 bytes here), and RX timeout, raised when fewer bytes than that sit in the
 * FIFO and the line has been idle for 32 bit periods. Together they deliver
 * every byte, including the last ones of a frame.
 *
 * TX: frames are queued in a 1024-byte ring. tx_pump() moves bytes into the
 * hardware FIFO while it has room, and keeps the TX interrupt enabled only
 * while bytes are left in the ring, so the handler can continue when the FIFO
 * drains. The ring has a single consumer at any time: the handler, or
 * hal_uart_write() with interrupts masked. Starting the transfer by writing to
 * the FIFO directly (instead of only enabling the TX interrupt and waiting for
 * it) works whether the TX interrupt is edge or level triggered.
 */
#include "hal/hal_uart.h"

#include "hardware/gpio.h"
#include "hardware/irq.h"
#include "hardware/sync.h"
#include "hardware/uart.h"
#include "services/ringbuf.h"

#define GROUND_UART         uart0
#define GROUND_UART_IRQ     UART0_IRQ
#define GROUND_UART_TX_PIN  0u
#define GROUND_UART_RX_PIN  1u
#define GROUND_UART_BAUD    115200u

#define RX_RING_SIZE 512u
#define TX_RING_SIZE 1024u
#define IMSC_RX (UART_UARTIMSC_RXIM_BITS | UART_UARTIMSC_RTIM_BITS)

static uint8_t s_rx_storage[RX_RING_SIZE];
static uint8_t s_tx_storage[TX_RING_SIZE];
static ringbuf_t s_rx;
static ringbuf_t s_tx;

static void tx_pump(void)
{
    uint8_t b;
    while (uart_is_writable(GROUND_UART) && ringbuf_get(&s_tx, &b)) {
        uart_get_hw(GROUND_UART)->dr = b;
    }
    uart_get_hw(GROUND_UART)->imsc =
        IMSC_RX | ((ringbuf_used(&s_tx) > 0u) ? UART_UARTIMSC_TXIM_BITS : 0u);
}

static void ground_uart_isr(void)
{
    while (uart_is_readable(GROUND_UART)) {
        /* DR bits 8..11 are error flags; the data byte is bits 0..7. */
        const uint8_t b = (uint8_t)(uart_get_hw(GROUND_UART)->dr & 0xFFu);
        /* Ring full: the byte is lost and its frame will fail the CRC check. */
        (void)ringbuf_put(&s_rx, b);
    }
    tx_pump();
}

void hal_uart_init(void)
{
    ringbuf_init(&s_rx, s_rx_storage, RX_RING_SIZE);
    ringbuf_init(&s_tx, s_tx_storage, TX_RING_SIZE);

    (void)uart_init(GROUND_UART, GROUND_UART_BAUD);
    gpio_set_function(GROUND_UART_TX_PIN, GPIO_FUNC_UART);
    gpio_set_function(GROUND_UART_RX_PIN, GPIO_FUNC_UART);

    irq_set_exclusive_handler(GROUND_UART_IRQ, ground_uart_isr);
    uart_set_irqs_enabled(GROUND_UART, true, false);
    irq_set_enabled(GROUND_UART_IRQ, true);
}

bool hal_uart_read_byte(uint8_t *byte)
{
    return ringbuf_get(&s_rx, byte);
}

bool hal_uart_rx_pending(void)
{
    return ringbuf_used(&s_rx) > 0u;
}

bool hal_uart_write(const uint8_t *data, size_t len)
{
    /* Free space can only grow while we look at it (the consumer only removes bytes). */
    if (len > ringbuf_free(&s_tx)) {
        return false;
    }
    for (size_t i = 0u; i < len; i++) {
        (void)ringbuf_put(&s_tx, data[i]);
    }
    const uint32_t irq_state = save_and_disable_interrupts();
    tx_pump();
    restore_interrupts(irq_state);
    return true;
}
