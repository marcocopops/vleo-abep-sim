/* SPDX-License-Identifier: MIT */
/* The RP2040 maps its 16 KB boot ROM at address 0, so the vector table must come first. */
MEMORY
{
    ROM (rx) : ORIGIN = 0x00000000, LENGTH = 16K
}

SECTIONS
{
    .rom : { KEEP(*(.rom)) } > ROM
    /DISCARD/ : { *(.ARM.attributes) *(.comment) }
}

ASSERT(ADDR(.rom) == 0, "the vector table must be at address 0")
