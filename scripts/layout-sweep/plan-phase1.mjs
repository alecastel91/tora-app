export default async ({ click, check, fresh, sleep, ev }) => {
  await check('home');
  // 'Publish' first: it really publishes, so what follows sees a live page.
  for (const [label, screen] of [['Publish', 'publish'], ['Edit profile', 'edit-profile'], ['Add another profile', 'add-profile'], ['Add an artist', 'add-artist'], ['Alex James', 'roster-artist'], ['Share to your story →', 'story'], ['Share', 'share'], ['Manage agency', 'agency'], ['Create agency', 'agency-create']]) {
    // The artist loads first, then the editor with the page settings at its end.
    if (await click(label)) { if (screen === 'roster-artist') await sleep(4000); await check(screen); await fresh(); } else console.log(`  (no "${label}" here)`);
  }
  // The page off again for the next viewport.
  await ev(`(async () => {
    const headers = { 'content-type': 'application/json', authorization: 'Bearer ' + localStorage.getItem('token') };
    const { profiles } = await (await fetch('http://localhost:5002/api/auth/me', { headers })).json();
    await Promise.all(profiles.map((p) => fetch('http://localhost:5002/api/profiles/' + p.id + '/public', { method: 'PUT', headers, body: JSON.stringify({ enabled: false }) })));
  })()`);
};
