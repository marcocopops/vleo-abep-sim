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
// Both panels at the same moment, as a JSON string: WebDriver BiDi does not return objects
// as plain values.
const PANELS_JS = `JSON.stringify(Object.fromEntries(['hk', 'physics'].map((id) =>
  [id, Object.fromEntries(Array.from(document.querySelectorAll('#' + id + ' dt'),
    (dt) => [dt.textContent, dt.nextElementSibling.textContent]))])))`;

// Number of canvas pixels close to a colour: what must be visible in the drawings.
const DRAWN = [
  { what: 'Earth', canvas: '#orbit', rgb: [0x2b, 0x6c, 0xb0] },
  { what: 'satellite', canvas: '#orbit', rgb: [0xe6, 0xed, 0xf3] },
  { what: 'current orbit', canvas: '#orbit', rgb: [0x33, 0x8c, 0xed] },
  { what: 'altitude line', canvas: '#chart-altitude canvas', rgb: [0x33, 0x8c, 0xed] },
  { what: 'model density line', canvas: '#chart-density canvas', rgb: [0x33, 0x8c, 0xed] },
  { what: 'firmware density points', canvas: '#chart-density canvas', rgb: [0xe7, 0x66, 0x24] },
  { what: 'drag line', canvas: '#chart-forces canvas', rgb: [0x00, 0xa8, 0x88] },
  { what: 'thrust line', canvas: '#chart-forces canvas', rgb: [0x98, 0x87, 0xef] },
];
const MIN_PIXELS = 20;
const pixelsJs = ({ canvas, rgb }) => `(() => {
  const c = document.querySelector('${canvas}');
  if (!c) return 0;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] > 200 && ${rgb.map((v, k) => `Math.abs(d[i + ${k}] - ${v}) <= 16`).join(' && ')}) n++;
  }
  return n;
})()`;

const LATER_WAIT_MS = 8000; // enough of an orbit (about 59 s) for the density to change clearly
const PAUSE_SETTLE_MS = 500; // messages sent before the pause have arrived
const PAUSE_WAIT_MS = 1000;
const RESET_WAIT_MS = 2000;
const RESTART_WAIT_MS = 2500; // at least two housekeeping reports
const SETTLE_MS = 2500; // a mode change, the output ramp (600 ms at most) and a new housekeeping report
const HOLD_MS = 4000; // the same time in SAFE and in NOMINAL, to compare the altitude changes
const FAULT_WAIT_MS = 2500; // detection, the output ramp and a new housekeeping report
const CLEAR_WAIT_MS = 3000; // 10 good cycles and a new housekeeping report
const STORM_WAIT_MS = 7000; // about one storm time constant (6.7 s)
// Use a control like a person: set its value, then send the same events.
const setControlJs = (id, value) => `(() => {
  const el = document.getElementById('${id}');
  if (el.type === 'checkbox') el.checked = ${value === true};
  else el.value = '${value}';
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
})()`;
const PLUME = { what: 'plume', canvas: '#orbit', rgb: [0xff, 0x9b, 0xf5] };

// The About panel, and the license files as the browser gets them through the panel's links.
// Synchronous requests, because the drivers cannot wait for a promise.
const ABOUT_JS = `JSON.stringify((() => {
  const about = document.getElementById('about');
  const get = (a) => {
    const r = new XMLHttpRequest();
    r.open('GET', a.href, false);
    r.send();
    return { path: new URL(a.href).pathname, status: r.status, text: r.responseText };
  };
  return {
    visible: about.getClientRects().length > 0,
    headings: Array.from(about.querySelectorAll('h3'), (h) => h.textContent),
    link: document.querySelector('header a[href="#about"]') !== null,
    base: new URL('.', document.baseURI).pathname,
    files: Array.from(about.querySelectorAll('a'), get),
  };
})())`;

/** Run the page through the whole check and return what it showed at each step. */
export async function collect(evaluate) {
  const panels = async () => JSON.parse(await evaluate(PANELS_JS));
  const click = (id) => evaluate(`document.getElementById('${id}').click()`);

  await sleep(RUN_MS);
  const ua = await evaluate('navigator.userAgent');
  const about = JSON.parse(await evaluate(ABOUT_JS));
  const before = await panels();
  await click('tc-ping');
  await sleep(PING_WAIT_MS);
  const link = await evaluate(CONSOLE_JS);
  const hkAfter = (await panels()).hk;
  await sleep(LATER_WAIT_MS);
  const later = await panels();
  const stats = await evaluate("document.getElementById('stats').textContent");
  const pixels = [];
  for (const item of DRAWN) pixels.push(await evaluate(pixelsJs(item)));

  await click('run'); // pause
  await sleep(PAUSE_SETTLE_MS);
  const paused = await panels();
  await sleep(PAUSE_WAIT_MS);
  const stillPaused = await panels();
  await click('run');

  await click('reset');
  await sleep(RESET_WAIT_MS);
  const afterReset = await panels();
  await click('restart-orbit');
  await sleep(RESTART_WAIT_MS);
  const afterRestart = await panels();

  // Closed loop: the same wall time in SAFE, then in NOMINAL, then back to SAFE.
  const safeStart = await panels();
  const plumeSafe = await evaluate(pixelsJs(PLUME));
  await sleep(HOLD_MS);
  const safeEnd = await panels();
  await click('tc-nominal');
  await sleep(SETTLE_MS);
  const nominalStart = await panels();
  const plumeNominal = await evaluate(pixelsJs(PLUME));
  await sleep(HOLD_MS);
  const nominalEnd = await panels();
  await click('tc-safe');
  await sleep(SETTLE_MS);
  const backToSafe = await panels();
  const plumeBack = await evaluate(pixelsJs(PLUME));

  // A firmware reset while paused also power-cycles PPU-01: the thrust shown must be 0.
  await click('tc-nominal');
  await sleep(SETTLE_MS);
  await click('run'); // pause
  await sleep(PAUSE_SETTLE_MS);
  const pausedThrusting = await panels();
  await click('reset');
  await sleep(PAUSE_SETTLE_MS);
  const pausedReset = await panels();
  await click('run');
  const loop = {
    safeStart, safeEnd, nominalStart, nominalEnd, backToSafe, pausedThrusting, pausedReset,
    plumeSafe, plumeNominal, plumeBack,
  };

  const faults = await collectFaults(evaluate, panels, click);

  await click('bench');
  await sleep(BENCH_WAIT_MS);
  const bench = (await evaluate(CONSOLE_JS)).split('\n').find((l) => l.includes('benchmark:')) ?? '';
  return {
    ua, about, link, before, hkAfter, later, paused, stillPaused, afterReset, afterRestart, loop, faults, pixels, stats, bench,
  };
}

/** M5: environment and faults. Each step has the panels, the plume and its own console lines. */
async function collectFaults(evaluate, panels, click) {
  const set = (id, value) => evaluate(setControlJs(id, value));
  const steps = {};
  let seen = 0;
  const record = async (name) => {
    const lines = (await evaluate(CONSOLE_JS)).split('\n');
    steps[name] = { ...(await panels()), plume: await evaluate(pixelsJs(PLUME)), lines: lines.slice(seen) };
    seen = lines.length;
  };
  const nominal = async () => {
    await click('tc-nominal');
    await sleep(SETTLE_MS);
  };

  await click('restart-orbit');
  await nominal();
  await record('start');

  await set('clog', 60);
  await sleep(FAULT_WAIT_MS);
  await record('clogged');
  await set('clog', 0);
  await sleep(CLEAR_WAIT_MS);
  await record('unclogged');

  for (const [name, id, fault] of [
    ['sensor', 'fault-dens01', 'nack'],
    ['ppu', 'fault-ppu01', 'overcurrent'],
  ]) {
    await set(id, fault);
    await sleep(FAULT_WAIT_MS);
    await click('tc-nominal'); // must be rejected
    await sleep(PING_WAIT_MS);
    await record(`${name}Fault`);
    await set(id, 'none');
    await sleep(CLEAR_WAIT_MS);
    await record(`${name}Cleared`);
    await nominal();
    await record(`${name}Nominal`);
  }

  await set('fault-dens01', 'nack');
  await click('reset'); // clears the console
  seen = 0;
  await sleep(RESET_WAIT_MS);
  await click('tc-nominal'); // must be rejected
  await sleep(PING_WAIT_MS);
  await record('bootFault');
  await click('clear-faults');
  await click('reset');
  seen = 0;
  await sleep(RESET_WAIT_MS);
  await nominal();
  await record('repaired');

  await set('storm', true);
  await sleep(STORM_WAIT_MS);
  await record('storm');
  await set('storm', false);
  await sleep(STORM_WAIT_MS);
  await record('calm');
  return steps;
}

/** Judge the About panel. The vite preview server answers 200 for any path, so the text matters. */
function aboutFailures(about) {
  const failures = [];
  if (!about.visible || !about.link) failures.push('the About panel or its header link is missing');
  if (about.headings.join() !== 'Real,Simplified') failures.push(`About headings: ${about.headings}`);
  for (const [name, start] of [
    ['LICENSE.txt', 'MIT License\n\nCopyright (c) 2026 Marc-Antoine Meunier'],
    ['THIRD-PARTY-NOTICES.txt', 'Third-party notices for vleo-abep-sim'],
  ]) {
    const file = about.files.find((f) => f.path === about.base + name);
    if (file?.status !== 200 || !file.text.startsWith(start)) failures.push(`cannot load ${about.base}${name}`);
  }
  return failures;
}

/** Judge the M5 steps. The exact checks are in web/tests/fdir-system.test.ts. */
function faultFailures(steps) {
  const failures = [];
  const expect = (name, what, ok) => {
    if (!ok) failures.push(`${name}: expected ${what}`);
  };
  const has = (name, re) => steps[name].lines.some((l) => re.test(l));
  const num = (name, panel, key) => Number(steps[name][panel][key]);
  const ratio = (name) => num(name, 'physics', 'Thrust (mN)') / num(name, 'physics', 'Drag (mN)');
  const state = (name, mode, active) => {
    const { hk } = steps[name];
    expect(name, `mode ${mode}, got ${hk.Mode}`, hk.Mode === mode);
    expect(name, `active faults "${active}", got "${hk['Active faults']}"`, hk['Active faults'] === active);
  };
  const thrustOff = (name) => {
    expect(name, 'thrust 0', num(name, 'physics', 'Thrust (mN)') === 0);
    expect(name, 'a thrust command of 0', num(name, 'hk', 'Thrust command (mN)') === 0);
    expect(name, 'no plume', steps[name].plume === 0);
  };
  const compensates = (name) => {
    expect(name, `thrust within 5 % of drag, got ${ratio(name)}`, Math.abs(ratio(name) - 1) <= 0.05);
    expect(name, 'a plume', steps[name].plume >= MIN_PIXELS);
  };
  const rejected = (name) =>
    expect(name, 'NOMINAL rejected with NOT_ALLOWED', has(name, /REJECTED TC seq \d+: NOT_ALLOWED/));

  state('start', 'NOMINAL', 'none');
  compensates('start');

  state('clogged', 'NOMINAL', 'thrust shortfall');
  expect('clogged', `thrust 50 to 70 % of drag, got ${ratio('clogged')}`, ratio('clogged') > 0.5 && ratio('clogged') < 0.7);
  expect('clogged', 'THRUST_SHORTFALL', has('clogged', /\[medium\] THRUST_SHORTFALL/));
  expect('clogged', 'no MODE_CHANGED', !has('clogged', /MODE_CHANGED/));
  expect('clogged', 'a simulator notice', has('clogged', /simulator: intake 60 % clogged/));
  state('unclogged', 'NOMINAL', 'none');
  compensates('unclogged');
  expect('unclogged', 'FAULT_CLEARED', has('unclogged', /FAULT_CLEARED thrust shortfall/));

  for (const [name, bit, event] of [
    ['sensor', 'density sensor', /\[high\] SENSOR_FAULT NACK, 3 failed/],
    ['ppu', 'thruster unit', /\[high\] PPU_FAULT overcurrent/],
  ]) {
    state(`${name}Fault`, 'SAFE', bit);
    thrustOff(`${name}Fault`);
    const { lines } = steps[`${name}Fault`];
    const fault = lines.findIndex((l) => event.test(l));
    const change = lines.findIndex((l) => /MODE_CHANGED NOMINAL → SAFE \(FDIR\)/.test(l));
    expect(`${name}Fault`, 'the fault event, then MODE_CHANGED', fault >= 0 && change > fault);
    rejected(`${name}Fault`);
    state(`${name}Cleared`, 'SAFE', 'none');
    thrustOff(`${name}Cleared`);
    expect(`${name}Cleared`, 'FAULT_CLEARED', has(`${name}Cleared`, new RegExp(`FAULT_CLEARED ${bit}`)));
    state(`${name}Nominal`, 'NOMINAL', 'none');
    compensates(`${name}Nominal`);
  }
  expect('ppuFault', 'the fault code in HK', steps.ppuFault.hk['Thruster fault'] === 'overcurrent');

  state('bootFault', 'SAFE', 'none');
  expect('bootFault', 'DENS_INIT_FAILED', has('bootFault', /DENS_INIT_FAILED NACK/));
  expect('bootFault', 'a notice that the fault is still active', has('bootFault', /no answer \(NACK\) \(still active after the reset\)/));
  rejected('bootFault');
  state('repaired', 'NOMINAL', 'none');
  compensates('repaired');
  expect('repaired', 'no DENS_INIT_FAILED', !has('repaired', /INIT_FAILED/));

  const density = (name) => num(name, 'physics', 'True density (kg/m³)');
  const level = (name) => num(name, 'physics', 'Storm level (%)');
  expect('repaired', 'storm level 0', level('repaired') === 0);
  expect('storm', `storm level 55 to 75 %, got ${level('storm')}`, level('storm') >= 55 && level('storm') <= 75);
  // Over this time, the day/night variation alone changes the density by less than 25 %.
  expect('storm', 'a density at least 25 % higher', density('storm') > 1.25 * density('repaired'));
  expect('calm', `storm level below 35 %, got ${level('calm')}`, level('calm') < 35);
  expect('calm', 'a lower density than during the storm', density('calm') < density('storm'));
  state('storm', 'NOMINAL', 'none');
  state('calm', 'NOMINAL', 'none');
  return failures;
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
export function verdict(result, logs) {
  const { link, before, hkAfter, later, paused, stillPaused, afterReset, afterRestart, loop, pixels, stats, bench } = result;
  const hkBefore = before.hk;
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

  // DENS-01 measures the physics. Housekeeping is up to 1 s old, and the true density changes
  // by up to 3.4 % per second. The rest of the 5 % allows for message delays. The exact check
  // (sensor noise only) is web/tests/physics-system.test.ts.
  const measured = (p) => Number(p.hk['Density (kg/m³)']);
  const truth = (p) => Number(p.physics['True density (kg/m³)']);
  for (const [when, p] of [['at start', before], ['later', later]]) {
    if (!(Math.abs(measured(p) - truth(p)) <= 0.05 * truth(p))) {
      failures.push(`density ${measured(p)} ${when}, expected ${truth(p)} ± 5 %`);
    }
    if (p.hk['Density sensor'] !== 'OK') failures.push(`density sensor ${p.hk['Density sensor']} ${when}, expected OK`);
  }
  // Both must change by more than the sensor noise: ±0.1 % on each value, so 0.2 % in total.
  for (const [name, get] of [['measured', measured], ['true', truth]]) {
    if (!(Math.abs(get(later) - get(before)) > 0.002 * get(before))) {
      failures.push(`${name} density did not change: ${get(before)} -> ${get(later)}`);
    }
  }

  const altitude = (p) => Number(p.physics['Altitude (km)']);
  const uptime = (p) => Number(p.hk['Uptime (s)']);
  if (!(altitude(later) < altitude(before))) {
    failures.push(`altitude ${altitude(before)} -> ${altitude(later)} km without thrust, expected it to fall`);
  }
  if (!(altitude(stillPaused) === altitude(paused))) {
    failures.push(`altitude ${altitude(paused)} -> ${altitude(stillPaused)} km while paused, expected no change`);
  }
  if (!(uptime(afterReset) < uptime(later))) failures.push(`uptime ${uptime(afterReset)} s after a firmware reset`);
  if (!(altitude(afterReset) <= altitude(stillPaused))) {
    failures.push(`altitude ${altitude(stillPaused)} -> ${altitude(afterReset)} km after a firmware reset, expected no rise`);
  }
  if (!(altitude(afterRestart) > altitude(afterReset) && Math.abs(altitude(afterRestart) - 200) <= 0.1)) {
    failures.push(`altitude ${altitude(afterRestart)} km after Restart orbit, expected 200 ± 0.1 km`);
  }
  if (!(uptime(afterRestart) > uptime(afterReset))) {
    failures.push(`uptime ${uptime(afterReset)} -> ${uptime(afterRestart)} s: Restart orbit must not reset the firmware`);
  }

  // Closed loop. The exact checks are in web/tests/ppu01-system.test.ts and
  // closed-loop-system.test.ts. This one covers the page: messages, panels and drawing.
  const thrust = (p) => Number(p.physics['Thrust (mN)']);
  const drag = (p) => Number(p.physics['Drag (mN)']);
  for (const [when, p, plume] of [
    ['in SAFE', loop.safeStart, loop.plumeSafe],
    ['back in SAFE', loop.backToSafe, loop.plumeBack],
  ]) {
    if (p.hk.Mode !== 'SAFE') failures.push(`HK mode ${p.hk.Mode} ${when}, expected SAFE`);
    if (thrust(p) !== 0) failures.push(`thrust ${thrust(p)} mN ${when}, expected 0`);
    if (Number(p.hk['Thrust command (mN)']) !== 0) failures.push(`thrust command not 0 ${when}`);
    if (plume !== 0) failures.push(`plume visible ${when} (${plume} pixels)`);
  }
  for (const [when, p] of [['at the start of NOMINAL', loop.nominalStart], ['later in NOMINAL', loop.nominalEnd]]) {
    if (p.hk.Mode !== 'NOMINAL') failures.push(`HK mode ${p.hk.Mode} ${when}, expected NOMINAL`);
    if (p.hk['Thruster unit'] !== 'OK') failures.push(`thruster unit ${p.hk['Thruster unit']} ${when}, expected OK`);
    if (!(Number(p.hk['Thrust measured (mN)']) > 1)) failures.push(`measured thrust not above 1 mN ${when}`);
    if (!(Math.abs(thrust(p) / drag(p) - 1) <= 0.05)) {
      failures.push(`thrust ${thrust(p)} mN, drag ${drag(p)} mN ${when}, expected within 5 %`);
    }
  }
  if (!(loop.plumeNominal >= MIN_PIXELS)) failures.push(`plume not visible in NOMINAL (${loop.plumeNominal} pixels)`);
  const fallSafe = altitude(loop.safeStart) - altitude(loop.safeEnd);
  const fallNominal = altitude(loop.nominalStart) - altitude(loop.nominalEnd);
  if (!(fallSafe > 0.03)) failures.push(`altitude fell by only ${fallSafe.toFixed(3)} km in SAFE`);
  if (!(Math.abs(fallNominal) < 0.1 * fallSafe)) {
    failures.push(`altitude fell by ${fallNominal.toFixed(3)} km in NOMINAL and ${fallSafe.toFixed(3)} km in SAFE`);
  }
  if (!(thrust(loop.pausedThrusting) > 1)) failures.push('no thrust in NOMINAL before the paused reset');
  if (thrust(loop.pausedReset) !== 0) {
    failures.push(`thrust ${thrust(loop.pausedReset)} mN after a firmware reset while paused, expected 0`);
  }

  DRAWN.forEach(({ what, canvas }, i) => {
    if (!(pixels[i] >= MIN_PIXELS)) failures.push(`${what} not visible in ${canvas} (${pixels[i]} pixels)`);
  });

  failures.push(...faultFailures(result.faults));
  failures.push(...aboutFailures(result.about));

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
  console.log(`about: served from ${result.about.base}, links ${result.about.files.map((f) => `${f.path} (${f.status}, ${f.text.length} characters)`).join(', ')}`);
  console.log(`HK:    ${JSON.stringify(result.hkAfter)}`);
  console.log(`drawn: ${DRAWN.map(({ what }, i) => `${what} ${result.pixels[i]} px`).join(', ')}`);
  for (const step of ['before', 'later', 'paused', 'stillPaused', 'afterReset', 'afterRestart']) {
    const { hk, physics } = result[step];
    console.log(
      `${step}: altitude ${physics['Altitude (km)']} km, true density ${physics['True density (kg/m³)']}, ` +
        `measured ${hk['Density (kg/m³)']} (${hk['Density sensor']}), uptime ${hk['Uptime (s)']} s`,
    );
  }
  const { loop } = result;
  for (const step of ['safeStart', 'safeEnd', 'nominalStart', 'nominalEnd', 'backToSafe', 'pausedThrusting', 'pausedReset']) {
    const { hk, physics } = loop[step];
    console.log(
      `${step}: ${hk.Mode}, altitude ${physics['Altitude (km)']} km, drag ${physics['Drag (mN)']} mN, ` +
        `thrust ${physics['Thrust (mN)']} mN, PPU ${hk['Thruster unit']}`,
    );
  }
  for (const [step, { hk, physics, plume }] of Object.entries(result.faults)) {
    console.log(
      `${step}: ${hk.Mode}, faults ${hk['Active faults']}, drag ${physics['Drag (mN)']} mN, ` +
        `thrust ${physics['Thrust (mN)']} mN, storm ${physics['Storm level (%)']} %, plume ${plume} px`,
    );
  }
  console.log(`plume: SAFE ${loop.plumeSafe} px, NOMINAL ${loop.plumeNominal} px, back in SAFE ${loop.plumeBack} px`);
  console.log(`--- link console ---\n${result.link.trim()}`);
  console.log(`--- console (${logs.length}) ---\n${logs.join('\n')}`);
  console.log(failures.length ? `FAIL\n  ${failures.join('\n  ')}` : 'PASS');
}
