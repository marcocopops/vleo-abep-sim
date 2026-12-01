// Record the demo for the README: drive the real page in Chrome and save screenshots.
// Usage: node capture.mjs <debug-port> <app-url> <output directory> (run by record.py)
import { writeFileSync } from 'node:fs';

const [port, url, out] = process.argv.slice(2);
const WIDTH = 960; // wide enough for two columns
const HEIGHT = 1600; // tall enough to see the console without scrolling
const CONSOLE_PX = 300; // how much of the console to show
const FRAME_MS = 125;

const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve);
  ws.addEventListener('error', reject);
});
let nextId = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  pending.get(m.id)?.(m);
  pending.delete(m.id);
});
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const id = ++nextId;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression) =>
  (await send('Runtime.evaluate', { expression, returnByValue: true })).result.result.value;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const click = (id) => evaluate(`document.getElementById('${id}').click()`);
const setFault = (value) =>
  evaluate(`(() => {
    const el = document.getElementById('fault-dens01');
    el.value = '${value}';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);

// What happens during the recording, in ms from its start.
const ACTIONS = [
  [4000, 'sensor fault (NACK)', () => setFault('nack')],
  [8500, 'fault repaired', () => setFault('none')],
  [10500, 'NOMINAL telecommand', () => click('tc-nominal')],
];
const END_MS = 15000;

await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', {
  width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false,
});
await send('Page.navigate', { url });
await sleep(3000);
await click('tc-nominal');
await sleep(4000); // the thrust reaches the drag

const area = JSON.parse(await evaluate(`(() => {
  const top = document.querySelector('.sim-view').getBoundingClientRect().top;
  const log = document.getElementById('link-console').getBoundingClientRect().top;
  return JSON.stringify({ top, height: log - top + ${CONSOLE_PX} });
})()`));
const clip = { x: 0, y: area.top - 8, width: WIDTH, height: area.height, scale: 1 };

const frames = [];
const actions = [...ACTIONS];
const start = performance.now();
for (let t = 0; t < END_MS; t = performance.now() - start) {
  while (actions.length > 0 && t >= actions[0][0]) {
    const [, what, run] = actions.shift();
    await run();
    console.log(`${(t / 1000).toFixed(1)} s: ${what}`);
  }
  const atMs = performance.now() - start;
  const shot = await send('Page.captureScreenshot', { format: 'png', clip });
  const file = `frame-${String(frames.length).padStart(4, '0')}.png`;
  writeFileSync(`${out}/${file}`, Buffer.from(shot.result.data, 'base64'));
  frames.push({ file, atMs });
  await sleep(Math.max(0, FRAME_MS - (performance.now() - start - atMs)));
}
// The console text shows what the firmware did. record.py checks it.
const log = await evaluate(
  "Array.from(document.getElementById('link-console').children, (c) => c.firstChild.textContent)",
);
writeFileSync(`${out}/recording.json`, JSON.stringify({ frames, endMs: performance.now() - start, log }));
ws.close();
