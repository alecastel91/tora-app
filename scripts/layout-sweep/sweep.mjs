// Layout sweep on LOCAL DEV (:3002 / :5002): for each account × viewport, visit
// every reachable screen and report content that can never be brought into view
// (off-screen with no scroller that can reach it) or that sits under a fixed bar
// after scrolling to the end.
//   node sweep.mjs <outDir> <email> <label> <plan.mjs>   (or ./run.sh for the whole set)
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const [OUT, EMAIL, LABEL, PLAN] = process.argv.slice(2);
const LANG = process.env.SWEEP_LANG || 'en';
// SWEEP_WINDOWS=1: Windows Chrome look — classic scrollbars that take ~15px of
// width (macOS hides them), a Windows user agent, and Segoe UI-sized fallback fonts.
const WINDOWS = !!process.env.SWEEP_WINDOWS; // the account's language for this run (restored to en at the end)
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
const VIEWPORTS = [
  { name: 'phone', width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
  { name: 'laptop', width: 1280, height: 650, deviceScaleFactor: 1, mobile: false },
  { name: 'desktop', width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
];

const login = await (await fetch('http://localhost:5002/api/auth/login', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: EMAIL, password: 'demo1234' }),
})).json();
if (!login.token) { console.error('login failed', EMAIL); process.exit(1); }
const me = await (await fetch('http://localhost:5002/api/auth/me', { headers: { authorization: `Bearer ${login.token}` } })).json();
const uid = (me.user || me).id;
const setLang = (language) => fetch('http://localhost:5002/api/auth/update-preferences', { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${login.token}` }, body: JSON.stringify({ language }) });
await setLang(LANG);
// Put the shared dev account back in English however the run ends.
const restoreLang = () => (LANG !== 'en' ? setLang('en').catch(() => {}) : Promise.resolve());
process.on('SIGINT', () => restoreLang().then(() => process.exit(130)));
process.on('uncaughtException', (e) => { console.error(e); restoreLang().then(() => process.exit(1)); });
process.on('unhandledRejection', (e) => { console.error(e); restoreLang().then(() => process.exit(1)); });

const profileDir = `${OUT}/.prof-${process.pid}`; // runs go in parallel: Chrome picks a free port and writes it here
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=0`, `--user-data-dir=${profileDir}`, ...(WINDOWS ? [] : ['--hide-scrollbars']), 'about:blank'], { stdio: 'ignore' });
let ws;
for (let i = 0; i < 60 && !ws; i++) {
  await sleep(200);
  try { const port = fs.readFileSync(`${profileDir}/DevToolsActivePort`, 'utf8').split('\n')[0]; const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); if (page) ws = new WebSocket(page.webSocketDebuggerUrl); } catch { /* not up */ }
}
await new Promise((r) => ws.addEventListener('open', r));
let n = 0; const waits = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (waits.has(m.id)) { waits.get(m.id)(m); waits.delete(m.id); } });
const cdp = (method, params = {}) => new Promise((r) => { const id = ++n; waits.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = async (expr) => (await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
await cdp('Page.enable');
// Silent failures: a script error or a failed API call breaks a screen without
// changing its layout, so every check also reports what happened since the last.
let events = [];
await cdp('Runtime.enable'); await cdp('Network.enable');
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.method === 'Runtime.exceptionThrown') events.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text || '').split('\n')[0].slice(0, 160));
  // 'Failed to fetch' is a request the sweep itself cut off by reloading the page.
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error' && !m.params.args.some((a) => /Failed to fetch/.test(a.description || a.value || ''))) events.push('console.error: ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').split('\n')[0].slice(0, 160));
  if (m.method === 'Network.responseReceived' && /:5002\/api\//.test(m.params.response.url) && m.params.response.status >= 400) events.push(`api ${m.params.response.status}: ${m.params.response.url.replace(/^.*:5002/, '').slice(0, 120)}`);
});

const DETECT = `(() => {
  const H = innerHeight;
  const label = (el) => (el.innerText || el.placeholder || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || '').trim().replace(/\\s+/g, ' ').slice(0, 50);
  const scrollable = (p) => { const cs = getComputedStyle(p); return /(auto|scroll)/.test(cs.overflowY) && p.scrollHeight > p.clientHeight + 2; };
  const scrollers = [...document.querySelectorAll('*')].filter((p) => p.offsetParent !== null || getComputedStyle(p).position === 'fixed').filter(scrollable);
  // To the end, again until the height settles: a feed that loads more at the
  // bottom grows while it is measured.
  const settle = (left, last) => new Promise((done) => {
    for (const s of scrollers) s.scrollTop = s.scrollHeight;
    const total = scrollers.reduce((n, s) => n + s.scrollHeight, 0);
    if (!left || total === last) setTimeout(done, 300); else setTimeout(() => settle(left - 1, total).then(done), 700);
  });
  return settle(5, -1).then(() => new Promise((res) => setTimeout(() => {
    const out = { unreachable: [], covered: [], wide: [] };
    // Text or controls running off the side (long translations, long names).
    for (const el of document.querySelectorAll('button, a, h1, h2, h3, h4, p, span, label, input')) {
      if (el.offsetParent === null || el.children.length > 3) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.right <= innerWidth + 1) continue;
      let ok = false;
      for (let p = el.parentElement; p; p = p.parentElement) { const cs = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(cs.overflowX) && p !== document.body && p.id !== 'root' && p !== document.documentElement) { ok = true; break; } }
      if (!ok) out.wide.push(el.tagName + ' "' + label(el) + '" right=' + Math.round(r.right));
    }
    const els = [...document.querySelectorAll('button, a, input, textarea, select, h1, h2, h3, h4, label, p')]
      .filter((el) => el.offsetParent !== null && !el.closest('[aria-hidden="true"]'));
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      if (getComputedStyle(el).visibility === 'hidden') continue;
      // clipped away by an ancestor with overflow hidden (collapsed rows, carousels): not a scroll problem
      let clipped = false; let sc = null;
      for (let p = el.parentElement; p; p = p.parentElement) {
        const cs = getComputedStyle(p);
        if (!sc && /(auto|scroll)/.test(cs.overflowY)) sc = p;
        if (/(hidden|clip)/.test(cs.overflowY) && p !== document.body && p.id !== 'root' && p !== document.documentElement) {
          const pr = p.getBoundingClientRect(); if (r.bottom <= pr.top + 1 || r.top >= pr.bottom - 1) { clipped = true; break; }
        }
      }
      if (clipped) continue;
      if (r.bottom > H + 1 || r.top < -1) {
        // off screen after every scroller went to its end: below means unreachable
        if (r.top > H - 1) out.unreachable.push(el.tagName + ' "' + label(el) + '" top=' + Math.round(r.top));
        continue;
      }
      if (!/^(BUTTON|A|INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) continue;
      const cx = r.left + r.width / 2; const cy = r.top + r.height / 2;
      if (cx < 0 || cx > innerWidth) continue;
      const hit = document.elementFromPoint(cx, cy);
      if (hit && hit !== el && !el.contains(hit) && !hit.contains(el)) {
        let f = hit; while (f && getComputedStyle(f).position !== 'fixed' && getComputedStyle(f).position !== 'sticky') f = f.parentElement;
        // only a bar at the bottom is a problem: a header on top hides what scrolling back up shows
        if (f && !f.contains(el) && f.getBoundingClientRect().top > H / 2) out.covered.push(el.tagName + ' "' + label(el) + '" under ' + (f.className || f.tagName).toString().slice(0, 40));
      }
    }
    for (const s of scrollers) s.scrollTop = 0;
    res(out);
  }, 300)));
})()`;

const report = [];
const plan = (await import(PLAN)).default;
for (const vp of VIEWPORTS) {
  await cdp('Emulation.setDeviceMetricsOverride', vp);
  await cdp('Emulation.setUserAgentOverride', { userAgent: vp.mobile ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' : (WINDOWS ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' : 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36') });
  await cdp('Page.navigate', { url: 'http://localhost:3002/' });
  await sleep(1200);
  await ev(`(() => { const s = localStorage; s.clear();
    s.setItem('token', ${JSON.stringify(login.token)}); s.setItem('tora:onboarded:${uid}', '1');
    s.setItem('tora-install-dismissed', String(Date.now())); s.setItem('tora-push-nudge-dismissed', '1');
    s.setItem('appLanguage', ${JSON.stringify(LANG)}); })()`);
  const fresh = async () => { await cdp('Page.navigate', { url: 'http://localhost:3002/' }); await sleep(5500); };
  const where = (text) => ev(`(() => { const els = [...document.querySelectorAll('button, a, [role=button], [role=tab], div, span, h1, h2, h3, p, label')]
    .filter((e) => e.offsetParent && [e.innerText, e.getAttribute('aria-label'), e.getAttribute('title')].some((v) => (v || '').trim().toLowerCase() === ${JSON.stringify(text)}.toLowerCase()));
    const el = els.pop(); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  const click = async (text) => {
    const p = await where(text); if (!p) return false;
    for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x: p[0], y: p[1], button: 'left', clickCount: 1 });
    await sleep(1800); return true;
  };
  const check = async (screen) => {
    const r = (await ev(DETECT)) || { unreachable: ['(check could not run on this screen)'], covered: [], wide: [] };
    const { result } = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 50 });
    const file = `${LABEL}-${LANG}-${vp.name}-${screen.replace(/[^a-z0-9]+/gi, '_')}.jpg`;
    fs.writeFileSync(`${OUT}/${file}`, Buffer.from(result.data, 'base64'));
    r.events = [...new Set(events)]; events = [];
    const bad = (r?.unreachable?.length || 0) + (r?.covered?.length || 0) + (r?.wide?.length || 0) + r.events.length;
    report.push({ account: LABEL, lang: LANG, viewport: vp.name, screen, ...r, file });
    console.log(`${bad ? 'FAIL' : 'ok  '} ${LABEL} ${LANG} ${vp.name} ${screen}${bad ? `  unreachable=${r.unreachable.length} covered=${r.covered.length} wide=${r.wide.length} errors=${r.events.length}` : ''}`);
  };
  await fresh(); events = []; // boot noise belongs to no screen
  await plan({ click, check, fresh, ev, cdp, sleep, viewport: vp.name });
}
fs.writeFileSync(`${OUT}/${LABEL}-${LANG}.json`, JSON.stringify(report, null, 1));
await restoreLang();
ws.close(); chrome.kill();
process.exit(0);
