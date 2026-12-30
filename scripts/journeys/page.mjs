// What a member does on a page, in the words a journey uses: tap, fill, see.
// Every step waits for its element and throws when it never comes; an app
// error or a failed API call on the way fails the journey too.
import fs from 'node:fs';
import { IPHONE, MAC, openChrome } from '../lib/chrome.mjs';
import { APP_URL } from '../local-world/env.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const SIZES = {
  phone: { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
  desktop: { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
};
const WAIT = 15000;

// In the page. `within`: only inside the last visible match of that selector.
const FIND = `(what, { within, nth = -1, partial } = {}) => {
  const shown = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
  const root = within ? [...document.querySelectorAll(within)].filter(shown).pop() : document;
  if (!root) return null;
  const clean = (s) => (s || '').replace(/\\s+/g, ' ').trim().toLowerCase();
  const want = clean(what.text);
  const says = (e) => [e.innerText, e.getAttribute('aria-label'), e.getAttribute('title'), e.placeholder].some((v) => (partial ? clean(v).includes(want) : clean(v) === want));
  let found = [...root.querySelectorAll(what.css || '*')].filter((e) => shown(e) && (!what.text || says(e)));
  if (what.text) found = found.filter((e) => !found.some((o) => o !== e && e.contains(o))); // the innermost
  return found.at(nth) || null;
}`;
const asTarget = (t) => (typeof t === 'string' ? { text: t } : t);

export async function openPage(name, size, outDir) {
  const chrome = await openChrome(`${outDir}/.chrome-${name}`, ['--hide-scrollbars']);
  const { cdp, ev } = chrome;
  const touch = SIZES[size].mobile;
  const troubles = []; const allowed = [];
  const history = []; const born = Date.now(); // steps and API calls, written next to the picture of a failure
  const note = (line) => history.push(`${((Date.now() - born) / 1000).toFixed(2).padStart(6)}  ${line}`);
  chrome.on((m) => {
    if (m.method === 'Runtime.exceptionThrown') troubles.push(`script error: ${(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0]}`);
    if (m.method === 'Network.requestWillBeSent' && m.params.request.url.includes('/api/') && m.params.request.method !== 'OPTIONS') note(`  ${m.params.request.method} ${m.params.request.url.replace(/^.*\/api/, '')} ${(m.params.request.postData || '').slice(0, 300)}`);
    if (m.method === 'Network.loadingFailed' && !m.params.canceled) note(`  request failed: ${m.params.errorText} ${m.params.blockedReason || m.params.corsErrorStatus?.corsError || ''}`);
    if (m.method === 'Runtime.consoleAPICalled' && /error|warning/.test(m.params.type)) note(`  ${m.params.type}: ${m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300)}`);
    if (m.method === 'Network.responseReceived' && m.params.response.url.includes('/api/') && m.params.response.status >= 400) {
      const line = `${m.params.response.status} ${m.params.response.url.replace(/^.*\/api/, '')}`;
      if (!allowed.some((a) => line.startsWith(a))) troubles.push(`API answered ${line}`);
    }
  });
  await cdp('Emulation.setDeviceMetricsOverride', SIZES[size]);
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: touch ? 2 : 1 });
  await cdp('Emulation.setUserAgentOverride', { userAgent: touch ? IPHONE : MAC });
  // The invitation to install the app would cover the first screen.
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.protocol.startsWith('http')) { localStorage.setItem('tora-install-dismissed', String(Date.now())); localStorage.setItem('tora-push-nudge-dismissed', '1'); localStorage.setItem('tora:tip-like-connect', '1'); }` });

  const shot = async (label) => {
    const { result } = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 60 });
    const file = `${outDir}/${name}-${label}.jpg`;
    fs.writeFileSync(file, Buffer.from(result.data, 'base64'));
    return file;
  };
  const failed = async () => { fs.writeFileSync(`${outDir}/${name}-failed.log`, `${history.join('\n')}\n`); return shot('failed'); };
  const until = async (what, check, ms = WAIT) => {
    for (const end = Date.now() + ms; ;) {
      const got = await check();
      if (got) { note(`past: ${what}`); return got; }
      if (Date.now() > end) throw new Error(`${name}: ${what}`);
      await sleep(100);
    }
  };
  const label = (t) => t.text || t.css;
  // Where to press: on screen, still, and with nothing lying over it.
  const spot = (t, options) => ev(`(async () => {
    const find = ${FIND}; const el = find(${JSON.stringify(t)}, ${JSON.stringify(options || {})});
    if (!el || el.closest(':disabled')) return null;
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const at = () => { const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
    const before = at(); await new Promise((r) => setTimeout(r, 120)); const [x, y] = at();
    if (Math.hypot(x - before[0], y - before[1]) > 1) return null;
    const hit = document.elementFromPoint(x, y);
    const on = (e) => e === el || el.contains(e) || e.contains(el);
    if (!hit || !on(hit)) return null;
    window.__missed = false;
    for (const kind of ['pointerdown', 'click']) addEventListener(kind, (e) => { if (!on(e.target)) window.__missed = true; }, { capture: true, once: true });
    return [x, y];
  })()`);

  const page = {
    name, ev, shot, failed, troubles,
    /** An API refusal this journey causes on purpose, e.g. '401 /auth/login'. */
    allow: (line) => allowed.push(line),
    /** A slow connection: every answer takes `ms` longer (0: back to normal). */
    slow: (ms) => cdp('Network.emulateNetworkConditions', { offline: false, latency: ms, downloadThroughput: -1, uploadThroughput: -1 }),
    /** The device's time zone from now on. */
    zone: (timezoneId) => cdp('Emulation.setTimezoneOverride', { timezoneId }),
    open: (path = '/') => cdp('Page.navigate', { url: APP_URL + path }),
    see: (target, options = {}) => until(`never saw "${label(asTarget(target))}"`, () => ev(`!!(${FIND})(${JSON.stringify(asTarget(target))}, ${JSON.stringify(options)})`), options.wait),
    gone: (target, options = {}) => until(`"${label(asTarget(target))}" never went away`, () => ev(`!(${FIND})(${JSON.stringify(asTarget(target))}, ${JSON.stringify(options)})`)),
    /** Pressed again, like anyone would, when the page moved under the finger. */
    async tap(target, options = {}) {
      const t = asTarget(target);
      for (let missed = 0; missed < 3; missed++) {
        const [x, y] = await until(`could not tap "${label(t)}"`, () => spot(t, options), options.wait);
        if (touch) {
          await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
          await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        } else for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
        await sleep(150);
        if (!(await ev('window.__missed'))) return;
        note(`the page moved: "${label(t)}" was missed`);
      }
      throw new Error(`${name}: "${label(t)}" kept moving away from the tap`);
    },
    /** Type over what a field holds, the way React hears it. */
    async fill(css, value, options = {}) {
      await until(`no field "${css}"`, () => ev(`(() => {
        const el = (${FIND})(${JSON.stringify({ css })}, ${JSON.stringify(options)});
        if (!el || el.disabled || el.readOnly) return false;
        el.scrollIntoView({ block: 'center', behavior: 'instant' }); el.focus();
        const proto = { INPUT: HTMLInputElement, TEXTAREA: HTMLTextAreaElement, SELECT: HTMLSelectElement }[el.tagName].prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(String(value))});
        el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
        return el.value === ${JSON.stringify(String(value))};
      })()`));
    },
    /** A finger or mouse drawn across an element (the signature). */
    async draw(css) {
      const box = await until(`no "${css}" to draw on`, () => ev(`(() => { const el = (${FIND})({ css: ${JSON.stringify(css)} }); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()`));
      const at = (i) => ({ x: box[0] + box[2] * (0.2 + i * 0.06), y: box[1] + box[3] * (0.5 + 0.25 * Math.sin(i)) });
      for (let i = 0; i <= 10; i++) {
        if (touch) await cdp('Input.dispatchTouchEvent', { type: i ? 'touchMove' : 'touchStart', touchPoints: [at(i)] });
        else await cdp('Input.dispatchMouseEvent', { type: i ? 'mouseMoved' : 'mousePressed', ...at(i), button: 'left', buttons: 1, clickCount: 1 });
      }
      if (touch) await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      else await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at(10), button: 'left', clickCount: 1 });
    },
    /** Choose a file, as the system's file picker would. */
    async upload(css, path) {
      await until(`no "${css}" to upload to`, () => ev(`!!document.querySelector(${JSON.stringify(css)})`));
      const { result } = await cdp('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(css)})` });
      await cdp('DOM.setFileInputFiles', { files: [path], objectId: result.result.objectId });
    },
    async signIn(email, password) {
      await page.open('/');
      await page.fill('input[name=email]', email); await page.fill('input[name=password]', password);
      await page.tap('Log in', { css: 'button' });
      await page.see({ css: 'nav, aside' });
    },
    close: chrome.close,
  };
  return page;
}
