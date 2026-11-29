# Host unit tests for fw/src/app, services and drivers (REQ-QUA-003).
#
# Built with the host gcc. The Pico SDK is deliberately NOT on the include path:
# if app/, services/ or drivers/ included an SDK header, this build would fail.
# Run with `make fw-test`.
cmake_minimum_required(VERSION 3.13...3.31)
project(vleo_fw_tests C)

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_C_EXTENSIONS OFF)

if(NOT DEFINED ENV{UNITY_PATH})
    message(FATAL_ERROR "UNITY_PATH is not set (build with `make fw-test`)")
endif()

set(REPO_ROOT ${CMAKE_CURRENT_SOURCE_DIR}/../..)
set(FW_SRC ${CMAKE_CURRENT_SOURCE_DIR}/../src)

# AddressSanitizer + UndefinedBehaviorSanitizer: out-of-bounds accesses and
# undefined behaviour (signed overflow, bad shifts...) abort the test.
set(SANITIZE -fsanitize=address,undefined -fno-sanitize-recover=all -fno-omit-frame-pointer)
set(STRICT -Wall -Wextra -Werror -Wconversion -Wshadow)

add_library(unity STATIC $ENV{UNITY_PATH}/src/unity.c)
target_include_directories(unity PUBLIC $ENV{UNITY_PATH}/src)
target_compile_options(unity PRIVATE ${SANITIZE})

# Code under test: the same sources as the firmware build, minus hal/ and main.c.
add_library(fw_core STATIC
    ${FW_SRC}/app/ctrl.c
    ${FW_SRC}/app/dens_mon.c
    ${FW_SRC}/app/events.c
    ${FW_SRC}/app/fdir.c
    ${FW_SRC}/app/hk.c
    ${FW_SRC}/app/mode.c
    ${FW_SRC}/app/obsw.c
    ${FW_SRC}/app/params.c
    ${FW_SRC}/app/ppu_mon.c
    ${FW_SRC}/app/tc_dispatch.c
    ${FW_SRC}/app/tm.c
    ${FW_SRC}/drivers/dens01.c
    ${FW_SRC}/drivers/ppu01.c
    ${FW_SRC}/services/cobs.c
    ${FW_SRC}/services/crc16.c
    ${FW_SRC}/services/deframer.c
    ${FW_SRC}/services/packet.c
    ${FW_SRC}/services/ringbuf.c
)
target_include_directories(fw_core PUBLIC ${FW_SRC})
target_compile_options(fw_core PRIVATE ${STRICT} ${SANITIZE})

# Fakes of the HAL and test helpers.
add_library(fw_support STATIC
    fakes/fake_hal_i2c.c
    fakes/fake_hal_spi.c
    fakes/fake_hal_uart.c
    support/tm_capture.c
)
target_include_directories(fw_support PUBLIC fakes support)
target_link_libraries(fw_support PUBLIC fw_core unity)
target_compile_options(fw_support PRIVATE ${STRICT} ${SANITIZE})

# The code under test calls the HAL, which the fakes implement, so the two static
# libraries need each other. Declaring both directions makes CMake repeat them on
# the link line, so that the linker finds every fake whatever a test references.
target_link_libraries(fw_core PRIVATE fw_support)

# Golden vectors: generated header from shared/vectors/*.json (ICD §12).
file(GLOB VECTOR_FILES CONFIGURE_DEPENDS ${REPO_ROOT}/shared/vectors/*.json)
set(VECTORS_H ${CMAKE_CURRENT_BINARY_DIR}/generated/golden_vectors.h)
add_custom_command(
    OUTPUT ${VECTORS_H}
    COMMAND node ${REPO_ROOT}/tools/vectors/to-c-header.mjs ${REPO_ROOT}/shared/vectors ${VECTORS_H}
    DEPENDS ${VECTOR_FILES} ${REPO_ROOT}/tools/vectors/to-c-header.mjs
    COMMENT "Generating golden_vectors.h"
)
add_custom_target(golden_vectors DEPENDS ${VECTORS_H})

enable_testing()

function(fw_unit_test name)
    add_executable(${name} unit/${name}.c)
    target_link_libraries(${name} PRIVATE fw_support)
    target_compile_options(${name} PRIVATE ${STRICT} ${SANITIZE})
    target_link_options(${name} PRIVATE ${SANITIZE})
    add_test(NAME ${name} COMMAND ${name})
endfunction()

fw_unit_test(test_crc16)
fw_unit_test(test_cobs)
fw_unit_test(test_deframer)
fw_unit_test(test_packet)
fw_unit_test(test_ringbuf)
fw_unit_test(test_dens01)
fw_unit_test(test_dens_mon)
fw_unit_test(test_ppu01)
fw_unit_test(test_ctrl)
fw_unit_test(test_ppu_mon)
fw_unit_test(test_tm_tx)
fw_unit_test(test_hk)
fw_unit_test(test_mode)
fw_unit_test(test_params)
fw_unit_test(test_fdir)
fw_unit_test(test_events)
fw_unit_test(test_tc_dispatch)
fw_unit_test(test_tc_rx)
fw_unit_test(test_golden_vectors)

add_dependencies(test_golden_vectors golden_vectors)
target_include_directories(test_golden_vectors PRIVATE ${CMAKE_CURRENT_BINARY_DIR}/generated)
# The IDs this suite checked, compared with the vector files by `make vectors-check` (GV-3).
target_compile_definitions(test_golden_vectors PRIVATE
    GV_IDS_OUT="${REPO_ROOT}/build/vectors-c.txt")
