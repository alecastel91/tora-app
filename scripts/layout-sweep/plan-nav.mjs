// Language-free walk: every item of the main navigation (bottom bar on the
// phone, sidebar on desktop), then every sub-tab on each page. For runs in
// languages other than English, where the labelled plans cannot find buttons.
export default async ({ check, ev, cdp, sleep, fresh }) => {
  const tapAt = async (p) => { for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x: p[0], y: p[1], button: 'left', clickCount: 1 }); await sleep(1800); };
  const navItems = () => ev(`[...document.querySelectorAll('nav button, nav a, aside button, aside a, [role=tablist] [role=tab]')].filter((e) => e.offsetParent && e.closest('nav, aside')).map((e) => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, (e.innerText || e.getAttribute('aria-label') || '').trim().slice(0, 20)]; })`);
  const items = await navItems();
  for (let i = 0; i < items.length; i++) {
    const [x, y, name] = (await navItems())[i] || [];
    if (x === undefined) continue;
    await tapAt([x, y]);
    await check(`nav${i}-${name || 'item'}`);
    // sub-tabs on this page (segmented rows)
    const subs = await ev(`[...document.querySelectorAll('[role=tab], .segmented button, .tab-row button, .profile-tabs button')].filter((e) => e.offsetParent && !e.closest('nav, aside')).map((e) => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }).slice(0, 6)`);
    for (let j = 1; j < (subs || []).length; j++) { await tapAt(subs[j]); await check(`nav${i}-sub${j}`); }
  }
};
