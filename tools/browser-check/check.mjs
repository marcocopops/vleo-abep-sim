// Browser-independent part of the browser check: what to look at on the page and how to judge it.
// A driver (cdp.mjs for Chrome, bidi.mjs for Firefox) provides `evaluate(js) -> value` and the
// console log lines it collected.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const RUN_MS = 8000; // wall time to let the firmware run before reading the page
const PING_WAIT_MS = 1500; // ping reply + at least one more housekeeping report
const BENCH_WAIT_MS = 4000; // the benchmark runs ~2 s

// One line per console entry (without the hidden raw-frame bytes).
const CONSOLE_JS =
  "Array.from(document.getElementById('link-console').children, (c) => c.firstChild.textContent).join('\\n')";
// As a JSON string: WebDriver BiDi does not return objects as plain values.
const HK_JS =
  "JSON.stringify(Object.fromEntries(Array.from(document.querySelectorAll('#hk dt'), (dt) => [dt.textContent, dt.nextElementSibling.textContent])))";

// Move the density slider to 10^6 pg/m³ = 1e-9 kg/m³, as a user would.
const SET_DENSITY_JS =
  "{ const d = document.getElementById('density'); d.value = '6'; d.dispatchEvent(new Event('input', { bubbles: true })); }";
const DENSITY_WAIT_MS = 2500; // at least two housekeeping reports

/** Let the firmware run, read housekeeping, send a ping, read again, move the slider, then run the benchmark. */
export async function collect(evaluate) {
  await sleep(RUN_MS);
  const ua = await evaluate('navigator.userAgent');
  const hkBefore = JSON.parse(await evaluate(HK_JS));
  await evaluate("document.getElementById('tc-ping').click()");
  await sleep(PING_WAIT_MS);
  const link = await evaluate(CONSOLE_JS);
  const hkAfter = JSON.parse(await evaluate(HK_JS));
  await evaluate(SET_DENSITY_JS);
  await sleep(DENSITY_WAIT_MS);
  const hkDensity = JSON.parse(await evaluate(HK_JS));
  const stats = await evaluate("document.getElementById('stats').textContent");
  await evaluate("document.getElementById('bench').click()");
  await sleep(BENCH_WAIT_MS);
  const bench = (await evaluate(CONSOLE_JS)).split('\n').find((l) => l.includes('benchmark:')) ?? '';
  return { ua, link, hkBefore, hkAfter, hkDensity, stats, bench };
}

/** Known, documented console messages that are not failures (docs/emulator-support.md). */
const EXPECTED_LOGS = [
  /\[rp2040js UART0\] Unimplemented peripheral write to 0x48: 0x3$/, // UARTDMACR
  /\[rp2040js UART0\] Unimplemented peripheral read from 0x34$/, // UARTIFLS
  /\[rp2040js UART0\] Unimplemented peripheral write to 0x34: 0x-39$/, // UARTIFLS
  /\[rp2040js I2C0\] Unimplemented peripheral write to 0x88: 0x3$/, // IC_DMA_CR
  /\[rp2040js I2C0\] Unimplemented write to IC_SDA_HOLD$/,
  /\[vite\]/,
];

/** Judge the collected result. Returns a list of failure messages (empty = pass). */
export function verdict({ link, hkBefore, hkAfter, hkDensity, stats, bench }, logs) {
  const failures = [];
  const lines = link.split('\n');
  const has = (re) => lines.some((l) => re.test(l));

  if (!has(/^TM\(5,1\) seq 0 .*BOOT/)) failures.push('no BOOT event as the first TM');
  if (!has(/MODE_CHANGED BOOT → SAFE \(boot\)/)) failures.push('no MODE_CHANGED BOOT → SAFE');
  if (has(/bad frame/)) failures.push('bad frame from firmware');
  if (hkBefore.Mode !== 'SAFE') failures.push(`HK mode ${hkBefore.Mode}, expected SAFE`);
  // ~8 s of wall time at real-time speed: uptime about 8 s.
  const up = Number(hkBefore['Uptime (s)']);
  if (!(up >= 6 && up <= 10)) failures.push(`HK uptime ${hkBefore['Uptime (s)']} s after ${RUN_MS / 1000} s`);
  if (!has(/^TC\(17,1\) seq 0 /)) failures.push('ping TC not shown');
  if (!has(/^TM\(1,1\) .*accepted TC seq 0$/)) failures.push('no TM(1,1) for the ping');
  if (!has(/^TM\(17,2\) .* alive$/)) failures.push('no TM(17,2) ping reply');
  if (Number(hkAfter['TC accepted']) !== Number(hkBefore['TC accepted']) + 1) {
    failures.push(`TC accepted ${hkBefore['TC accepted']} -> ${hkAfter['TC accepted']}, expected +1`);
  }

  // DENS-01: the default density at first, then the slider's. The sensor noise is ±0.1 %;
  // 0.2 % also covers the rounding on the page.
  for (const [when, hk, expected] of [
    ['at start', hkBefore, 2e-10],
    ['after moving the slider', hkDensity, 1e-9],
  ]) {
    const density = Number(hk['Density (kg/m³)']);
    if (!(Math.abs(density - expected) <= 0.002 * expected)) {
      failures.push(`density ${hk['Density (kg/m³)']} ${when}, expected ${expected} ± 0.2 %`);
    }
    if (hk['Density sensor'] !== 'OK') failures.push(`density sensor ${hk['Density sensor']} ${when}, expected OK`);
  }

  const ratio = /([\d.]+)× real time/.exec(stats);
  if (!ratio) failures.push(`cannot read real-time ratio from stats: "${stats}"`);
  else if (Math.abs(Number(ratio[1]) - 1) > 0.1) failures.push(`real-time ratio ${ratio[1]}, expected 1.00 ± 0.10`);

  const mhz = /benchmark: ([\d.]+) MHz/.exec(bench);
  if (!mhz || !(Number(mhz[1]) > 0)) failures.push(`benchmark did not report a speed: "${bench}"`);

  for (const l of logs) {
    if (/^(error|EXCEPTION)/i.test(l) || (/^warn/i.test(l) && !EXPECTED_LOGS.some((re) => re.test(l)))) {
      failures.push(`unexpected console message: ${l}`);
    }
  }
  return failures;
}

export function report(result, logs, failures) {
  console.log(`UA:    ${result.ua}`);
  console.log(`stats: ${result.stats}`);
  console.log(`bench: ${result.bench}`);
  console.log(`HK:    ${JSON.stringify(result.hkAfter)}`);
  console.log(`HK after moving the slider: ${JSON.stringify(result.hkDensity)}`);
  console.log(`--- link console ---\n${result.link.trim()}`);
  console.log(`--- console (${logs.length}) ---\n${logs.join('\n')}`);
  console.log(failures.length ? `FAIL\n  ${failures.join('\n  ')}` : 'PASS');
}
