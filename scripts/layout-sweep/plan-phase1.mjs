export default async ({ click, check, fresh }) => {
  await check('home');
  for (const [label, screen] of [['Edit profile', 'edit-profile'], ['Add another profile', 'add-profile'], ['Add an artist', 'add-artist'], ['Share to your story →', 'story'], ['Publish', 'publish'], ['Share', 'share'], ['Manage agency', 'agency'], ['Create agency', 'agency-create']]) {
    if (await click(label)) { await check(screen); await fresh(); } else console.log(`  (no "${label}" here)`);
  }
};
