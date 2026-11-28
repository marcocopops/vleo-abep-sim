# Third-party components

Every dependency is pinned and never modified in place (CLAUDE.md §1). Versions here must match
`docker/Dockerfile` and `web/package.json` / `web/package-lock.json`.

## Shipped to the browser

| Component | Version | License | Notes |
|---|---|---|---|
| [rp2040js](https://github.com/wokwi/rp2040js) | 1.4.3 (commit `a4068f7b65aafd313a9bf41c1256252f7a0df0c6`) | MIT, © 2021–2023 Uri Shaked | npm package, bundled into the worker |
| [uPlot](https://github.com/leeoniya/uPlot) | 1.6.32 | MIT, © 2022 Leon Sorokin (`LICENSE` in the npm package) | Charts (M3). npm package with no runtime dependencies. Its JavaScript and CSS are bundled into the page. Its MIT notice must be included in the M6 notices |
| RP2040 boot ROM image `bootromB1` | B1 (ROM version byte 2) | **See caveat below** | **TEMPORARY.** Vendored as `web/src/emu/bootrom.ts`, copied unchanged from rp2040js v1.4.3 `demo/bootrom.ts`, which is *not* part of the npm package. Image SHA-256 (16 384 bytes, little-endian words): `90b31e108faedfa6bbcfcc33ba05dac61e645108cfbbdc385f8dafc71fde44ae` |
| Project firmware (`firmware.bin`) | — | project license | Links code from the Pico SDK (BSD-3-Clause), newlib and libgcc (see below) |

### Boot ROM caveat (BLOCKING for M6)

- The RP2040 boot ROM sources ([raspberrypi/pico-bootrom-rp2040](https://github.com/raspberrypi/pico-bootrom-rp2040))
  are BSD-3-Clause (© 2020 Raspberry Pi (Trading) Ltd.) **except** `bootrom/mufplib.S` and
  `bootrom/mufplib-double.S` (the ROM floating-point library, © 2020 Mark Owen). Their license reads:
  *"license to use the software solely on a Raspberry Pi RP2040 device. No other use is permitted"*.
  The header adds that the code is also available from the copyright owner under GPLv2.
- Serving the ROM image from a public website, to run in an emulator, is arguably not use "on a
  Raspberry Pi RP2040 device".
- **Provenance gap:** the rp2040js file header says it was built from pico-bootrom revision
  `00a4a19114195e20fb817bdfbca1165e157eef37`. That commit is not in the public repository, whose
  tags `b0`, `b1` and `b2` point to other commits. The image could not be rebuilt and compared.
- **Decision (2026-11-28):** use it for local development only. The firmware avoids the ROM
  float/double, mem ops and bit ops (`fw/CMakeLists.txt`) and does not use the ROM at all
  (`docs/emulator-support.md`, "ROM usage"). **Before any public deploy (M6), it must be replaced by
  the project's own MIT-licensed minimal bootrom stub.** This is in the M6 definition of done
  (CLAUDE.md §9) and in DEVLOG open issues.

## Build-time only (inside the Docker image, not redistributed)

| Component | Version | License | Notes |
|---|---|---|---|
| Base image `node` | 24.22.3-trixie-slim, digest `sha256:4d00acb4bcc4…bb9d4` | Node.js: MIT; Debian packages: various free licenses | Debian packages from snapshot.debian.org `20261127T000000Z` |
| [Arm GNU Toolchain](https://developer.arm.com/downloads/-/arm-gnu-toolchain-downloads) | 15.2.rel1 (GCC 15.2.1 20251203), SHA-256 `597893282ac8…783a16` | GCC/binutils: GPL-3.0+; libgcc: GPL-3.0+ **with the GCC Runtime Library Exception**; newlib: BSD-style / various permissive | Linking libgcc and newlib into the firmware is permitted by the Runtime Library Exception and newlib's permissive licenses. Newlib's notices must be reproduced when the firmware binary is distributed (to do for M6) |
| [Pico SDK](https://github.com/raspberrypi/pico-sdk) | 2.3.1 (commit `079c6f39023649b154152db30f1d781e884879bc`) | BSD-3-Clause, © 2020 Raspberry Pi (Trading) Ltd. | Cloned **without submodules**. tinyusb (MIT), cyw43-driver (own restrictive license), lwIP (BSD), mbedTLS (Apache-2.0/GPL-2.0) and btstack (own license) are therefore not present and not used. Its code is compiled into the firmware |
| [picotool](https://github.com/raspberrypi/picotool) | 2.3.1 (commit `2041936441b48a3cc53ae3da9e805229fe8f4e18`) | BSD-3-Clause | Built without libusb. Used only by the SDK build (UF2 conversion, binary info) |
| [Unity](https://github.com/ThrowTheSwitch/Unity) | v2.7.0 (commit `b6763fbd9cedfacaa89e2ad9fd00d615a234e355`) | MIT, © 2007–26 Mike Karlesky, Mark VanderVoord, Greg Williams (`LICENSE.txt`) | C unit test framework. Only `src/unity.c` is compiled, into the **host** test executables (`make fw-test`). Never linked into the firmware. Pinned by commit rather than by tarball checksum, because GitHub archive tarballs are not guaranteed to be byte-stable |

## Web development dependencies (not shipped)

Pinned exactly in `web/package.json`; the full tree is locked in `web/package-lock.json`.

| Component | Version | License |
|---|---|---|
| Vite | 8.4.0 | MIT |
| Vitest | 5.1.2 | MIT |
| TypeScript | 7.0.2 | Apache-2.0 |
| @types/node | 24.19.4 | MIT |
