/*
 * Minimal boot ROM stub for rp2040js.
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Marc-Antoine Meunier
 *
 * EMULATOR ONLY. This does not replace the RP2040's boot ROM: it has no USB boot, flash
 * functions, boot2 checksum or core 1 support (docs/decisions/0003-bootrom-stub.md).
 *
 * The offsets of the fixed fields come from the Pico SDK (BSD-3-Clause):
 * boot/bootrom_constants.h for the table pointers and pico/platform.h for the version. The
 * code is our own. `make bootrom` turns this file into web/src/emu/bootrom.ts.
 */
    .syntax unified
    .cpu cortex-m0plus
    .thumb

    .section .rom, "ax", %progbits
    .balign 4

/*
 * Every address below is written as (label - .Lrom), which is the real address because the
 * linker script puts .Lrom at 0. The "+ 1" is the Thumb bit: the Cortex-M0+ only runs Thumb
 * code, so bit 0 of every address it jumps to must be 1. It is not part of the address.
 */
.Lrom:
    /* 0x00: the vector table (the first four entries). */
    .word   0x20041F00              /* initial stack pointer, loaded by the core at reset */
    .word   (.Lreset - .Lrom) + 1   /* reset */
    .word   (.Lstop - .Lrom) + 1    /* NMI */
    .word   (.Lstop - .Lrom) + 1    /* HardFault */

    /* 0x10: magic number, then the ROM version. */
    .byte   'M', 'u', 1
    /*
     * 0 = not a real ROM. The SDK reads 1, 2 and 3 as B0, B1 and B2, and its ROM float setup
     * then copies a table from the ROM. This ROM has none, so it must not claim to be one.
     */
    .byte   0

    /* 0x14: 16-bit pointers, as in the real ROM. */
    .hword  (.Lfunc_table - .Lrom)
    .hword  (.Ldata_table - .Lrom)
    .hword  (.Llookup - .Lrom) + 1
    .hword  0

/* void *rom_table_lookup(uint16_t *table, uint32_t code): always NULL, "not found". */
.Llookup:
    movs    r0, #0
    bx      lr

/*
 * Reset: run boot2, which is the first 256 bytes of flash. The real ROM first copies boot2 to
 * RAM and checks its CRC. Here it runs in place, as it does when machine.ts starts it.
 *
 * At its end, boot2 looks at the LR value it was started with. If it is 0, boot2 was started
 * by the ROM, so it loads the firmware's vector table at 0x10000100 and starts the firmware. If
 * not, it returns to LR (Pico SDK, exit_from_boot2.S). LR must therefore be 0 here.
 */
.Lreset:
    movs    r0, #0
    mov     lr, r0
    ldr     r0, .Lboot2
    bx      r0

/* Faults stop here instead of running whatever comes next. */
.Lstop:
    wfe
    b       .Lstop

    .balign 4
.Lboot2:
    .word   0x10000000 + 1

/* Both tables are empty: a code of 0 marks the end. */
.Lfunc_table:
    .hword  0
.Ldata_table:
    .hword  0
