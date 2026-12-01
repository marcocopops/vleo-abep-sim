# Verification matrix

Maps each requirement of `docs/requirements.md` to the tests that verify it.
Status: **M1 to M5 implemented, M6 open.** All tests below exist and pass (`make check`). For M6, CI on
GitHub, GitHub Pages and the homelab deploy have not run yet.

## Tagging convention

- **C (Unity, `fw/tests/unit/`):** C identifiers cannot contain `-`, so the name
  uses underscores and a comment carries the exact ID:
  `/* REQ-LINK-002 */ void test_REQ_LINK_002_bad_crc_is_discarded(void)`.
- **TypeScript (Vitest, `web/tests/`):** the ID starts the test title:
  `it('REQ-LINK-002: bad CRC is discarded', …)`.
- One test may verify several IDs. Each ID it verifies is listed.
- **Levels:**
  - **U** = host unit test of `services/` or `app/` with HAL fakes.
  - **S** = system test: the real `firmware.bin` running in rp2040js under Node,
    driven over UART0 by the TS ground codec, like `web/tests/first-light.test.ts`.
    All timing is in emulated time.

## M1: ground link and modes

Files: C tests are in `fw/tests/unit/` and TS tests in `web/tests/`. **S** tests are in
`web/tests/link-system.test.ts`, and the ID is the start of each test title.

| Requirement | Level | Tests | What they check |
|---|---|---|---|
| REQ-LINK-001 | U | `test_crc16.c`: `test_REQ_LINK_001_crc_check_value`, `…_crc_residue_is_zero` · `test_cobs.c`: `test_REQ_LINK_001_cobs_roundtrip` · `test_packet.c`: `test_REQ_LINK_001_header_fields` · `link/codec.test.ts` (4 tests) | CRC check value `0x29B1` and zero residue; COBS round trip for 0–600 bytes (all zeros, no zeros, mixed), no `0x00` in the output; header layout, big-endian, length = data field − 1 |
| | S | `REQ-LINK-001: firmware speaks only framed packets on UART0` | Every byte from boot to 5 s belongs to a valid TM frame on APID `0x010`, and no bytes follow the last delimiter |
| REQ-LINK-002 | U | `test_tc_rx.c`: `test_REQ_LINK_002_bad_cobs_discarded`, `…_bad_crc_discarded`, `…_bad_length_discarded`, `…_unknown_apid_discarded`, `…_oversize_frame_discarded`, `…_discarded_mode_tc_not_executed` · `test_packet.c`: `…_decode_error_classes`, `…_frame_apid_and_cobs` · `test_cobs.c`: `…_cobs_decode_errors` · `test_deframer.c`: `…_oversize_frame_discarded_then_resync` · `link/codec.test.ts` (3 tests) | No TM(1,x) reply and no execution; `tc_discarded` goes up by 1 (`link_crc_errors` too for CRC); a `LINK_ERRORS` event is sent; a valid ping right after is answered (resync) |
| | S | `REQ-LINK-002: corrupted frames get no reply and are counted` | Five corruptions (COBS, CRC, length, APID, oversize): no TM(1,x) within 500 ms, next HK shows the counter +1, the ping after each is answered |
| REQ-LINK-003 | S | `REQ-LINK-003: ping answered within PING_MAX_DELAY` | 20 pings at pseudo-random phases. Delay from the last TC byte received to the TM(17,2) delimiter. Measured worst case: **54 µs**. TX serialisation is not modelled by rp2040js; on a real Pico it adds about 3 ms |
| REQ-LINK-004 | U | `test_hk.c`: `test_REQ_LINK_004_hk_sid1_layout` | SID 1 fields at the ICD §7.2 offsets |
| | S | `REQ-LINK-004: housekeeping every HK_PERIOD, with mode, uptime and counters` | 30 consecutive intervals, each 1 s ± 10 %; mode, uptime = ⌊time/1000⌋, and the accepted (2), rejected (1) and discarded (1) counters match the TCs sent |
| REQ-LINK-005 | U | `test_tm_tx.c`: `test_REQ_LINK_005_seq_count_wraps`, `…_no_gap_when_tx_full` | 16 385 TM: +1 each, `0x3FFF` → 0; a TM refused by a full TX queue does not use a count |
| | S | `REQ-LINK-005: TM sequence count starts at 0 and has no gaps` | All TM over 10 s (HK, events, replies) are numbered 0, 1, 2… |
| REQ-LINK-006 | U | `test_tc_dispatch.c`: `test_REQ_LINK_006_accept_report_echoes_seq`, `…_reject_report_echoes_seq` | Exactly one TM(1,1)/(1,2) per TC, echoing the packet ID and sequence control; nine failure cases with code and failure data |
| | S | `REQ-LINK-006: every valid TC gets exactly one report with its sequence count` | Ping, unknown service, unknown subtype, bad length, read-only parameter |
| REQ-MOD-001 | U | `test_mode.c`: `test_REQ_MOD_001_boot_goes_to_safe` | BOOT → SAFE with `MODE_CHANGED` (cause boot) |
| | S | `REQ-MOD-001: boot event, then a first housekeeping report in SAFE` | TM order: `BOOT` (reset cause 0 = unknown, see requirements note), `MODE_CHANGED`, HK in SAFE |
| REQ-MOD-002 | U | `test_mode.c`: `test_REQ_MOD_002_safe_to_nominal_only_by_tc` | SAFE through 1000 ticks without a TC; NOMINAL after an accepted TC(128,1) |
| | S | `REQ-MOD-002: NOMINAL only after an accepted mode TC` | SAFE for 10 s; then TM(1,1), `MODE_CHANGED` SAFE → NOMINAL (cause TC), HK NOMINAL |
| REQ-MOD-003 | — | — | See M4 |
| REQ-MOD-004 | U | `test_mode.c`: `test_REQ_MOD_004_transition_table` | All 18 (current, requested) pairs against ICD §8.3, including the failure data |
| | S | `REQ-MOD-004: forbidden mode TC rejected, mode unchanged` | BOOT, LOW_POWER and 7 → TM(1,2) `BAD_VALUE`, no event, still SAFE |
| REQ-QUA-003 | T | `make fw-test` | `app/` and `services/` built with the host gcc, the strict flags and ASan/UBSan, without the Pico SDK on the include path (`fw/tests/CMakeLists.txt`) |
| REQ-QUA-004 | U + TS | `test_golden_vectors.c`: `test_REQ_QUA_004_{crc,cobs,packet,frame_errors,stream}` · `link/golden-vectors.test.ts`: `REQ-QUA-004: <vector id>` (one test per vector) | ICD §12, GV-1 to GV-4, on 53 vectors (52 at M1, plus `pkt-tm-hk-sid1-m2`). `make vectors-check` checks that the committed vectors match `tools/vectors/make_vectors.py`, and that `build/vectors-{c,ts}.txt` both equal the set of vector IDs |

Not tied to a requirement, but tested: deframer FR-1, ring buffer wrap, event queue
overflow and the `LINK_ERRORS` rate limit, parameter get/set all-or-nothing, `BAD_TYPE`,
TM(1,1) before `MODE_CHANGED`, and the HK period parameter (system test `ICD §8.2`).

## M2: density sensor

C tests are in `fw/tests/unit/` and TS tests in `web/tests/`. **S** tests are in
`web/tests/dens01-system.test.ts`. They check the I2C traffic as well as the telemetry.
Level **D** = unit test of the virtual device or the bus adapter (Vitest).

| Requirement | Level | Tests | What they check |
|---|---|---|---|
| REQ-SENS-001 | U | `test_dens01.c`: `test_REQ_SENS_001_read_is_one_burst`, `…_valid_range_limits`, `…_status_flags_and_order`, `…_bus_errors` | One 4-byte burst from 0x03, 24-bit big-endian decoding, both range limits and one LSB outside them, the order of the checks, and output unchanged on failure |
| | U | `test_dens_mon.c`: `test_REQ_SENS_001_one_read_per_tick`, `…_last_valid_value_kept`, `…_hk_has_the_fresh_value` · `test_hk.c`: `test_REQ_SENS_001_hk_sid1_density_fields` · `link/hk.test.ts`: `REQ-SENS-001: decodes the M2 density fields` | One read per tick, done before HK; the last valid value is kept, with the status and failure count; HK offsets 20–27, encoded and decoded |
| | S | `REQ-SENS-001: one burst read every CTRL_PERIOD` | 100 reads in 10 s, 100 ms ± 1 ms apart, with the expected bytes; HK equals the latest value read on the bus |
| | S | `REQ-SENS-001: housekeeping follows the density`, `…: the last valid value is kept on a fault flag or an out-of-range value` | HK matches the input within the ±0.1 % noise and follows a change; `FAULT` and `OUT_OF_RANGE` keep the last valid value, and the firmware recovers |
| | S | `REQ-SENS-001: a NACK is reported as NACK, and the first read after it works` | Status NACK, not TIMEOUT; 10 failed reads in 1 s and none after the fault clears. Regression test for the TX_EMPTY workaround (`docs/emulator-support.md`) |
| REQ-SENS-002 | U | `test_dens01.c`: `test_REQ_SENS_002_init_bus_traffic`, `…_wrong_id_not_enabled`, `…_no_answer`, `…_enable_write_fails` | Identifier read before the enable write; a device with the wrong identifier is never written to; each failure status |
| | U | `test_dens_mon.c`: `test_REQ_SENS_002_no_answer_stays_safe`, `…_wrong_id_stays_safe`, `…_reset_clears_the_failure` · `link/hk.test.ts`: `REQ-SENS-002: describes DENS_INIT_FAILED` | Event contents, no periodic reads, NOMINAL rejected with `NOT_ALLOWED` until reset, and the event text on the ground |
| | S | `REQ-SENS-002: at boot, the identifier is checked before measuring is enabled`, `…: no device at boot…`, `…: wrong identifier at boot…` | The boot traffic; for each failure, the event, SAFE, no more traffic even once the device works again, NOMINAL rejected, and a ping still answered |
| Device and bus | D | `devices/dens01.test.ts` (13 tests), `devices/i2c-bus.test.ts` (5 tests) | The model against `docs/devices/dens01.md`, with section numbers in the titles; the bus adapter driven through the RP2040 I2C registers, including TX_EMPTY after an address NACK |
| REQ-QUA-003 | T | `make fw-test` | Now also builds `drivers/` without the Pico SDK |

The C timeout path is only tested with the fake HAL: the virtual devices always
answer or send NACK, so a real bus timeout is not exercised (it is from M5, with a hung bus). Real I2C timing,
pull-ups and the NACK behaviour of a real chip are not verified until M13.

## M3: physics and animation

M3 adds no firmware requirement, and `fw/` does not change. The physics is checked against
`docs/physics.md`, with section numbers in the test titles. TS tests are in `web/tests/`.

| Subject | Level | Tests | What they check |
|---|---|---|---|
| REQ-SENS-001 | S | `physics-system.test.ts`: `REQ-SENS-001: housekeeping follows the physics density over a full orbit` | The real firmware over one orbit, with the physics advanced every 20 ms of emulated time. Each HK density equals the true density at the sensor read behind it, within the sensor noise (plus half an LSB of rounding), and follows the day/night variation |
| Model | Unit | `physics/model.test.ts` (9 tests) | Density, orbit period, energy balance (independent of the model's altitude formula), thrust against drag, step size, re-entry and restart, and density inside the DENS-01 valid range during the whole fall |
| Time | Unit | `physics/sim-clock.test.ts` (5 tests) | The grouping of the reports does not change the result; pause; firmware reset |
| Page logic | Unit | `ui/history.test.ts` (4 tests), `ui/orbit-geometry.test.ts` (3 tests) | Sampling, limit, firmware values never repeated; altitude order, flight direction |
| Worker and page | Manual | `make browser-check` (Chrome and Firefox) | HK density within 5 % of the page's true density, twice, and both change; altitude falls, stops on pause, does not rise on a firmware reset, and returns to about 200 km on Restart orbit; expected colours drawn in the orbit view and charts |

The browser check is not part of `make check` or CI. It runs in headless browsers, and its
colour checks do not judge the layout. The re-entry display is not checked in a browser,
because it takes about 28 min to reach. Only the model's stop is tested.

## M4: closed loop

C tests are in `fw/tests/unit/` and TS tests in `web/tests/`. **S** tests are in
`web/tests/ppu01-system.test.ts`, except the closed-loop test in
`web/tests/closed-loop-system.test.ts`.

| Requirement | Level | Tests | What they check |
|---|---|---|---|
| REQ-CTL-001 | U | `test_ctrl.c`: `test_REQ_CTL_001_drag_compensation`, `…_zero_without_a_valid_measurement` | Values and rounding; zero for every status other than `OK` |
| | S | `REQ-CTL-001, REQ-CTL-002: each command matches the sample read in its cycle`, `REQ-CTL-001: zero in each cycle without a valid measurement` | Each command on the bus equals the value computed from the sample read less than 1 ms before. Zero during a NACK or a sensor fault, then thrust resumes |
| | S | closed loop: `REQ-CTL-001, REQ-MOD-003: NOMINAL holds the altitude over a full orbit, SAFE does not` | With the physics in the loop: SAFE loses more than 1 km. NOMINAL stays within 10 m, with thrust within 2 % of drag, both from about 1 s after the first non-zero command |
| REQ-CTL-002 | U | `test_ctrl.c`: `test_REQ_CTL_002_saturation` | Just below and above the limit, a value that would wrap to 0 in 16 bits, and the largest density (64-bit product) |
| | S | `REQ-CTL-001, REQ-CTL-002: …` (above) | Up to 9 900 000 pg/m³: 6 000 µN commanded and produced |
| REQ-CTL-003 | U | `test_ctrl.c`: `test_REQ_CTL_003_below_the_minimum`, `…_event_hysteresis`, `…_leaving_nominal_ends_the_condition` · `test_ppu_mon.c`: `test_REQ_CTL_003_mode_change_between_ticks` | Exact limit, event contents, one event despite noise, its end at 110 %, and leaving NOMINAL, also between two ticks |
| | S | `REQ-CTL-003: below DENSITY_MIN, zero thrust and one event each time it begins` | With sensor noise around the limit, both zero and non-zero commands but a single event |
| REQ-MOD-003 | U | `test_ctrl.c`: `test_REQ_MOD_003_zero_outside_nominal` · `test_ppu_mon.c`: `test_REQ_MOD_003_commands_follow_the_mode` | Zero in BOOT, SAFE and LOW_POWER, and from the first tick after a SAFE command |
| | S | `REQ-MOD-003: only zero commands before NOMINAL, and from the next cycle after SAFE` | Every command on the bus |
| REQ-PPU-001 | U | `test_ppu01.c`: `test_REQ_PPU_001_*` · `test_ppu_mon.c`: `test_REQ_PPU_001_*` · `test_hk.c`: `test_REQ_PPU_001_hk_sid1_ppu_fields` · `link/hk.test.ts`: `REQ-PPU-001: …` | Exact frames from the datasheet, status order, last valid reply kept; one exchange per tick, after the sensor read; HK offsets 28–39, encoded and decoded |
| | S | `REQ-PPU-002, REQ-PPU-001: READ_ID at boot, then one SET_THRUST every CTRL_PERIOD`, `REQ-PPU-001, REQ-FDIR-003: a PPU-01 fault is reported…`, `REQ-PPU-001: BAD_CRC keeps the last valid reply…` | 100 ms ± 1 ms in SAFE and NOMINAL; status, fault code, error count and recovery; a lost PPU-01 stops by its own timeout |
| REQ-PPU-002 | U | `test_ppu01.c`: `test_REQ_PPU_002_*` · `test_ppu_mon.c`: `test_REQ_PPU_002_*` · `link/hk.test.ts`: `REQ-PPU-002, REQ-CTL-003: describes the M4 events` | Exact frame, wrong identifier, all-0 and all-1 replies, each checksum bit; event, NOMINAL refused, no thrust command, both devices missing, reset |
| | S | `REQ-PPU-002: no device at boot…`, `REQ-PPU-002: wrong identifier at boot…` | Event, NOMINAL rejected, only `READ_ID` on the bus even once the device works again, and a ping still answered |
| Device and bus | D | `devices/ppu01.test.ts` (11 tests), `devices/spi-bus.test.ts` (11 tests) | The model against `docs/devices/ppu01.md`; the adapter driven through the RP2040 registers: chip select, an undriven pin, and wrong SPI settings |
| Worker and page | Manual | `make browser-check` (Chrome and Firefox) | Altitude changes in SAFE and NOMINAL, thrust against drag, plume, HK values, and thrust back to 0 after a reset while paused |

**REQ-MOD-003 is about the command.** After a SAFE TC, the zero command is sent on the
next tick (at most 100 ms later). PPU-01's output then takes up to 600 ms to reach 0.

**Deliberate bugs (2026-11-29, manual, in a throwaway copy).** Each of these made at least
one test fail: SPI mode 1, CSn never driven low, a 32-bit drag product, an old density used
after an invalid reading, a CRC initial value of 0, and thrust computed before the sensor
read. Only the system tests caught the first two, because the host tests use a fake HAL.

**Not verified until M13:** SPI and CSn timing (including the CSn waits in `hal_spi.c`), and
the CSn pull-up. rp2040js has no SPI timing, so no test can see them. The closed-loop test
has no message delays between threads. The browser check does, but only over a few seconds.
It also does not judge the layout.

## M5: faults and environment

C tests are in `fw/tests/unit/` and TS tests in `web/tests/`. **S** tests are in
`web/tests/fdir-system.test.ts`, except the storm and clog tests in
`web/tests/closed-loop-system.test.ts`. The U tests in `test_fdir.c` run the whole application
(`obsw`) with fake buses.

| Requirement | Level | Tests | What they check |
|---|---|---|---|
| REQ-FDIR-001 | U | `test_fdir.c`: `test_REQ_FDIR_001_every_reason_at_the_limit`, `…_mixed_reasons_and_consecutive_only`, `test_limits_are_parameters` | Each of the five non-stuck statuses: nothing at 2 failures, event then SAFE at 3, and zero commands from the first. Mixed reasons add up; a valid value restarts the count |
| | S | `REQ-FDIR-001, REQ-FDIR-002, REQ-FDIR-005: … gives SAFE at the third read, then recovers` (NACK, fault flag, out of range) | The cycle of the reaction, on the bus; NOMINAL rejected, then accepted, with no automatic return to it |
| | S | `REQ-FDIR-001: a hung I2C bus gives real SDK timeouts, SAFE, and a responsive firmware` | Status `TIMEOUT` from the real SDK, still 10 Hz, CPU use below 5 %, ping within `PING_MAX_DELAY`, and recovery once the bus is released |
| REQ-FDIR-002 | U | `test_dens_mon.c`: `test_REQ_FDIR_002_stuck_limit_and_recovery`, `…_failed_reads_do_not_change_the_count`, `…_out_of_range_resets_the_count` · `test_fdir.c`: `…_stuck_goes_to_safe` | Samples 49 and 50, recovery with a change of 1 pg/m³, and the counting rule of `dens01.md` §5; SAFE at sample 52 |
| | S | `REQ-FDIR-002: a stuck sensor…`, `REQ-FDIR-002: a noisy sensor is not a fault…` | Every command against its sample number. 20 s of ±20 % noise: no event, still NOMINAL |
| REQ-FDIR-003 | U | `test_fdir.c`: `test_REQ_FDIR_003_ppu_fault` | First reply, event contents, no second event for a new code, and invalid replies not counted |
| | S | `REQ-FDIR-003, REQ-FDIR-005: PPU-01 … gives SAFE in the next cycle, then recovers` (three codes) | The cycle of the reaction, on the bus; the fault code in the event and in HK |
| REQ-FDIR-004 | U | `test_fdir.c`: `test_REQ_FDIR_004_link_fault` | 2 and 3 failures, with invalid replies and rejected commands mixed |
| | S | `REQ-FDIR-004, REQ-FDIR-005: PPU-01 … gives SAFE at the third exchange, before the device timeout…` (disconnected, corrupted replies) | On the bus; also `REQ-PPU-001: BAD_CRC…` in `ppu01-system.test.ts`: SAFE's zero command arrives before the device timeout |
| REQ-FDIR-005 | U | `test_fdir.c`: all tests named `test_REQ_FDIR_005_*`, `test_reset_clears_the_faults` · `test_hk.c`: `test_REQ_FDIR_005_hk_sid1_active_faults` · `link/hk.test.ts`: `REQ-FDIR-005: …` | 9 and 10 good cycles, flapping, one event in SAFE, separate link and PPU faults, a failed boot check not monitored, and NOMINAL still refused after another fault ends; HK in the same cycle, encoded and decoded |
| | S | `REQ-FDIR-005: in SAFE, a fault is reported once…`, `REQ-FDIR-005: a fault present at boot…` | Two faults at once; a boot check failure instead of a fault |
| REQ-FDIR-006 | U | `test_fdir.c`: all tests named `test_REQ_FDIR_006_*` | The exact 90 % limit, cycles 9 and 10, 5 low cycles in the longest ramp, zero commands, invalid replies, and leaving NOMINAL |
| | S | closed loop: `REQ-FDIR-006: with a 50 % clog…`, `…with a 30 % clog…` | Over one orbit with 50 %: one event, still NOMINAL, and 24 to 27 % of the SAFE altitude loss. With 30 %: no event, and altitude held |
| REQ-CTL-002 | S | closed loop: `REQ-CTL-002: in a full storm…` | Over one orbit: command at 6 000 µN, a loss of 85 to 115 m (predicted: about 100 m), and no fault |
| REQ-CTL-003 | U | `test_ctrl.c`: `test_REQ_CTL_003_limit_is_a_parameter` | The limit, its 110 % and the event follow `DENSITY_MIN` |
| Modes and parameters | U, S | `test_mode.c`: `test_REQ_FDIR_fault_goes_to_safe` · `test_params.c` (4 tests) · `ICD §8.2: the limits can be read and changed by TC` | Only NOMINAL changes to SAFE; every default and limit in the ICD; all-or-nothing writes |
| Devices and physics | D, Unit | `devices/dens01.test.ts` and `devices/ppu01.test.ts` (5 new tests), `board.test.ts` (10 tests), `physics/model.test.ts` (6 new tests), `ui/faults-panel.test.ts` (1 test) | Fault modes, the air limit under the ramp, one fault at a time per device, the exact storm curve, the 1.494 ratio, and density in range during a storm |
| Worker and page | Manual | `make browser-check` (Chrome and Firefox) | With the real controls: clog, sensor fault, PPU-01 fault, a fault kept across a firmware reset, and a storm |

**Existing tests changed at M5**, as listed in the approved plan: three in `ppu01-system.test.ts` (the fault
reactions did not exist at M4), one fake value in `test_mode.c`, the HK length and arguments, the
new HK field in exact comparisons, and `params_init()` in two `setUp()` functions. In the "zero in each cycle"
test, each fault now lasts 2 cycles instead of about 5, because 3 cause SAFE. The closed-loop test
now includes the air limit, also as planned. One change was not on the list: `setup()` in
`devices/ppu01.test.ts` also passes an air limit (none by default), for the new test. No check
changed.

**Deliberate bugs (2026-11-29, manual, in a throwaway copy).** Each of these 13 made at least one
test or check fail:

| Bug | Caught by |
|---|---|
| Limit off by one; fault cleared by one good cycle; `MODE_CHANGED` before its cause; NOMINAL allowed during a fault; the end of another fault unblocks a failed boot check; failed boot check still monitored; shortfall switches to SAFE | host and system tests |
| A NACK resets the stuck count; shortfall compared with the current command; `BAD_CRC` counts as good for a PPU-01 fault | host tests only |
| PPU-01 ignores the air limit; the storm does not change the density | device or physics unit tests, and closed-loop tests |
| The worker does not apply the faults to the new board after a reset | browser check only (tried in Chrome) |

**Not verified:** real I2C timeouts and bus recovery (M13). The hung-bus test shows how the SDK and
the firmware behave in rp2040js, not how a real bus recovers. The closed-loop tests still have no
message delays between threads, and the browser check only covers a few seconds at a time.

## M6: polish and deploy

M6 adds no firmware requirement, and `fw/` does not change.

| Subject | How | What is checked |
|---|---|---|
| Boot ROM stub | `web/tests/bootrom.test.ts` (8 tests) | Vectors with their Thumb bits, magic number, version 0, empty tables, nothing after the stub. On the emulated CPU: the lookup, the fault loop, the exact jump to boot2 with `LR` = 0. The **real firmware** boots from the reset vector after `LR` was set to another value |
| | `make bootrom-check` | `bootrom.ts` matches its assembly source |
| | `first-light.test.ts` (only the ROM's name changed) | The firmware still does not use the ROM. The positive control still detects ROM use |
| | Manual, 2026-12-02 | Same `firmware.bin` SHA-256 just before and just after the swap, with the same version string |
| Licenses | `make notices-check`, `make objects-check` | The notices match the pinned sources. Every third-party object in flash or RAM has been reviewed, and the objects found cover at least 90 % of the firmware |
| Built site | `make dist-check` | Required files, file types, license text, and no old boot ROM (its name, or its first words as numbers or bytes) |
| Page | `make browser-check` (manual) | The About panel, and both license files loaded through its links. At `/` in Chrome and Firefox, and in a sub-folder in Chrome |
| Deploy | Manual, to a **local** folder | The dry run copies nothing. The deploy copies `web/dist` and keeps an unrelated file. No target: it stops |
| Publishing copy | Manual rehearsal, nothing pushed | 62 commits, the same authors, dates and messages, and no old image found by the script or by `git log -S`. `make check` passes on the latest commit at that point, M5, M4, M2 and the last M0 commit |
| CI | Local preparation only | All the steps of `make check` pass as user 1001. The workflow files are valid YAML, and their permissions and pinned commits were checked |

**Deliberate problems (2026-12-02, manual, in a throwaway copy).** All 20 were caught:

| Problem | Caught by |
|---|---|
| In the stub: the reset vector without its Thumb bit or pointing to the wrong code, `LR` not set to 0, a lookup that returns a value, version 1, extra data, a fault loop that does not stop | `bootrom.test.ts` |
| In the stub: the jump to boot2 without its Thumb bit | **Missed at first:** rp2040js ignores that bit, so the firmware still booted. Caught by a test added because of this |
| An out-of-date `bootrom.ts` | `bootrom-check` |
| Out-of-date notices; a changed license in a dependency | `notices-check` |
| An unreviewed linked object | `objects-check` |
| In `web/dist`: the old ROM (its name, or its first words in hexadecimal, decimal or raw bytes), missing notices, a source map, the wrong license text, an empty firmware | `dist-check` |

**Not verified:** CI on GitHub, GitHub Pages, the homelab server, and how the Mermaid diagrams look.
The old-ROM check in `dist-check` looks for known patterns, so it would not find an altered or
compressed copy. The stub has only been tested in rp2040js, and is only meant for it.

### How the C suite reads the JSON vectors

The host Unity build does not parse JSON. `tools/vectors/to-c-header.mjs`
turns `shared/vectors/*.json` into a generated C header under `build/`
before the build, and fails on any field it does not know. That way both
suites read the same source files, and nobody copies a vector by hand.

## Requirement review history

- 2026-11-29, M5 review, accepted with the M5 plan and applied in requirements v0.5 and
  ICD v0.6: one counter for every failed sensor read, whatever the reason (REQ-FDIR-001), a counting
  rule for stuck values (002), one valid reply is enough for a PPU-01 fault (003), PPU-01 link loss (004, new), when a
  fault ends and what it blocks (005, new), and thrust shortfall (006, new). A shortfall is
  only reported, although `CLAUDE.md` §4 says that any detected fault leads to SAFE ("to be
  confirmed" in the requirements): in SAFE, the satellite would fall faster.

- 2026-11-29, M4 review, accepted with the M4 plan and applied in requirements v0.4 and
  ICD v0.5: PPU-01 boot check (REQ-PPU-002, and REQ-PPU-001 applies after it); REQ-MOD-003
  covers the commands that are sent, because none is sent after a failed check; zero
  thrust without a valid density (REQ-CTL-001); in NOMINAL only, one event per occurrence,
  ending at 110 % of the limit (REQ-CTL-003).

- 2026-11-28, M2 review, accepted with the M2 plan and applied in requirements v0.3 and
  ICD v0.4: after a failed boot check, NOMINAL is rejected until reset (before, a TC could
  enter NOMINAL without a sensor), and there are no periodic reads (REQ-SENS-001/002).

- 2026-11-28, M1 review: eight issues raised (counter naming, unknown APID, ping
  delay endpoints, HK period and tolerance, reset cause at M1, "valid" TC,
  missing transition table, C/TS codec equivalence). All accepted by the owner and
  resolved in `docs/requirements.md` v0.2 and `docs/icd-tmtc.md` v0.2.
