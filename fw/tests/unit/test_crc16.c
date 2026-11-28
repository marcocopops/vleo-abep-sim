/* CRC-16/CCITT-FALSE (ICD §4.3). */
#include "services/crc16.h"
#include "unity.h"

void setUp(void) {}
void tearDown(void) {}

/* REQ-LINK-001 */
static void test_REQ_LINK_001_crc_check_value(void)
{
    const uint8_t check[] = { '1', '2', '3', '4', '5', '6', '7', '8', '9' };
    TEST_ASSERT_EQUAL_HEX16(0x29B1u, crc16_ccitt_false(check, sizeof check));
}

/* REQ-LINK-001: a receiver checks a packet by running the CRC over it, CRC included. */
static void test_REQ_LINK_001_crc_residue_is_zero(void)
{
    uint8_t msg[] = { 0x18, 0x10, 0xC0, 0x00, 0x00, 0x03, 0x11, 0x01, 0x00, 0x00 };
    const uint16_t crc = crc16_ccitt_false(msg, 8u);
    msg[8] = (uint8_t)(crc >> 8);
    msg[9] = (uint8_t)crc;
    TEST_ASSERT_EQUAL_HEX16(0xE228u, crc); /* ICD §10 */
    TEST_ASSERT_EQUAL_HEX16(0x0000u, crc16_ccitt_false(msg, sizeof msg));
}

static void test_crc_incremental_equals_one_shot(void)
{
    const uint8_t check[] = { '1', '2', '3', '4', '5', '6', '7', '8', '9' };
    uint16_t crc = crc16_update(CRC16_INIT, check, 4u);
    crc = crc16_update(crc, &check[4], 5u);
    TEST_ASSERT_EQUAL_HEX16(0x29B1u, crc);
}

static void test_crc_empty_is_init(void)
{
    TEST_ASSERT_EQUAL_HEX16(0xFFFFu, crc16_ccitt_false(NULL, 0u));
}

int main(void)
{
    UNITY_BEGIN();
    RUN_TEST(test_REQ_LINK_001_crc_check_value);
    RUN_TEST(test_REQ_LINK_001_crc_residue_is_zero);
    RUN_TEST(test_crc_incremental_equals_one_shot);
    RUN_TEST(test_crc_empty_is_init);
    return UNITY_END();
}
