# Development and CI image for vleo-abep-sim.
#
# One image holds everything `make check` needs:
#   - Node.js 24 LTS (web app, Vitest, rp2040js)
#   - Arm GNU Toolchain (arm-none-eabi-gcc) for the RP2040 firmware
#   - Raspberry Pi Pico SDK (no submodules, we do not use USB, Wi-Fi or BT)
#   - picotool, built here so the SDK never downloads it during a firmware build
#   - Unity (C unit test framework) for the host firmware tests
#
# Every input is pinned: base image by digest, Debian packages by snapshot date,
# toolchain by SHA-256, Pico SDK, picotool and Unity by tag *and* commit hash.
# Versions and licenses are recorded in docs/third-party.md.

# Node 24.22.3 LTS on Debian 13 (trixie), the Node line rp2040js CI uses.
FROM node:24.22.3-trixie-slim@sha256:4d00acb4bcc42c454c4eb801526f7ad7f772ea3bd4fd168c5cc2e384abcbb9d4

ARG DEBIAN_SNAPSHOT=20261127T000000Z
ARG ARM_GCC_VERSION=15.2.rel1
ARG ARM_GCC_SHA256=597893282ac8c6ab1a4073977f2362990184599643b4c5ee34870a8215783a16
ARG PICO_SDK_TAG=2.3.1
ARG PICO_SDK_COMMIT=079c6f39023649b154152db30f1d781e884879bc
ARG PICOTOOL_TAG=2.3.1
ARG PICOTOOL_COMMIT=2041936441b48a3cc53ae3da9e805229fe8f4e18
ARG UNITY_TAG=v2.7.0
ARG UNITY_COMMIT=b6763fbd9cedfacaa89e2ad9fd00d615a234e355

SHELL ["/bin/bash", "-o", "pipefail", "-c"]

# Debian packages from a fixed snapshot, so a rebuild next year installs the same versions.
RUN rm -f /etc/apt/sources.list.d/debian.sources \
 && echo "deb [check-valid-until=no] http://snapshot.debian.org/archive/debian/${DEBIAN_SNAPSHOT} trixie main" > /etc/apt/sources.list \
 && echo "deb [check-valid-until=no] http://snapshot.debian.org/archive/debian-security/${DEBIAN_SNAPSHOT} trixie-security main" >> /etc/apt/sources.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends \
      build-essential ca-certificates cmake curl git ninja-build python3 xz-utils \
 && rm -rf /var/lib/apt/lists/*

# Arm GNU Toolchain (bare-metal, arm-none-eabi), checksum-verified.
RUN curl -fsSL -o /tmp/arm-gcc.tar.xz \
      "https://developer.arm.com/-/media/Files/downloads/gnu/${ARM_GCC_VERSION}/binrel/arm-gnu-toolchain-${ARM_GCC_VERSION}-x86_64-arm-none-eabi.tar.xz" \
 && echo "${ARM_GCC_SHA256}  /tmp/arm-gcc.tar.xz" | sha256sum -c - \
 && mkdir -p /opt/arm-gcc \
 && tar -xJf /tmp/arm-gcc.tar.xz -C /opt/arm-gcc --strip-components=1 \
 && rm /tmp/arm-gcc.tar.xz
ENV PATH=/opt/arm-gcc/bin:$PATH

# Pico SDK, no submodules (tinyusb, cyw43-driver, lwip, mbedtls, btstack are not needed).
RUN git clone --quiet --depth 1 --branch "${PICO_SDK_TAG}" https://github.com/raspberrypi/pico-sdk.git /opt/pico-sdk \
 && test "$(git -C /opt/pico-sdk rev-parse HEAD)" = "${PICO_SDK_COMMIT}"
ENV PICO_SDK_PATH=/opt/pico-sdk

# picotool (host tool: ELF -> UF2, binary info). Built without libusb: we never talk to a real board from the image.
RUN git clone --quiet --depth 1 --branch "${PICOTOOL_TAG}" https://github.com/raspberrypi/picotool.git /tmp/picotool \
 && test "$(git -C /tmp/picotool rev-parse HEAD)" = "${PICOTOOL_COMMIT}" \
 && cmake -S /tmp/picotool -B /tmp/picotool/build -G Ninja \
      -DCMAKE_BUILD_TYPE=Release -DPICOTOOL_NO_LIBUSB=1 \
      -DPICOTOOL_FLAT_INSTALL=1 -DCMAKE_INSTALL_PREFIX=/opt/picotool \
 && cmake --build /tmp/picotool/build \
 && cmake --install /tmp/picotool/build \
 && rm -rf /tmp/picotool
ENV picotool_DIR=/opt/picotool/picotool
ENV PATH=/opt/picotool/picotool:$PATH

# Unity (ThrowTheSwitch, MIT): only src/unity.c is compiled, by fw/tests/CMakeLists.txt.
RUN git clone --quiet --depth 1 --branch "${UNITY_TAG}" https://github.com/ThrowTheSwitch/Unity.git /opt/unity \
 && test "$(git -C /opt/unity rev-parse HEAD)" = "${UNITY_COMMIT}"
ENV UNITY_PATH=/opt/unity

# The Makefile runs containers as the host user; give npm a writable cache.
ENV npm_config_cache=/tmp/.npm

WORKDIR /work
