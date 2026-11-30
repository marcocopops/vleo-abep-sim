# tools/

Manual checks and experiments. They are **not** part of `make check`, because they need browsers
on the host.

| Command | What it does |
|---|---|
| `make browser-check` (`BROWSERS=chrome\|firefox\|all`) | Builds `fw` and `web/dist`, serves the build with `vite preview` (port 5174), and opens it in **headless** Chrome and/or Firefox with throwaway profiles. After 8 s it checks the boot events, housekeeping (SAFE, uptime, density and sensor status) and a ping. The density in housekeeping must match the page's true density within 5 %, at the start and 8 s or more later, and both must have changed. The altitude must fall, stop while paused, not rise after a firmware reset, and return to about 200 km after Restart orbit, which must not reset the firmware. The closed loop is then checked: over 4 s, the altitude must change at least 10 times less in NOMINAL than in SAFE. In NOMINAL, thrust must be within 5 % of drag and the plume visible. In SAFE, there must be no thrust and no plume. A firmware reset while paused must bring the thrust to 0. Then it uses the fault controls. With a 60 % clog, thrust must be 50 to 70 % of drag, and the firmware must report it and stay in NOMINAL. A sensor NACK and a PPU-01 overcurrent must each raise their event before the switch to SAFE, stop the thrust and block NOMINAL until they end. A NACK that stays active across a firmware reset must fail the boot check, and **Clear all** followed by a reset must repair it. A storm must raise the density, which must drop again afterwards. The orbit view and the three charts must show their expected colours. It also checks the real-time ratio (1.00 ± 0.10) and the benchmark, and flags unexpected console warnings or errors. Prints the page content, then `PASS`/`FAIL`, and exits non-zero on failure. |
| `make coldboot-experiment` | Tries to boot the firmware from the boot ROM reset vector instead of boot2. Expected with rp2040js 1.4.3: `COLD BOOT DOES NOT WORK` (see `docs/emulator-support.md`, "Boot"). Re-run after upgrading rp2040js or replacing the boot ROM. |

## How the browser check works

- `browser-check/run.sh` launches the browsers on the host. The Node drivers run in the dev image
  on the host network, so no browser-automation package is installed anywhere.
- `browser-check/cdp.mjs` drives Chrome through the raw Chrome DevTools Protocol.
- `browser-check/bidi.mjs` drives Firefox through WebDriver BiDi (Firefox no longer supports CDP).
- `browser-check/check.mjs` holds the shared logic: what to read from the page and how to judge it.
  `EXPECTED_LOGS` lists the documented, harmless console messages.
- The Ubuntu Firefox snap cannot read profiles outside `~/snap/firefox/`, so on such hosts the
  temporary profile is created in `~/snap/firefox/common/` and deleted afterwards.
- Headless speed figures may differ from a normal browser window.
