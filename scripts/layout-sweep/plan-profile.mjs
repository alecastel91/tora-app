export default async ({ click, check, fresh, ev, cdp, sleep, viewport }) => {
  const H = await ev('innerHeight');
  const openProfile = async () => {
    await fresh();
    if (viewport === 'phone') return click('PROFILE');
    for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x: 100, y: H - 40, button: 'left', clickCount: 1 });
    await sleep(1800); return true;
  };
  if (viewport !== 'phone' && await click('Dashboard')) await check('dashboard');
  await openProfile(); await check('profile');
  for (const [label, screen] of [['EDIT PROFILE', 'edit-profile'], ['MANAGE', 'manage'], ['ADD PROFILE', 'add-profile'], ['BADGES', 'badges'], ['LIKED BY', 'liked-by'], ['CONNECTIONS', 'connections'], ['ROSTER', 'roster'], ['REPRESENTING AGENT', 'agents']]) {
    await openProfile();
    const hit = await ev(`(() => { const el = [...document.querySelectorAll('button, a, [role=button]')].filter((e) => e.offsetParent).find((e) => (e.innerText || '').replace(/\\s+/g, ' ').trim().toUpperCase().endsWith(${JSON.stringify(label)})); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    if (!hit) { console.log(`  (no "${label}")`); continue; }
    for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x: hit[0], y: hit[1], button: 'left', clickCount: 1 });
    await sleep(2200); await check(screen);
    if (screen === 'manage') for (const sub of ['Insights', 'INSIGHTS', 'Documents', 'DOCUMENTS', 'Agency', 'AGENCY']) if (await click(sub)) await check('manage-' + sub.toLowerCase());
  }
  for (const [label, screen] of [['How TORA works', 'help'], ['Settings', 'settings'], ['Notifications', 'notifications']]) { await fresh(); if (await click(label)) await check(screen); }
};
