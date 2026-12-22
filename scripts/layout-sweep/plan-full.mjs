export default async ({ click, check, fresh, viewport }) => {
  const tab = async (name, screen = name.toLowerCase()) => { if (await click(name)) await check(screen); else console.log(`  (no tab ${name})`); };
  await tab('NEWS'); await tab('SEARCH', 'search-globe');
  if (await click('List')) await check('search-list');
  await tab('TOUR');
  for (const s of ['CALENDAR', 'MATCHES', 'TOUR KICKSTART']) if (await click(s)) await check('tour-' + s.toLowerCase().replace(' ', '-'));
  await fresh(); await click('TOUR'); await click('CALENDAR');
  if (await click('Calendar link & sync')) await check('calendar-sync'); else console.log('  (no calendar link)');
  await fresh();
  await tab('BOOKINGS'); await tab('MESSAGES'); await tab('PROFILE');
  for (const [label, screen] of [['Edit', 'edit-profile'], ['Edit profile', 'edit-profile'], ['Manage', 'manage'], ['Settings', 'settings'], ['Notifications', 'notifications'], ['Premium', 'premium']]) {
    await fresh(); await click('PROFILE');
    if (await click(label)) await check(screen); else console.log(`  (no "${label}")`);
  }
};
