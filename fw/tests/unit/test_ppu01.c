/* PPU-01 driver against its datasheet (docs/devices/ppu01.md; REQ-PPU-001, REQ-PPU-002). */
#include "drivers/ppu01.h"
#include "fake_hal_spi.h"
#include "unity.h"

static const ppu01_reply_t k_untouched = { .flags = 0x55u, .fault_code = 0x66u, .thrust_un = 0x7788u };

static void assert_untouched(const ppu01_reply_t *r)
{
    TEST_ASSERT_EQUAL_HEX8(k_untouched.flags, r->flags);
    TEST_ASSERT_EQUAL_HEX8(k_untouched.fault_code, r->fault_code);
    TEST_ASSERT_EQUAL_HEX16(k_untouched.thrust_un, r->thrust_un);
}

void setUp(void)
{
    fake_spi_reset();
}
void tearDown(void) {}

/* §2.2: the exact READ_ID frame. The reply's checksum is D5 in the datasheet. */
static void test_REQ_PPU_002_read_id(void)
{
    static const uint8_t expected[5] = { 0x9Fu, 0x00u, 0x00u, 0x00u, 0x00u };
    uint8_t id = 0u;
    uint8_t rx[5];

    TEST_ASSERT_EQUAL_INT(PPU01_OK, ppu01_init(&id));
    TEST_ASSERT_EQUAL_HEX8(0xB1u, id);
    TEST_ASSERT_EQUAL_size_t(1u, fake_spi_count());
    TEST_ASSERT_EQUAL_size_t(5u, fake_spi_frame(0u)->len);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(expected, fake_spi_frame(0u)->tx, 5u);

    /* Anchors the fake's checksum, and so the driver's check, to the datasheet. */
    hal_spi_transfer(expected, rx, sizeof rx);
    TEST_ASSERT_EQUAL_HEX8(0xD5u, rx[4]);
}

static void test_REQ_PPU_002_wrong_id(void)
{
    uint8_t id = 0xFFu;
    fake_spi_set_id(0x00u);
    TEST_ASSERT_EQUAL_INT(PPU01_BAD_ID, ppu01_init(&id));
    TEST_ASSERT_EQUAL_HEX8(0x00u, id);
    fake_spi_set_id(0xB0u);
    TEST_ASSERT_EQUAL_INT(PPU01_BAD_ID, ppu01_init(&id));
    TEST_ASSERT_EQUAL_HEX8(0xB0u, id);
}

/* §2.1: a missing device (all 0 or all 1) and a corrupted reply. */
static void test_REQ_PPU_002_invalid_reply(void)
{
    uint8_t id = 0xFFu;
    fake_spi_set_stuck(true, 0x00u);
    TEST_ASSERT_EQUAL_INT(PPU01_BAD_CRC, ppu01_init(&id));
    TEST_ASSERT_EQUAL_HEX8(0u, id);
    fake_spi_set_stuck(true, 0xFFu);
    TEST_ASSERT_EQUAL_INT(PPU01_BAD_CRC, ppu01_init(&id));
    TEST_ASSERT_EQUAL_HEX8(0u, id);
    fake_spi_set_stuck(false, 0u);
    for (uint32_t bit = 0u; bit < 8u; bit++) {
        fake_spi_set_crc_error((uint8_t)(1u << bit));
        TEST_ASSERT_EQUAL_INT(PPU01_BAD_CRC, ppu01_init(&id));
        TEST_ASSERT_EQUAL_HEX8(0u, id);
    }
}

/* §2.3: the exact command frames, with the checksums printed in the datasheet. */
static void test_REQ_PPU_001_command_frames(void)
{
    static const struct {
        uint16_t thrust;
        uint8_t tx[10];
    } k[] = {
        { 0u, { 0x10u, 0x00u, 0x00u, 0xEFu } },
        { 2669u, { 0x10u, 0x0Au, 0x6Du, 0xF6u } },
        { 6000u, { 0x10u, 0x17u, 0x70u, 0xD7u } },
    };
    ppu01_reply_t r = k_untouched;
    for (size_t i = 0u; i < (sizeof k / sizeof k[0]); i++) {
        TEST_ASSERT_EQUAL_INT(PPU01_OK, ppu01_set_thrust(k[i].thrust, &r));
        TEST_ASSERT_EQUAL_size_t(10u, fake_spi_last()->len);
        TEST_ASSERT_EQUAL_HEX8_ARRAY(k[i].tx, fake_spi_last()->tx, 10u);
    }
    TEST_ASSERT_EQUAL_size_t(3u, fake_spi_count());
}

/* §2.3: the reply is decoded; the example's checksum is 55 in the datasheet. */
static void test_REQ_PPU_001_reply(void)
{
    static const uint8_t tx[10] = { 0x10u, 0x0Au, 0x6Du, 0xF6u };
    uint8_t rx[10];
    ppu01_reply_t r = k_untouched;

    fake_spi_set_reply(PPU01_FLAG_THRUSTING, 0u, 2669u);
    TEST_ASSERT_EQUAL_INT(PPU01_OK, ppu01_set_thrust(2669u, &r));
    TEST_ASSERT_EQUAL_HEX8(PPU01_FLAG_THRUSTING, r.flags);
    TEST_ASSERT_EQUAL_HEX8(0u, r.fault_code);
    TEST_ASSERT_EQUAL_UINT16(2669u, r.thrust_un);

    hal_spi_transfer(tx, rx, sizeof rx);
    TEST_ASSERT_EQUAL_HEX8(0x55u, rx[9]);
}

/* §5: order of the checks. Everything but BAD_CRC updates the reply. */
static void test_REQ_PPU_001_status_order(void)
{
    ppu01_reply_t r = k_untouched;

    fake_spi_set_reply(PPU01_FLAG_FAULT | PPU01_FLAG_CMD_ERR, 3u, 0u);
    TEST_ASSERT_EQUAL_INT(PPU01_FAULT, ppu01_set_thrust(0u, &r));
    TEST_ASSERT_EQUAL_HEX8(PPU01_FLAG_FAULT | PPU01_FLAG_CMD_ERR, r.flags);
    TEST_ASSERT_EQUAL_HEX8(3u, r.fault_code);

    fake_spi_set_reply(PPU01_FLAG_CMD_ERR | PPU01_FLAG_THRUSTING, 0u, 0x1234u);
    TEST_ASSERT_EQUAL_INT(PPU01_CMD_REJECTED, ppu01_set_thrust(0u, &r));
    TEST_ASSERT_EQUAL_HEX16(0x1234u, r.thrust_un);

    /* The timeout flag alone is information, not an error. */
    fake_spi_set_reply(PPU01_FLAG_TIMED_OUT, 0u, 0u);
    TEST_ASSERT_EQUAL_INT(PPU01_OK, ppu01_set_thrust(0u, &r));
    TEST_ASSERT_EQUAL_HEX8(PPU01_FLAG_TIMED_OUT, r.flags);
}

/* §5: after a bad checksum, nothing in the reply is used. */
static void test_REQ_PPU_001_bad_crc_leaves_reply(void)
{
    ppu01_reply_t r = k_untouched;

    fake_spi_set_stuck(true, 0x00u);
    TEST_ASSERT_EQUAL_INT(PPU01_BAD_CRC, ppu01_set_thrust(100u, &r));
    assert_untouched(&r);
    fake_spi_set_stuck(true, 0xFFu);
    TEST_ASSERT_EQUAL_INT(PPU01_BAD_CRC, ppu01_set_thrust(100u, &r));
    assert_untouched(&r);
    fake_spi_set_stuck(false, 0u);
    fake_spi_set_reply(PPU01_FLAG_FAULT, 1u, 5u);
    fake_spi_set_crc_error(0x80u);
    TEST_ASSERT_EQUAL_INT(PPU01_BAD_CRC, ppu01_set_thrust(100u, &r));
    assert_untouched(&r);
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_REQ_PPU_002_read_id);
    RUN_TEST(test_REQ_PPU_002_wrong_id);
    RUN_TEST(test_REQ_PPU_002_invalid_reply);
    RUN_TEST(test_REQ_PPU_001_command_frames);
    RUN_TEST(test_REQ_PPU_001_reply);
    RUN_TEST(test_REQ_PPU_001_status_order);
    RUN_TEST(test_REQ_PPU_001_bad_crc_leaves_reply);
    return UNITY_END();
}
