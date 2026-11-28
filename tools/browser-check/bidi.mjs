// Firefox driver: WebDriver BiDi over WebSocket (Firefox no longer supports CDP).
// Usage: node bidi.mjs <debug-port> <app-url>
import { collect, report, verdict } from './check.mjs';

const [port, url] = process.argv.slice(2);
const ws = new WebSocket(`ws://127.0.0.1:${port}/session`);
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
  if (m.method === 'log.entryAdded') logs.push(`${m.params.level}: ${m.params.text}`);
});
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, (m) => (m.type === 'error' ? reject(new Error(`${method}: ${m.message}`)) : resolve(m.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });

await send('session.new', { capabilities: {} });
await send('session.subscribe', { events: ['log.entryAdded'] });
const { contexts } = await send('browsingContext.getTree', {});
const context = contexts[0].context;
const evaluate = async (expression) =>
  (await send('script.evaluate', { expression, target: { context }, awaitPromise: false })).result?.value;

await send('browsingContext.navigate', { context, url, wait: 'complete' });
const result = await collect(evaluate);
await send('session.end');
ws.close();

const failures = verdict(result, logs);
report(result, logs, failures);
process.exit(failures.length ? 1 : 0);
