// One headless Chrome with one page, driven over the DevTools protocol.
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
export const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

/** `profileDir` is this Chrome's own; `args` are extra command-line switches. */
export async function openChrome(profileDir, args = []) {
  // On the local test world the page can't reach the outside either.
  const offline = process.env.TORA_LOCAL_WORLD ? ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1'] : [];
  // Several run at once: Chrome picks a free port and writes it in its folder.
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profileDir}`, ...offline, ...args, 'about:blank'], { stdio: 'ignore' });
  process.on('exit', () => chrome.kill());
  let ws;
  for (let i = 0; i < 100 && !ws; i++) {
    await sleep(200);
    try {
      const port = fs.readFileSync(`${profileDir}/DevToolsActivePort`, 'utf8').split('\n')[0];
      const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
      if (page) ws = new WebSocket(page.webSocketDebuggerUrl);
    } catch { /* not up yet */ }
  }
  if (!ws) throw new Error('Chrome did not start');
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve); ws.addEventListener('error', () => reject(new Error('Chrome refused the connection'))); });

  let n = 0; const waits = new Map(); const listeners = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (waits.has(m.id)) { waits.get(m.id)(m); waits.delete(m.id); } else for (const f of listeners) f(m);
  });
  const cdp = (method, params = {}) => new Promise((r) => { const id = ++n; waits.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expression) => (await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
  await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Network.enable');
  return { cdp, ev, on: (f) => listeners.push(f), close: () => { ws.close(); chrome.kill(); } };
}
