export default async ({ click, check, fresh, sleep }) => {
  await check('home');
  for (const [label, screen] of [['Edit profile', 'edit-profile'], ['Add another profile', 'add-profile'], ['Add an artist', 'add-artist'], ['Alex James', 'roster-artist'], ['Share to your story →', 'story'], ['Publish', 'publish'], ['Share', 'share'], ['Manage agency', 'agency'], ['Create agency', 'agency-create']]) {
    // The artist loads first, then the editor with the page settings at its end.
    if (await click(label)) { if (screen === 'roster-artist') await sleep(4000); await check(screen); await fresh(); } else console.log(`  (no "${label}" here)`);
  }
};
