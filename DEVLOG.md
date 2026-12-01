# DEVLOG

## 2026-12-02: M6 Polish and deploy (open: needs the publishing steps)

Branch `m6-polish-deploy`, created from `m5-faults-environment` because M5 is not merged yet. Not pushed.
**Merge M5 first, then M6.**

**M6 is not finished.** Everything that can be done locally is done. CI on GitHub, GitHub Pages and
the homelab deploy have **not run**. They need Marc-Antoine's steps (`docs/publishing.md`).

### Done
- **Boot ROM (the blocking part):** the RP2040-B1 image is replaced by our own 52-byte MIT stub, in
  Thumb assembly (`web/bootrom/`, ADR 0003). The ROM-usage test passes unchanged with it. Built with the
  same version string just before and just after the swap, `firmware.bin` has the same SHA-256. `fw/`
  has no changes.
- **Licenses:** MIT for the project (Marc-Antoine's choice). `THIRD-PARTY-NOTICES.txt` is generated
  from the pinned sources and served with the site. `make check` now also runs `bootrom-check`,
  `notices-check`, `objects-check` and `dist-check`.
- **Page:** an About panel (real and simplified parts, licenses), linked from the header.
- **Docs:** `docs/architecture.md`, `docs/publishing.md`, README in English, and a draft in
  Spanish **waiting for Marc-Antoine's validation**. A 15 s GIF (0.60 MB), recorded at real speed.
- **CI and Pages workflows:** least privilege, with GitHub's own actions pinned by commit. Pages is
  off until `PAGES_ENABLED` is `true`.
- **Deploy:** `make deploy` and `make deploy-dry-run` (`rsync`, never with `--delete`). The target
  stays out of the repository.
- `make check` (firmware and host tests rebuilt from scratch): exit 0. 19/19 host test
  executables, 217/217 Vitest tests (8 new), all 55 vectors checked by both suites, 34 linked
  third-party objects reviewed, zero compiler warnings (only the known TinyUSB CMake message).
  No allocator or ROM lookup is linked (checked with `nm`).
- `make browser-check`: exit 0 in headless Chrome 156 and Firefox 158, at 1.00× real time. The
  earlier checks are unchanged, and new ones cover the About panel and license files. The same check
  also passed in Chrome with the site in a sub-folder (`/vleo-abep-sim/`), as on GitHub Pages.
- **Local deploy:** the dry run copied nothing. The deploy copied all 7 files, identical to
  `web/dist`, and kept an unrelated file. Without a target, both commands stop.
- **Publishing rehearsal, with nothing pushed:** 62 commits copied without the old image, with the
  same authors, dates and messages. `git` finds no trace of the image in the copy. A second
  copy had the same hashes. There, `make check` passes on the latest commit at that point, M5,
  M4, M2 and the last M0 commit. On the first commit with the old image, it fails as in the original,
  because that commit has no tests yet.
- **CI preparation:** all the steps of `make check` pass as user 1001 without an account in the
  image, like the usual user of GitHub's runners.
- **Deliberate problems:** 20 in a throwaway copy, all caught (`docs/verification.md`). One was missed
  at first, which led to a new test (see below).
- **Looked at** the About panel (1280 and 390 px wide, headless Chrome) and at frames of the GIF.

### Decisions
Accepted by Marc-Antoine with the M6 plan (defaults of Q1–Q7):
- MIT for the whole repository.
- The repository stays private, and its history is not changed. The public version will be a
  rewritten copy in a new repository.
- Claude prepares everything locally. Marc-Antoine does everything that goes outside this machine.
- The app still starts at boot2. A new test covers the stub's reset vector. It replaces
  `make coldboot-experiment`, which looked for text that has not been sent on UART0 since M1.
- No image cache in CI for now. No `--delete` in the deploy.
- In the existing tests, only the ROM's name changed. No checks changed.

Made during implementation:
- **ROM version 0, not 1 as in the plan.** In the SDK, 1 means RP2040-B0. Its ROM float setup would then
  copy a table from the address our lookup returns, which is 0. Version 0 skips the copy.
- **The stub is not described as a clean-room implementation.** At M0, Claude read the ROM's header
  source and saw the first words of the image. ADR 0003 says so.
- **Two licenses had not been recorded:** `printf` (MIT, Marco Paland), part of the SDK code in the
  firmware, and Vite's module loading helper (MIT), in the page script.
- **The first GIF was misleading.** Its automatic palette had merged rare colours: drag had the
  model's colour. The palette now includes the page's main colours, and the script stops if one
  that matters in the scene is missing.
- **The Pages workflow does not use `configure-pages`:** the site's paths are relative.
- **A script makes the public copy,** because a long list of manual git commands would be easy to
  get wrong. It only reads this repository. It checks first that its search finds the old
  image, so finding nothing in the copy means something.
- **⚠ A trap in the publishing steps:** if the new repository takes the old one's name, `origin` in the old
  clones points to the public repository, and a normal push could publish the old image. The
  checklist says to change `origin` first, then to work only in a fresh clone.
- **`make clean` does not delete the generated `web/public/LICENSE.txt`.** A safety check in Claude
  Code blocked the command that contained this edit, so Claude left the target as it was. The file
  is harmless: git ignores it, and it is copied again when `LICENSE` changes.

### Emulator findings
- **rp2040js ignores the Thumb bit of a `BX` address** (`BXWritePC`: `address & ~1`). The stub
  booted without that bit in its jump to boot2, but a real Cortex-M0+ would fault. **Booting in the
  emulator cannot check it.** A test now checks the exact address.
- The firmware boots from the stub's reset vector. The cold boot that failed at M0 used the old
  image, which stopped soon after reading a register that rp2040js does not have.

### Concepts introduced (for interview prep)
- **Vector table and Thumb bit:** at reset, a Cortex-M0+ loads SP from word 0 and PC from word 1. It
  only runs Thumb code, so bit 0 of an address loaded by `BX` or from the vector table must be 1. This
  bit selects the instruction set, and is not part of the address. If it is 0, the CPU faults.
- **RP2040 boot:** the ROM loads boot2 (256 bytes) from flash, checks its CRC and runs it. boot2 sets
  up the flash interface so that code can run directly from flash. It then loads the firmware's
  vector table, and `crt0` prepares memory and calls `main()`. `LR` = 0 tells boot2 that the ROM started it.
- **Linker script and map:** the script decides where each section goes (here, the vector table at
  address 0). The map shows what was linked and where. It also lists objects that were considered, then
  dropped, so a license check must look only at what takes up memory.
- **Independent implementation and clean room:** in a strict clean room, the people writing the code
  have not seen the original. Writing independent code after seeing part of it can be legitimate, but
  it must not be called a clean room.
- **Permissive licenses have conditions:** MIT and BSD notices must go with the copies, including the
  scripts of a web page and a firmware binary. libgcc is under the GPL, but the GCC Runtime Library
  Exception allows this use.
- **Git history is part of what you publish:** deleting a file does not remove it from old commits.
  Rewriting them changes the hash of each changed commit and of every commit after it. After a
  force-push, the server can still keep the old ones.
- **Least privilege in CI:** pull requests run code from other people, so CI only has read access. Only the
  deploy job can publish, and it runs no code from the repository. Actions are pinned by commit, because
  a tag can be moved.
- **What an emulator cannot show:** a test on an emulator only proves what it models. Where it is more
  tolerant than the chip, as with the Thumb bit, check the exact value.

### Open issues
**For Marc-Antoine, to finish M6** (`docs/publishing.md`):
1. Merge M5, then M6. Validate `README.es.md`, and review the text of the About panel and of the README.
2. Make the public copy, and push it to a new repository. **Follow the order in the checklist.**
3. Check that CI passes there, then make it public and turn on Pages.
4. Create `deploy.mk`, then run `make deploy-dry-run` and `make deploy`.
5. Once the addresses are known, add them to the READMEs and the About panel, with a CI badge.

Also open:
- **The old image is still in this repository's history.** It must stay private.
- **Layering:** `hal_uart` uses the ring buffer in `services/`, an exception to "dependencies point
  down only" in CLAUDE.md §4. Documented, not changed.
- **CLAUDE.md** (not edited): the §7 layout does not have the new files (such as `LICENSE`,
  `web/bootrom/` and `pages.yml`), and the §8 table does not have the new targets. §4 still says that
  any detected fault leads to SAFE (see M5).
- The Mermaid diagrams in `docs/architecture.md` have not been rendered. Check them on GitHub.
- The page was only looked at in headless Chrome, not in Firefox or on a real phone.
- Carried over: the M5 document reviews, ICD §13 to §15, its detection limits, I2C bus recovery and
  timing on a real Pico (M13), the drag constant in two places, the re-entry display (never seen in a
  browser), and no table view of the charts. `.vscode/` is untracked and was left alone.

### Next step
Marc-Antoine's publishing steps, then close M6 here with their results. After that, M7: the INA219
power monitor (real register map), the eclipse and LOW_POWER mode.

## 2026-11-29: M5 Faults and environment

Branch `m5-faults-environment`, not pushed. The final checks and this entry are from 2026-12-01.

### Done
- **Docs:** requirements v0.5 (REQ-FDIR-001 to 003 reworded, 004 to 006 new), ICD v0.6, `dens01.md`
  and `ppu01.md` v0.2, `docs/physics.md` v0.3 (§3.1 storm, §9 intake), the M5 part of
  `docs/verification.md`, `docs/emulator-support.md` (hung I2C bus) and both READMEs.
- **Firmware:** new `app/fdir` (fault detection), stuck-value check in `dens_mon`, and a table in
  `params` with four new parameters. HK SID 1 goes from 40 to 44 bytes (`active_faults`). Five new
  events. Size: 21.4 KB text and 3.4 KB bss. No allocator or ROM lookup is linked (checked with
  `nm`), and the unchanged ROM-usage test still finds no ROM access.
- **Web:** stuck, noisy and out-of-range sensor, thrust limited by the collected air, a solar storm
  and a clogged intake in the physics, and an **Environment and faults** panel. Faults stay
  across a firmware reset.
- **Results on the real firmware (system tests, one full orbit in NOMINAL):**

  | Conditions | Altitude change | Predicted |
  |---|---|---|
  | Normal | −0.08 m | about 0 |
  | Full storm | −103.3 m | about −100 m |
  | 50 % clog | −303.4 m (25.0 % of the SAFE loss) | 25.3 % of it |

- `make check` (firmware and host tests rebuilt from scratch): exit 0. 19/19 host test
  executables, 209/209 Vitest tests (44 new), all 55 vectors checked by both suites, web build
  OK, zero compiler warnings (only the known TinyUSB CMake message).
- `make browser-check`: PASS in headless Chrome 156 and Firefox 158, at 1.00× real time, with no
  new console messages. With a 60 % clog, thrust was 0.598 of drag in both, as `physics.md` §9
  predicts (1.494 × 0.4). All the earlier steps and checks are unchanged. An earlier run on the
  same page also printed PASS for both, but its background task lost the exit code, so I ran
  it again in the foreground.
- **Looked at the page** in headless Chrome screenshots (1280 px and 390 px wide) with a storm, a
  clog and a sensor fault active. Two layout problems, now fixed: the panel's note was split by its
  `<em>`, and the controls were laid out 3 + 1.
- **Deliberate bugs:** 13, in a throwaway copy, all caught (list in `docs/verification.md`).
  Three were caught only by host tests, and one only by the browser check.

### Decisions
Accepted by Marc-Antoine with the M5 plan (defaults of Q1–Q7, no objection):
- **One counter for every failed sensor read**, whatever the reason. NACK, timeout, `FAULT` and
  `NOT_READY` do not change the stuck count, so an occasional NACK cannot hide a stuck sensor.
- **A fault ends after 10 good cycles in a row.** Until then NOMINAL is refused, and its end never
  changes the mode.
- **PPU-01 link loss** (3 failed exchanges in a row) also leads to SAFE.
- **A thrust shortfall is only reported**, although CLAUDE.md §4 says that any detected fault leads
  to SAFE. In SAFE, the satellite would fall faster.
- **DENS-01 is upstream of a clog.** Behind it, the sensor could not tell a clog from thin air.
- **Four limits are parameters.** `THRUST_MAX`, the drag constant, the clear limit and the shortfall
  values stay compile-time constants.
- **Demo values:** storm ×2 with a 600 s time constant; intake η 0.4, 0.16 m² and 40 km/s; noise
  ±20 %, with no reaction from the firmware.
- **I2C bus recovery moves to M13.** rp2040js has no SDA/SCL levels, so it could not be tested.
- **The list of changes to existing tests.** One change was not on it: `setup()` in
  `devices/ppu01.test.ts` now also passes an air limit (none by default), for the new test. No
  check changed.

Made during implementation:
- **I had weakened a test, and fixed it before the commit.** My first version of the `BAD_CRC`
  change checked "commands still arrive" after 1 s, when the device timeout would also have
  stopped the thrust. It would have passed even if no command arrived. It now measures the
  output 490 ms after the last good exchange, before that timeout, as the plan required. With a
  disconnected device instead, it fails.
- **Link health also looks at the `CMD_ERR` flag.** The driver reports `FAULT` before
  `CMD_REJECTED`, so the status alone would hide a rejected command during a fault.
- **A change made while paused updates the thrust on the page at once:** the worker sends a
  `time` message.
- After **Reset firmware**, the console says which conditions are still active.
- Controls use `autocomplete="off"`. Browsers can restore form values on reload, and the page
  could then show a fault that is not active.

### Emulator findings
- **A hung I2C bus can be tested.** If the address phase never finishes, the real SDK times out
  (2 ms per cycle). The firmware reports `TIMEOUT`, goes to SAFE at the third read and answered
  a ping in 1.2 ms. Once released, the next read works with no bus recovery. This does not show
  what a real bus would do (M13).
- The SDK's I2C read has one wait without a timeout (`i2c_get_write_available()`). From reading
  the sources, our reads should not get stuck there: each transfer starts with an empty FIFO
  (see `docs/emulator-support.md`). To confirm on hardware (M13).

### Concepts introduced (for interview prep)
- **FDIR** (fault detection, isolation and recovery): *detect* that something is wrong, *isolate*
  the faulty part (here, separate bits for the sensor, the unit, its link and the thrust), then
  *recover*. Here the firmware only makes the system safe. Returning to NOMINAL is the
  operator's decision.
- **Debouncing and latching:** N bad cycles in a row start a fault, and M good ones end it. In
  between, it stays active (latched). A glitch does not stop the thrust, and each fault gives one
  event when it starts and one when it ends, even if it flaps in between. The cost is N cycles of
  delay. Consecutive counts also have a blind spot: a sensor that fails 2 reads out of 3 never
  triggers a fault.
- **Fail-safe or fail-operational:** fail-safe means stopping in a safe state. Fail-operational
  means continuing, perhaps with reduced performance. The choice depends on which is worse. With a
  wrong density, thrust cannot be trusted, so stop. With a clogged intake, reduced thrust is
  still better than none.
- **Stuck values and false alarms:** a stuck value looks valid, so finding it needs history. The
  check only works because a healthy sensor is always noisy. In the worst case (noise of ±1 LSB), a
  sample repeats the previous one about half the time, so 50 in a row has a probability of
  about 0.5⁴⁹ ≈ 2e-15. A sensor with too little noise would give false alarms.
- **No information is not good news:** a reply with a bad CRC says nothing about the PPU-01 fault
  flag, so it counts as neither good nor bad. Counting it as good could end a real fault.
- **Compare a measurement with the command it answers:** `MEAS` is latched before the new command
  acts, so it answers the previous one. The limit must also be longer than the slowest normal
  ramp (5 low cycles here, for a limit of 10).
- **Clock stretching and bus recovery:** an I2C target can hold SCL low to slow the controller
  down. If it never lets go, a timeout stops the firmware from waiting forever, but does not free
  the bus. If a target holds *SDA* low instead (for example because the controller was reset
  during a read), the usual recovery is up to nine SCL pulses, until it releases SDA, then a STOP.
- **Table-driven parameters:** the limits are `const` data in flash and the values are in RAM. One
  function checks every parameter, and a new one needs an ID and one line in the table.
- **Exact discretisation:** the storm uses `1 − e^(−dt/τ)`, the exact solution over one step. With
  Euler (`dt/τ`), the level would depend on the step size.
- **Deliberate bugs (mutation testing):** a passing test only proves something if it fails when
  the code is wrong. The new C tests passed first time, so this check mattered.

### Open issues
- **Owner review needed:** the final wording of requirements v0.5, ICD v0.6 (§16), `dens01.md` and
  `ppu01.md` v0.2, and `docs/physics.md` v0.3. Still waiting: ICD §13 to §15.
- **CLAUDE.md §4** still says that any detected fault leads to SAFE. The shortfall is now an
  exception. Claude did not edit the file: that is for Marc-Antoine to decide.
- **Not detected:** sensor noise, a sensor that never fails 3 times in a row, and a clog below
  about 40 % (above about 33 %, thrust is already up to 10 % too low). These are the values
  when the command equals the drag.
- **A stuck sensor is used for about 5 s** (7.5 simulated minutes) before it is detected. Drag can
  change by up to about 16 % in that time, and by more while a storm starts or ends.
- The storm and intake values are demo values. The power the thruster would need is not
  modelled (M7).
- **The drag constant** is still in two places (firmware and `config.ts`).
- The page was only looked at in headless Chrome, not in Firefox or on a real phone. At 390 px,
  the "DENS-01" label wraps at its hyphen.
- `.vscode/` is untracked and was left alone.
- Carried over: the `bootromB1` replacement (blocks M6), the project license, the newlib and uPlot
  notices (M6), I2C bus recovery (now M13), SPI and I2C timing on a real Pico (M13), the
  re-entry display (never seen in a browser), and no table view of the charts.

### Next step
M6, polish and deploy. **Blocking:** replace `bootromB1` with our own MIT-licensed stub, using the
list in `docs/emulator-support.md`. Then the license decision, third-party notices, README EN/ES
with a GIF, About panel, `docs/architecture.md`, CI, the homelab deploy and the GitHub Pages mirror.

## 2026-11-29: M4 Closed loop (PPU-01)

Branch `m4-closed-loop`, not pushed.

### Done
- **Docs:** `docs/devices/ppu01.md` (draft), requirements v0.4, ICD v0.5, `docs/physics.md` v0.2
  (§8, the firmware's drag estimate), `docs/emulator-support.md` (SPI), the M4 part of
  `docs/verification.md`, the README status and `tools/README.md`.
- **Firmware:** `hal/hal_spi` (polled, software chip select), `drivers/ppu01`, `app/ctrl`
  (drag compensation) and `app/ppu_mon`. Each tick reads the density, computes the thrust,
  exchanges one frame with PPU-01, then sends HK if due. HK SID 1 goes from 28 to 40 bytes. New
  events: `PPU_INIT_FAILED` and `INSUFFICIENT_INTAKE`. Size: 20.0 KB text and 3.4 KB bss. No
  allocator or ROM lookup is linked (checked with `nm`), and the unchanged ROM-usage test
  still finds no ROM access.
- **Web:** SPI bus adapter and PPU-01 model (output ramp, command timeout, four faults). The
  worker sends PPU-01's actual output with the emulated time, and the physics uses it. The page
  has a plume and PPU-01 values in the HK panel.
- **Result on the real firmware (system test, one full orbit):** SAFE loses 1 213.6 m. NOMINAL
  changes by −0.08 m (range −0.08 to +0.50 m), with thrust within 0.43 % of drag.
- `make check` (firmware and host tests rebuilt from scratch): exit 0. 17/17 host test
  executables, 165/165 Vitest tests (35 new), all 54 vectors checked by both suites, web build
  OK, zero compiler warnings (only the known TinyUSB CMake message).
- `make browser-check`: PASS in headless Chrome 156 and Firefox 158, at 1.00× real time, with no
  new console messages. In both, over 4 s the altitude fell by 104 m in SAFE, and did not
  change in NOMINAL (to the 1 m shown on the page). All the earlier checks are unchanged.
- **Looked at the page** in headless Chrome screenshots (1280 px and 390 px wide) after 40 s in
  NOMINAL: the plume, charts, and panels look right. No layout fix was needed.
- **Deliberate bugs:** six, in a throwaway copy, all caught (list in `docs/verification.md`).

### Decisions
Accepted by Marc-Antoine with the M4 plan (defaults of Q1–Q6, no objection):
- **PPU-01 boot check** (REQ-PPU-002). After a failure, NOMINAL is refused and nothing more is
  sent. PPU-01's power-on state and its 500 ms command timeout keep thrust at 0.
- **Zero thrust in any cycle without a valid density.** An older value is never used.
- `THRUST_MAX` = 6 000 µN and `DENSITY_MIN` = 20 000 pg/m³, both still TBC.
- `INSUFFICIENT_INTAKE`: only in NOMINAL, once per occurrence, with a 10 % hysteresis.
- PPU-01 rejects a setpoint above its limit instead of limiting it, so a firmware bug is
  visible. Its faults clear by themselves, but thrust then needs a new non-zero command.
- Thrust limited by the available air waits for M5, with the clogged intake. The control values
  are compile-time constants until M5. The PPU fault is only reported: the switch to SAFE
  is M5.

Made during implementation:
- **`TIMED_OUT` is shown in the reply to the next accepted command.** In my first draft, that
  command cleared it before the reply, so the firmware could almost never see it. Changed
  before the plan was approved.
- **The wait before CSn goes high is 2 µs, not 1 µs.** The SDK call can return when the last bit
  is sampled, half a clock period before the last falling edge. With 1 µs, only about 0.5 µs
  would be left after that edge, and the datasheet asks for 1 µs. No test can see this
  (no SPI timing in rp2040js): to be checked on hardware (M13).
- **The control law is also told the mode after each TC**, or SAFE then NOMINAL between two ticks
  would not end the `INSUFFICIENT_INTAKE` condition.
- **A `time` message is also sent on a firmware reset.** Otherwise, a reset while paused left the
  old thrust and plume on screen. The browser check covers it.
- **Existing tests:** only the changes listed in the plan (the HK length and the exact HK
  comparisons). Two problems were in my new tests, before they were committed:
  - Some SPI adapter tests passed for the wrong reason, because of the `masterMode` bug below.
    The test that expects a reply failed, and that is how the bug was found.
  - A limit of more than 20 different commands was a guess that the ±0.1 % noise cannot
    guarantee. The test now checks each density level, using the size of the noise. The exact
    check (each command against its sample) did not change.

### Emulator findings
- **rp2040js `masterMode` reads the MS bit in SSPCR0 instead of SSPCR1**, so it is always false
  with 8-bit frames. I missed it when reading the source for the plan. Transfers do not use it.
  Our adapter reads SSPCR1 itself, and rp2040js is not patched.
- `spiMode` swaps modes 2 and 3 (no effect in mode 0), and the enable bit is not checked on
  transmit (our adapter checks it).

### Concepts introduced (for interview prep)
- **SPI modes:** CPOL is the idle level of the clock. CPHA selects the edge that samples the
  data: the first (0) or the second (1). In mode 0 (CPOL = 0, CPHA = 0), the clock idles low and
  data is sampled on the rising edge. If the two sides use different modes, bits can be read at
  the wrong time.
- **Full duplex:** each clock moves one bit in each direction, so every byte sent also receives
  one. A reply cannot depend on the byte that is still arriving. That is why PPU-01 has a
  filler (turnaround) byte, and why reading means sending filler bytes.
- **Software chip select:** CSn marks the start and end of a frame, and here it stays low for
  all its bytes. As a GPIO, it is set to 1 *before* the output is enabled. `gpio_init()` leaves
  the value at 0, so the other order would briefly select the device.
- **No acknowledge, so a checksum:** I2C has an ACK bit and SPI has none. A missing device just
  reads as constant bits. A CRC with an initial value of 0 gives 0 for an all-0 message, so a
  missing device would look valid. That is why the initial value here is 0xFF. A CRC-8
  misses about 1 random error in 256, so the identifier is checked too.
- **Feedforward and feedback:** feedforward acts on a measured disturbance (density, so drag).
  Feedback acts on the error in the result (altitude). Feedforward alone cannot correct an
  altitude error: it holds the current altitude, and small errors add up. But a delay
  cannot make it oscillate, because the altitude error is not fed back. M8 adds feedback.
- **Saturation before narrowing:** 65 536 converted to `uint16_t` becomes 0. Limiting the value
  after the conversion would turn maximum thrust into none.
- **64-bit intermediate values:** 10 000 000 × 13 345 = 1.3e11 does not fit in 32 bits. One operand
  is converted to `uint64_t` *before* the multiplication. Converting the result would be too
  late. The Cortex-M0+ has no 64-bit divide instruction, so the compiler calls a library
  function (`__aeabi_uldivmod`), here the SDK's version. It runs once per tick.
- **Hysteresis:** two limits, one to enter a condition and a higher one to leave it. With one
  limit, noise around it would send an event on many ticks.
- **Command timeout (a safety function in the actuator):** PPU-01 stops by itself when commands
  stop. It does not rely on the firmware, so it still works if the firmware crashes or the
  bus fails.
- **Measure, compute, act, report:** this fixed order keeps the time from measurement to command
  short and constant, and makes HK consistent.

### Open issues
- **Owner review needed:** `docs/devices/ppu01.md` (draft v0.1), the wording of requirements v0.4
  and ICD v0.5 (§15), and `docs/physics.md` v0.2. Still waiting: `docs/devices/dens01.md` v0.1, ICD
  §13 and §14, and the wording of requirements v0.3.
- **The drag constant is in two places:** `CTRL_DRAG_PN_PER_PG` in the firmware follows from
  `web/src/physics/config.ts`. If one changes, the other must too. The closed-loop test would
  notice a difference of more than about 2 %.
- **Control law v1 never regains altitude**, and below about 178 km it can no longer cancel
  all the drag on the day side (about 168 km on average over an orbit).
- **PPU fault in NOMINAL:** the firmware reports it, stays in NOMINAL and keeps sending its
  command (M5).
- **Message delays:** the page was only checked for a few seconds at a time. A simulation
  before the implementation showed an offset of a few metres even with 500 ms each way.
- **To check on a real Pico (M13):** SPI and CSn timing, the 2 µs wait, the CSn pull-up, and a
  missing device reading as 0x00 (MISO held low by the RP2040's pull-down).
- In NOMINAL, the thrust line covers the drag line in the chart, because they are almost equal.
- The page was only looked at in headless Chrome, not in Firefox or on a real phone.
- `.vscode/` is untracked and was left alone.
- Carried over: the `bootromB1` replacement (blocks M6), the project license, the newlib and uPlot
  notices (M6), I2C bus timeouts and recovery (M5), the re-entry display (never seen in a
  browser), and no table view of the charts.

### Next step
M5, faults and environment: page controls for a solar storm, the sensor and PPU faults and a
clogged intake, and the firmware's reactions (REQ-FDIR-001/002/003). To decide: how the
available air limits thrust, and which limits become parameters (ICD `0x0100`+).

## 2026-11-29: M3 Physics and animation

Branch `m3-physics`, not pushed. `fw/`, `shared/vectors/`, the ICD, the requirements and the
device documents are unchanged.

### Done
- **Docs:** `docs/physics.md` (draft), the M3 part of `docs/verification.md`, uPlot in
  `docs/third-party.md`, the README status, and `tools/README.md`.
- **Physics** (`web/src/physics/`): a nearly circular orbit with drag, an exponential atmosphere
  with a day/night variation, a thrust input (0 until M4), and re-entry at 120 km. `SimClock`
  turns emulated time into fixed 1 s steps.
- **Link to the firmware:** the worker sends a `time` message about every 20 ms of emulated
  time. The page advances the physics and returns the density with the existing `env` message.
- **Page:** orbit animation, three uPlot charts, and a physics panel with **Restart orbit**. The
  density chart shows the model as a line and the firmware's values as points. The M2 slider
  is gone.
- **System test:** over a full orbit, every density reported by the real firmware matches the
  physics within the sensor noise.
- `make check` (firmware and host tests rebuilt from scratch): exit 0. 14/14 host test
  executables, 130/130 Vitest tests (22 new), all 53 vectors checked by both suites, web build
  OK, zero compiler warnings (only the known TinyUSB CMake message).
- `make browser-check`: PASS in headless Chrome 156 and Firefox 158, at 1.00× real time. In both,
  the measured density was within 2 % of the true one at both compared points (limit: 5 %).
- **Looked at the page** in headless Chrome screenshots, at 1280 px (after 75 s, more than one
  orbit, then after the fixes) and 390 px wide. That showed three layout problems, now fixed:
  the toolbar made the page too wide on narrow screens, the "raw frames" toggle overlapped its
  header border (there since M1), and there was empty space under the orbit view.

### Decisions
Accepted by Marc-Antoine with the M3 plan:
- 20 kg, 0.2 m², time warp 90 and a ±30 % day/night variation. These are demo values: one
  orbit takes about 59 s on screen and loses 1.2 km.
- After re-entry, the model stops until Restart orbit. A firmware reset does not move the
  satellite. The slider is removed, and thrust is shown as a true 0. uPlot 1.6.32 for the charts.
- **Two browser checks replaced, because they used the slider.** They compared HK with a fixed
  value (±0.2 %). Now HK must be within 5 % of the page's true density, which changes by up to
  3.4 % between two reports. The exact check is in the new system test. No other existing
  test or check was loosened, and the M2 system tests are unchanged.

Made during implementation:
- Each `time` message carries a boot number. Without it, a message sent just before a firmware
  reset but received after it could be mistaken for time from the new boot.
- Firmware points are drawn under the model line, or they would hide it.
- The chart colours were checked with a script for colour-blind separation and contrast against
  the panel colour, not chosen by eye.

### Concepts introduced (for interview prep)
- **Three kinds of time:** wall-clock (the viewer), emulated (the RP2040's clock) and simulated
  (the orbit, 90 times faster than emulated time). The firmware's 100 ms control period is
  therefore 9 s of orbit. M4's control law has to work with that.
- **Fixed time steps:** with a variable step, the result would depend on when messages happen
  to arrive. Here the number of steps comes from the total emulated time, so the same emulated
  time (and thrust) always gives the same orbit. Adding up small differences would also add up
  rounding errors.
- **Explicit Euler:** work out the rates at the start of a step and apply them for the whole
  step. It is simple, and accurate enough when little changes during a step. Halving the step
  is a quick way to check that.
- **Drag makes a satellite speed up:** the orbital energy is −μ/2a. Drag removes energy, so the
  orbit gets lower, and lower circular orbits are faster. The fall releases twice the energy
  that drag removes. The other half becomes speed.
- **Scale height:** the climb that divides the air density by e. With 40 km, falling from 200 to
  120 km multiplies the density by e² (about 7.4), so the fall gets faster and faster.
- **Checking a model independently:** the energy test uses work = force × distance, not the
  model's altitude formula. An error in that formula would make the two disagree.
- **Telemetry sampling and delay:** housekeeping is a sample taken once per second, so it is
  always a little old. Comparing it with the current true value gives an error even with a
  perfect sensor. The system test compares it with the value at the time of the read.

### Open issues
- **Owner review needed:** `docs/physics.md` (draft v0.1). Still waiting for approval:
  `docs/devices/dens01.md` v0.1 and ICD §13, plus the wording of requirements v0.3 and ICD
  v0.4 (§14).
- **`DENSITY_MIN` (TBC):** in this model, 2e-11 kg/m³ is at about 292 km (278–303 km between
  night and day), well above the start orbit. I suggest keeping it, and confirming it at M4.
- **Message delay (M4):** physics and firmware exchange messages between threads, so a busy
  page delays them. This is fine while only density is sent. M4 also sends thrust back, so the
  M4 plan must look at how the delay affects the control loop.
- The re-entry display has not been seen in a browser (about 28 min to reach). Only the model's
  stop is tested.
- The charts have no table view. The panels show the current values, and hovering shows
  past ones, but only with a pointer.
- The page was only looked at in headless Chrome, not in Firefox or on a real phone.
- `.vscode/` is untracked and was left alone.
- Carried over: the `bootromB1` replacement (blocks M6), the project license, the newlib notices
  and now uPlot's MIT notice (M6), I2C bus timeouts and recovery (M5), and a test on a real Pico
  (M13).

### Next step
M4, closed loop: PPU-01 over SPI (first check what rp2040js supports), the control law, zero
thrust in SAFE, and the plume. It needs `docs/devices/ppu01.md` from Marc-Antoine, or a draft for
him to approve. Thrust goes into the model through `OrbitModel.thrustN`.

## 2026-11-28: M2 Density sensor (DENS-01)

Branch `m2-dens01`, not pushed.

### Done
- **Docs:** `docs/devices/dens01.md` (draft), requirements v0.3, ICD v0.4, and the M2 part of
  `docs/verification.md`. `tools/README.md` still described the M0 browser check; it is now up to date.
- **Firmware:** `hal/hal_i2c` (polled SDK transfers, always with a timeout), the new `drivers/`
  layer with `dens01`, and `app/dens_mon`. HK SID 1 goes from 20 to 28 bytes. New event
  `DENS_INIT_FAILED`. Size: 17.8 KB text and 3.4 KB bss. No allocator is linked (checked with
  `nm`), and the boot ROM is still not used (the ROM test now runs with the sensor attached).
- **Web:** I2C bus adapter, DENS-01 model with seeded noise and three faults, and a board shared
  by the worker and the tests. The HK panel shows the density, and a slider sets it.
- **Emulator gap found and reproduced:** rp2040js never sets TX_EMPTY after an address NACK on a
  write. With a throwaway SDK firmware:

  | Case | Without the fix | With the fix |
  |---|---|---|
  | Write to a missing device, with timeout | −2 (timeout) | −1 (address NACK) |
  | Next write, to a present device | −1 (stale abort) | 1 byte written |
  | Write to a missing device, no timeout | had not returned after 200 ms | −1 |

  Our bus adapter sets the bit. rp2040js is not patched, and `fw/` has no special case. With the
  fix removed, three tests fail, so the tests do protect it.
- `make check` (firmware and host tests rebuilt from scratch): exit 0. 14/14 host test executables,
  108/108 Vitest tests, all 53 vectors checked by both suites, web build OK, zero compiler warnings
  (only the known TinyUSB CMake message).
- `make browser-check`: PASS in headless Chrome 156 and Firefox 158. After the slider moved, HK
  showed 1.001e-9 kg/m³ (set to 1e-9), at 1.00× real time.

### Decisions
Accepted by Marc-Antoine with the M2 plan:
- After a failed boot check, NOMINAL is rejected with `NOT_ALLOWED` and the sensor is not read,
  until the next reset. There is no retry.
- A value is valid if the transfer works, `FAULT` = 0, `DRDY` = 1 and it is in range. Otherwise HK
  keeps the last valid value, and the status says why. Counting failures, detecting a stuck value
  and switching to SAFE stay in M5.
- `DENSITY_MIN` = 20 000 pg/m³, TBC. No CRC on the sensor data. The slider is temporary, but the
  `env` message behind it stays for M3.

Made during implementation:
- **Two existing tests changed, neither weakened.** `test_hk.c` expects 28 bytes instead of 20 (in
  the plan). The exact comparison in `codec.test.ts` also expects the three new fields to be
  `null` for its 22-byte report (not listed in the plan). All their earlier checks are unchanged.
- In the host build, `fw_core` and `fw_support` (the fakes) now depend on each other. The code
  under test calls the fake HAL, and the linker reads static libraries in order, so it could miss
  a fake that no test uses directly.
- The virtual sensor works out its samples when it is read, so it needs no emulator alarms. It
  uses the density at the time of the read, not at the exact sample time (at most 50 ms earlier).

### Concepts introduced (for interview prep)
- **START, STOP and repeated START:** SDA normally changes only while SCL is low. SDA falling
  while SCL is high is a START, and SDA rising while SCL is high is a STOP. A repeated START is a
  START without a STOP before it: the controller keeps the bus between writing the register
  pointer and reading the data.
- **Address byte:** the 7-bit address shifted left by one, plus the R/W bit. 0x2A is therefore
  `0x54` for a write and `0x55` for a read on a logic analyzer.
- **ACK and NACK:** on the ninth clock, the receiver pulls SDA low to acknowledge (ACK). If SDA
  stays high, it is a NACK: no device at that address, or a refused byte. In a read, the
  controller is the receiver. It NACKs the last byte to say it wants no more, which is not an error.
- **Open-drain and pull-ups:** devices only pull the lines low, and resistors pull them high, so
  two devices can never drive a line in opposite directions. Weak pull-ups make the rising edges
  slow, which limits the speed. That is why a 400 kHz bus needs external resistors.
- **Register pointer and auto-increment:** the first byte written selects a register, and each
  data byte moves to the next one. One burst can then read several registers.
- **Torn reads and latching:** if a sample arrives between two bytes, the value can mix both
  samples (0x00FFFF then 0x010000 could be read as 0x01FFFF). DENS-01 latches the whole sample
  when it is addressed for a read, so a single burst is always coherent.
- **Polling with a timeout, or interrupts:** the sensor read polls for about 160 µs every 100 ms
  (0.16 % of the time), so interrupts would add complexity for little gain. The UART needs
  interrupts because bytes arrive at any time. Without a timeout, a stuck bus would stop the whole
  main loop.
- **Check the identity first:** the driver reads WHO_AM_I before it writes anything, so it never
  configures the wrong chip.

### Open issues
- **Owner approval needed:** `docs/devices/dens01.md` (draft v0.1), and still ICD §13 from M1.
  Please also check the wording of requirements v0.3 and ICD v0.4 (§14).
- **To confirm on a real Pico (M13):** that TX_EMPTY is set after an address NACK. This is inferred
  from the SDK's register docs and API docs, not measured. Also the real I2C timing and pull-ups.
- **Bus timeouts (M5):** only tested with the fake HAL, because the virtual devices always answer
  or send NACK. rp2040js does not really reset the I2C block, so calling `i2c_init()` again cannot
  recover a stuck controller there. Recovery needs its own design.
- rp2040js has no I2C bus timing, so the 160 µs per read is calculated, not measured.
- The browser check reads values from the page, but nobody has looked at the new layout yet.
- `.vscode/` is untracked and was left alone.
- Carried over: the `bootromB1` replacement (blocks M6), the project license, newlib notices, and
  a test on a real Pico.

### Next step
M3: the toy physics model and `docs/physics.md`, the orbit animation and the charts. The physics
sends its density through the existing `env` message, replacing the slider.

## 2026-11-28: M1 Ground link

Branch `m1-ground-link`, not pushed.

### Done
- **Docs:**
  - `docs/icd-tmtc.md` drafted. v0.2 has the §11 defaults and the requirements review
    accepted by Marc-Antoine. v0.3 adds §13, the clarifications from implementation,
    awaiting approval.
  - `docs/requirements.md` v0.2: the eight agreed rewordings, plus the new REQ-QUA-004.
  - `docs/verification.md`: maps every M1 REQ to its tests.
  - ADR 0002 (COBS framing).
- **Firmware:**
  - Layered as `services/` (CRC-16, COBS, deframer, packet codec, ring buffer),
    `app/` (obsw, tc_dispatch, mode, tm, hk, events, params) and `hal/` (interrupt-driven
    UART0, 100 ms timer tick, IRQ masking + WFI).
  - Size: 15.9 KB text and 3.4 KB bss, with no allocator linked (checked with `nm`).
- **Host tests (Unity v2.7.0, pinned in the image):** 12 executables, built with the
  strict flags plus AddressSanitizer and UBSan, without the Pico SDK.
- **Golden vectors:**
  - 52 vectors in `shared/vectors/`, produced by an independent Python generator that is
    anchored to the CRC check value and Wikipedia's 11 COBS examples.
  - Both the C and the TS suites check all of them, and `make vectors-check` proves it
    (REQ-QUA-004).
  - A deliberate mutation of the COBS encoder (adding the non-canonical trailing `01`)
    was caught only by the vectors, which is the point of having them.
- **Web:**
  - TS codec in `web/src/link/` that mirrors the C code step by step.
  - `Machine.uartRx()` feeds bytes at 115200 baud, because rp2040js silently drops bytes
    on RX FIFO overflow.
  - Decoded link console, housekeeping panel, and TC buttons (Ping, SAFE, NOMINAL, Get
    params, corrupted frame).
- **System tests (Vitest, real firmware in rp2040js):** REQ-LINK-001…006 and REQ-MOD-001/002/004.
  Worst-case ping delay is 54 µs, against a 100 ms limit.
- **`make browser-check`:** PASS in headless Chrome 156 and Firefox 158. A Ping is answered
  in the browser, and HK shows SAFE at 1.00× real time.
- `make check`: exit 0. 12/12 host test executables, 78/78 Vitest tests, all 52 vectors checked by both
  suites, web build OK, zero compiler warnings. The only warning is the known TinyUSB CMake configure
  message (see M0).

### Decisions
- Unknown APIDs are discarded silently, not rejected. This follows REQ-LINK-002, and
  suits a shared link with several nodes later.
- Separate counters `tc_rejected` (TM(1,2) sent) and `tc_discarded` (frames dropped), as
  agreed in the review.
- `HK_PERIOD_MS` must be a multiple of the 100 ms tick (ICD §13 item 3). Otherwise
  REQ-LINK-004's ±10 % cannot hold.
- Unity is pinned by tag and commit hash, not by tarball checksum, because GitHub
  archives are not byte-stable.
- `first-light.test.ts`: the M0 banner test was replaced, as agreed in the M1 plan (the
  behaviour it checked was retired). The ROM usage, tracer and benchmark tests are unchanged.
- One system test (REQ-MOD-002) was corrected, not weakened. It assumed nothing could
  arrive between a TC and its reply, but periodic HK legitimately can, so the order is now
  checked among the non-HK TMs.

### Concepts introduced (for interview prep)
- **COBS:** each run of non-zero bytes becomes a code byte (1 + run length) followed by
  the run, and the `0x00` that ended the run is implied. With no `0x00` left inside, `0x00`
  can mark frame ends, and a receiver resynchronises at the next one.
- **CRC residue:** running the CRC over a packet *including* its own CRC gives 0 if the
  packet is intact. The receiver needs no separate compare.
- **Big-endian serialisation with shifts** (`p[0] = v >> 8`), never by casting a struct
  onto the buffer. That avoids padding, alignment and host endianness issues, and the C
  and TS code read the same way.
- **ISR ↔ main loop handoff:** an SPSC ring buffer where each side writes only its own
  index. `volatile` makes the compiler re-read the other side's index. The storage is
  `volatile` too, because C only orders volatile accesses among themselves.
- **UART interrupts:**
  - The PL011 raises RX at a FIFO level, and RX-timeout once the line has been idle for 32
    bit times. Both are needed to get the last bytes of a frame.
  - TX is enabled only while bytes are queued.
- **Sleeping without losing a wake-up:** mask interrupts, check for work, `WFI`, unmask.
  A pending interrupt still ends WFI even when masked, and its handler runs at unmask.
  Without the mask, an interrupt between the check and the WFI could leave the core asleep
  with work waiting.
- **Fixed-rate timer:** `add_repeating_timer_ms` with a *negative* delay measures from
  start to start, so the tick does not drift by the callback's duration.
- **Sequence counters:** the TM count is per APID, 14 bits, and wraps. It is incremented
  only when a TM is actually queued, so gaps seen on the ground are real losses.
- **Sanitizers in host tests:** ASan and UBSan turn silent out-of-bounds accesses and
  undefined behaviour into test failures. That is cheap on the host and impossible on the MCU.
- **Changing a few bits of a register (worked example: UARTIFLS).**
  - *The Pico SDK* is Raspberry Pi's C library for the RP2040 (v2.3.1, `/opt/pico-sdk`).
    Its functions, such as `uart_set_irqs_enabled()`, are compiled into our firmware and
    run on the (emulated) CPU.
  - *Register:* a 32-bit value at a fixed address that controls hardware. UARTIFLS is at
    `0x40034000` (UART0 base) + `0x34` (offset) = `0x40034034`. Bits 5:3 are **RXIFLSEL**
    (RX interrupt FIFO level select: `000` = interrupt at 4 bytes) and bits 2:0 are
    TXIFLSEL. The reset value is `0x12` = `010 010` (half full for both). A **mask** says
    which bits to change: `0x38` = `0011 1000` = bits 5, 4, 3.
  - *`*addr`:* `addr` is a pointer holding the register's address, and `*addr` reads the
    value at that address, i.e. reads the register. Its type is `io_rw_32 *`
    (`volatile uint32_t`), so the compiler really performs every access.
  - *`hw_write_masked(addr, values, mask)`* (`hardware/address_mapped.h`) sets only the
    masked bits: `hw_xor_bits(addr, (*addr ^ values) & mask)`. `*addr ^ values` is 1
    wherever the current bit differs from the wanted one; `& mask` keeps only the
    differences inside the mask. The result is exactly the bits to flip.
  - *XOR alias* (RP2040 datasheet §2.1.2, "Atomic Register Access"): each peripheral
    register is reachable at four addresses.

    | Address | Writing V does |
    |---|---|
    | +`0x0000` | register = V |
    | +`0x1000` (XOR) | register ^= V |
    | +`0x2000` (SET) | register \|= V |
    | +`0x3000` (CLR) | register &= ~V |

    The hardware applies the change in one bus write and never touches bits outside V.
    A plain read-modify-write would write back *all* bits, and could undo a change made
    by an interrupt handler between the read and the write.
  - *Real Pico:* read `0x12`; `(0x12 ^ 0) & 0x38` = `0x10` (only bit 4); write `0x10` to
    the XOR alias; `0x12 ^ 0x10` = `0x02`. RXIFLSEL is `000`, TXIFLSEL is unchanged.
  - *rp2040js* has no UARTIFLS register and no XOR hardware, so this produces three
    warnings (`docs/emulator-support.md`):
    1. The SDK's `*addr` read returns `0xFFFFFFFF` (unimplemented).
    2. The SDK writes `(0xFFFFFFFF ^ 0) & 0x38` = `0x38` to the XOR alias. To emulate it,
       `BasePeripheral.writeUint32Atomic` reads the register again (`0xFFFFFFFF`).
    3. It writes `0xFFFFFFFF ^ 0x38` = `0xFFFFFFC7`, which is stored nowhere. JavaScript's
       `^` is signed, so the value is −57, printed as `0x-39`.

    The lost setting is harmless: rp2040js raises the RX interrupt on every byte anyway.

### Open issues
- **Owner approval needed:** ICD v0.3 §13 (six clarifications made during implementation).
- New rp2040js gaps, recorded in `docs/emulator-support.md`:
  - UARTIFLS (0x34) is not implemented. It causes three warnings, which are whitelisted
    exactly in the browser check.
  - The TX interrupt is always asserted while unmasked.
  - WFI with PRIMASK set enters the handler at once. That is harmless for our idiom.
- UART TX serialisation is not modelled by rp2040js, so measured TM latencies exclude
  about 87 µs per byte. Noted in the system tests.
- Reset cause is always 0 (unknown) until M9.
- Carried over from M0: the `bootromB1` replacement (blocks M6), the project license,
  newlib notices, and a test on a real Pico.

### Next step
M2: the DENS-01 virtual I2C device, its C driver and `docs/devices/dens01.md` (Marc-Antoine
owns the device doc; Claude can draft it). Add the density to HK SID 1 (append-only, ICD §7.1).

## 2026-11-28: M0 Toolchain & first light

### Done
- Investigated rp2040js 1.4.3 at source level (peripherals, device callback APIs, boot and loading,
  run loop) and the licenses of rp2040js, the Pico SDK and the boot ROM. Findings are in
  `docs/emulator-support.md` and `docs/third-party.md`. The reasoning behind the emulator choice is
  in `docs/decisions/0001-rp2040js.md`.
- Brief moved from `README.md` to `CLAUDE.md`, plus a short public README.
- `docker/Dockerfile`: one pinned image with Node 24.22.3, Arm GNU Toolchain 15.2.rel1, Pico SDK 2.3.1
  (no submodules), picotool 2.3.1, and Debian from snapshot 20261127.
- `Makefile`: `image`, `fw`, `fw-test` (placeholder), `web-dev`, `web-build`, `web-test`, `check`.
  Everything runs in the image as the host user.
- `fw/src/main.c`: prints a UART0 banner once per second, using `hardware_uart` directly (no printf)
  and absolute-time scheduling. Firmware is 7.5 KB.
- `web/`: Vite + TypeScript app. rp2040js runs in a module worker with our own wall-clock pacing,
  UART0 shows in a console panel, and there are Run/Pause/Reset/Benchmark controls.
- Tests (Vitest, Node): first light (boot line, banners exactly 1 s apart in emulated time), ROM usage
  (none after reset), a ROM-tracer positive control, and a report-only speed benchmark.
- Browser check (headless, driven over CDP and WebDriver BiDi): banners at 1.00× real time in
  Chrome 156 and Firefox 158. Emulated speed: Chrome 99.6 MHz, Node 65–67 MHz, Firefox 52.7 MHz
  (real chip: 125 MHz).
- `make check`: exit 0, 4/4 tests passing, zero compiler warnings.
- Repeatable manual checks in `tools/`: `make browser-check` runs headless Chrome and Firefox
  against the production build (both PASS), and `make coldboot-experiment` reproduces the
  cold-boot finding.

### Decisions
- **Boot ROM:** for now we vendor rp2040js's `bootromB1` (development only). The firmware uses the
  *compiler* float, double, mem ops and bit ops (`pico_set_*_implementation(... compiler)`), so it
  does not use the ROM at all after reset. That was verified statically and with a ROM tracer.
  (Decided by Marc-Antoine.)
- **Start at boot2** (`PC = 0x10000000`), like the rp2040js demos. A cold boot from the ROM reset
  vector does not work in rp2040js 1.4.3: the ROM parks in WFE at 0x32, probably because
  VREG_AND_CHIP_RESET is unimplemented and reads 0xFFFFFFFF.
- The firmware artifact for the web app is the raw `.bin`, loaded at flash offset 0. The main
  thread fetches it and transfers it to the worker, so the static site works under any base path.
- UART0 is driven without stdio, because it becomes the binary TM/TC link at M1.
- Strict warning flags apply to our sources only (SDK sources compile inside our target).
- Vite's direct-`eval` warning about `rp2040js/dist/esm/utils/time.js` (an unreachable old-Node
  fallback) is filtered by exact code and file, not by patching the dependency.

### Concepts introduced (for interview prep)
- **Absolute-time scheduling vs `sleep_ms` in a loop:** `sleep_until(next); next += period`
  keeps the long-term rate exact, because the time spent doing work does not add up as drift.
- **boot2:** the first 256 bytes of flash. On a real chip the ROM copies boot2 to SRAM, checks its
  CRC, and runs it to configure the QSPI flash for fast execute-in-place (XIP). Then boot2 jumps to
  the application's vector table at 0x10000100.
- **WFE/WFI and emulated time:** while the core sleeps, the emulator executes nothing and skips
  straight to the next timer alarm. That is why an idle firmware costs almost no host CPU, and also
  why pacing against the wall clock is needed.
- **Vector table:** word 0 is the initial stack pointer and word 1 the reset handler address.
  The Cortex-M core loads both on reset.

### Open issues
- **BLOCKING before any public deploy (M6): replace `bootromB1` with the project's own MIT-licensed
  minimal bootrom stub.** Specification: "ROM usage" in `docs/emulator-support.md`. Today that means
  the initial SP (`0x20041F00`) and the reset vector, plus the recommended header and empty tables.
  This is also in the M6 definition of done (`CLAUDE.md` §9).
- Choose the project license (`README.md` says "to be decided").
- Firmware distribution must carry the newlib notices (M6). See `docs/third-party.md`.
- The SDK prints a CMake configure warning: "TinyUSB submodule has not been initialized". This is
  expected, since we deliberately build without USB, and the SDK has no switch to silence it. It is a
  configure message, not a compiler warning.
- Flash writes are not emulated by rp2040js, and `hardware_flash` would add ROM dependencies. Both
  need to be revisited if the M9 parameter store lives in flash.
- The speed figures come from headless browsers on one machine. They should be re-measured in a
  normal browser window.
- Not yet tested on a real Pico. The same `build/fw/vleo_fw.uf2` should print the banner on GP0 at
  115200 8N1.

### Next step
M1, ground link: COBS + CRC-16/CCITT-FALSE + TM/TC codec in C and TS, with shared golden vectors;
host Unity tests (`fw-test`); ping TC; 1 Hz housekeeping decoded in the UI. Needs
`docs/icd-tmtc.md` from Marc-Antoine, or a draft for him to approve.
