cmake_minimum_required(VERSION 3.13...3.31)

# The Pico SDK must be included before project(): it sets up the
# arm-none-eabi cross toolchain. PICO_SDK_PATH is set by docker/Dockerfile.
if(NOT DEFINED ENV{PICO_SDK_PATH})
    message(FATAL_ERROR "PICO_SDK_PATH is not set (build with `make fw`)")
endif()
set(PICO_BOARD pico)
include($ENV{PICO_SDK_PATH}/pico_sdk_init.cmake)

project(vleo_fw C CXX ASM)
set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)

pico_sdk_init()

set(FW_VERSION "unknown" CACHE STRING "Firmware version string (git describe)")

set(FW_SOURCES
    src/main.c
)

add_executable(vleo_fw ${FW_SOURCES})

target_compile_definitions(vleo_fw PRIVATE FW_VERSION="${FW_VERSION}")

# Strict warnings on our own sources only. Pico SDK sources are compiled as
# part of this target too (they are INTERFACE libraries), and they are not
# written for -Wconversion, so the flags must not apply to them.
set_source_files_properties(${FW_SOURCES} PROPERTIES
    COMPILE_OPTIONS "-Wall;-Wextra;-Werror;-Wconversion;-Wshadow")

target_link_libraries(vleo_fw PRIVATE pico_stdlib hardware_uart)

# Keep the dependency on the RP2040 boot ROM as small as possible: use the
# compiler's (libgcc/newlib) floating point, memcpy/memset and bit operations
# instead of the ROM implementations. All four choices are equally valid on a
# real Pico. The remaining ROM usage is documented in docs/emulator-support.md.
pico_set_float_implementation(vleo_fw compiler)
pico_set_double_implementation(vleo_fw compiler)
pico_set_mem_ops_implementation(vleo_fw compiler)
pico_set_bit_ops_implementation(vleo_fw compiler)

# No stdio at all: UART0 is driven directly by the application (and becomes
# the binary TM/TC link at M1).
pico_enable_stdio_uart(vleo_fw 0)
pico_enable_stdio_usb(vleo_fw 0)

# .bin (loaded by the web app), .uf2 (real Pico), .hex, .dis, .map
pico_add_extra_outputs(vleo_fw)
