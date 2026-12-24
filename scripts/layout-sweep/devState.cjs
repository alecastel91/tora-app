// Put a demo account in the state a sweep needs: on the local test world when
// it runs the sweep, else on LOCAL DEV, guarded to the dev database
// (tora-backend scripts/lib/devEnv). Never points at prod or beta.
//   node devState.cjs <email> access PROFILE_ONLY|FULL
//   node devState.cjs <email> tier FREE|MONTHLY|YEARLY
//   node devState.cjs <email> page OFF|DEMO     (OFF: may publish a page, none live; DEMO: back to a demo profile, which can't)
const path = require('path');
const backend = path.resolve(__dirname, '../../../tora-backend');
process.chdir(backend);
const [email, what, value] = process.argv.slice(2);
(async () => {
  if (process.env.TORA_LOCAL_WORLD) {
    Object.assign(process.env, (await import('../local-world/env.mjs')).serverEnv());
    require('../local-world/guard.cjs');
  } else {
    require(path.join(backend, 'node_modules/dotenv')).config({ quiet: true });
    require(path.join(backend, 'scripts/lib/devEnv')).requireDevEnv();
  }
  const prisma = require(path.join(backend, 'src/config/prisma'));
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) throw new Error(`no dev account ${email}`);
  if (what === 'access') await prisma.user.update({ where: { id: user.id }, data: { accessLevel: value } });
  else if (what === 'tier') await prisma.profile.updateMany({ where: { userId: user.id }, data: { subscriptionTier: value, subscriptionEndDate: value === 'FREE' ? null : new Date('2027-12-31') } });
  else if (what === 'page') await prisma.profile.updateMany({ where: { userId: user.id }, data: { isDemo: value === 'DEMO', publicEnabled: false, publicSlug: null, publicPublishedAt: null, publicSlugChangedAt: null } });
  else throw new Error('what must be access, tier or page');
  console.log(email, what, value);
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
