/* Every way an open tab moves onto a new deploy, behind one guard.
   A tab still running the old build asks for code files the new build no
   longer has (each build renames them): opening a PDF, the globe or another
   language fails (vite:preloadError). If the server really has a newer build,
   say TORA was updated and reload into it; otherwise (offline, a network blip)
   nothing was updated and the error is left alone. Plain DOM with its own
   strings: the app's translations may be the very file that failed. */

const COPY = {
  en: ['TORA has been updated', 'Loading the new version…'],
  it: ['TORA è stata aggiornata', 'Caricamento della nuova versione…'],
  es: ['TORA se ha actualizado', 'Cargando la nueva versión…'],
  fr: ['TORA a été mise à jour', 'Chargement de la nouvelle version…'],
  pt: ['A TORA foi atualizada', 'Carregando a nova versão…'],
  ja: ['TORAがアップデートされました', '新しいバージョンを読み込んでいます…'],
  ko: ['TORA가 업데이트되었어요', '새 버전을 불러오는 중이에요…'],
  zh: ['TORA 已更新', '正在加载新版本…'],
  'zh-Hant': ['TORA 已更新', '正在載入新版本…'],
};

let reloading = false;
const reload = () => { reloading = true; window.location.reload(); };

// The build this page runs vs the one the server has now. The query string
// keeps the service worker's precache out of it.
const BUILD = /\/assets\/index-[\w-]+\.js/;
const runningBuild = () => document.querySelector('script[type="module"][src*="/assets/index-"]')?.src.match(BUILD)?.[0];
const fetchServerBuild = async () => {
  const res = await fetch(`/?build-check=${Date.now()}`, { cache: 'no-store' });
  return res.ok ? (await res.text()).match(BUILD)?.[0] : null;
};
// A burst of failures shares one request; a later failure asks again.
let check = null;
const serverBuild = () => {
  check ??= fetchServerBuild().catch(() => null).finally(() => { check = null; });
  return check;
};

// A navigation is answered by the active service worker: if the new one is
// still installing, wait for it (briefly) so the reload gets the new shell.
const newWorkerReady = async () => {
  const reg = await navigator.serviceWorker?.getRegistration().catch(() => null);
  if (!reg) return;
  await reg.update().catch(() => {});
  if (!reg.installing && !reg.waiting) return;
  await new Promise((resolve) => {
    navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
    setTimeout(resolve, 4000);
  });
};

const language = () => {
  try { const lang = localStorage.getItem('appLanguage'); if (COPY[lang]) return lang; } catch { /* private mode */ }
  return 'en';
};

const showUpdateNotice = () => {
  const [title, body] = COPY[language()];
  const el = document.createElement('div');
  el.setAttribute('role', 'alert');
  el.className = 'update-notice';
  el.innerHTML = '<div class="update-notice-card"><span class="update-notice-spinner" aria-hidden="true"></span><strong></strong><span></span></div>';
  el.querySelector('strong').textContent = title;
  el.querySelector('span:last-child').textContent = body;
  document.body.appendChild(el);
};

// The error still runs its normal course (the screen's own error state);
// the notice covers it until the reload.
window.addEventListener('vite:preloadError', async () => {
  if (reloading) return;
  const running = runningBuild();
  if (!running) return; // dev server: no hashed build
  const latest = await serverBuild();
  if (!latest || latest === running || reloading) return;
  reloading = true;
  showUpdateNotice();
  // Long enough to read, short enough not to feel stuck.
  await Promise.all([newWorkerReady(), new Promise((resolve) => setTimeout(resolve, 1600))]);
  reload();
});

// The new service worker takes control (skipWaiting + clientsClaim) but the
// page keeps its old bundle: reload once, never under the member's fingers —
// when the app comes back from the background. Only a page that already had
// a controller at load can be stale.
if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
  const reloadWhenVisible = () => { if (!reloading && !document.hidden) reload(); };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    if (document.hidden) { reload(); return; }
    document.addEventListener('visibilitychange', reloadWhenVisible);
  });
}
