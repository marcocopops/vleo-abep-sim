// Browser-independent part of the browser check: what to look at on the page and how to judge it.
// A driver (cdp.mjs for Chrome, bidi.mjs for Firefox) provides `evaluate(js) -> value` and the
// console log lines it collected.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const RUN_MS = 8000; // wall time to let the firmware run before reading the page
const BENCH_WAIT_MS = 4000; // the benchmark runs ~2 s

/** Read the page after RUN_MS, then run the benchmark. */
export async function collect(evaluate) {
  await sleep(RUN_MS);
  const ua = await evaluate('navigator.userAgent');
  const uart = await evaluate("document.getElementById('uart0').textContent");
  const stats = await evaluate("document.getElementById('stats').textContent");
  await evaluate("document.getElementById('bench').click()");
  await sleep(BENCH_WAIT_MS);
  const bench = await evaluate(
    "document.getElementById('uart0').textContent.split('\\n').find(l => l.includes('benchmark:')) ?? ''",
  );
  return { ua, uart, stats, bench };
}

/** Known, documented console messages that are not failures (docs/emulator-support.md). */
const EXPECTED_LOGS = [/Unimplemented peripheral write to 0x48: 0x3/, /\[vite\]/];

/** Judge the collected result. Returns a list of failure messages (empty = pass). */
export function verdict({ uart, stats, bench }, logs) {
  const failures = [];
  const lines = uart.split('\n');

  if (!lines.some((l) => /^vleo-abep-sim fw \S+ boot$/.test(l))) failures.push('no boot line on UART0');

  const uptimes = lines
    .map((l) => /^vleo-abep-sim fw \S+ \| uptime (\d+) s$/.exec(l))
    .filter(Boolean)
    .map((m) => Number(m[1]));
  // ~8 s of wall time at real-time speed: expect at least 6 banners, numbered 1, 2, 3, ...
  if (uptimes.length < 6) failures.push(`only ${uptimes.length} uptime banners after ${RUN_MS / 1000} s`);
  if (uptimes.some((n, i) => n !== i + 1)) failures.push(`uptime sequence not 1..n: ${uptimes.join(',')}`);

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
  console.log(`--- UART0 ---\n${result.uart.trim()}`);
  console.log(`--- console (${logs.length}) ---\n${logs.join('\n')}`);
  console.log(failures.length ? `FAIL\n  ${failures.join('\n  ')}` : 'PASS');
}
