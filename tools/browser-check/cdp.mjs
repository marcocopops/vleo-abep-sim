// Chrome driver: raw Chrome DevTools Protocol over WebSocket (no Puppeteer).
// Usage: node cdp.mjs <debug-port> <app-url>
import { collect, report, verdict } from './check.mjs';

const [port, url] = process.argv.slice(2);
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = targets.find((t) => t.type === 'page');
if (!page) throw new Error('no page target in Chrome');

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve);
  ws.addEventListener('error', reject);
});

let nextId = 0;
const pending = new Map();
const logs = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m);
    pending.delete(m.id);
  }
  if (m.method === 'Runtime.consoleAPICalled') {
    const text = m.params.args.map((a) => a.value ?? a.description).join(' ');
    logs.push(`${m.params.type === 'warning' ? 'warn' : m.params.type}: ${text}`);
  }
  if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params.exceptionDetails;
    logs.push(`EXCEPTION: ${d.exception?.description ?? d.text}`);
  }
});
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const id = ++nextId;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression) =>
  (await send('Runtime.evaluate', { expression, returnByValue: true })).result.result.value;

await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url });
const result = await collect(evaluate);
ws.close();

const failures = verdict(result, logs);
report(result, logs, failures);
process.exit(failures.length ? 1 : 0);
