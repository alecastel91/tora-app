// Put a LOCAL DEV demo account in the state a sweep needs, guarded to the dev
// database (tora-backend scripts/lib/devEnv). Never points at prod or beta.
//   node devState.cjs <email> access PROFILE_ONLY|FULL
//   node devState.cjs <email> tier FREE|MONTHLY|YEARLY
const path = require('path');
const backend = path.resolve(__dirname, '../../../tora-backend');
process.chdir(backend);
require(path.join(backend, 'node_modules/dotenv')).config({ quiet: true });
require(path.join(backend, 'scripts/lib/devEnv')).requireDevEnv();
const prisma = require(path.join(backend, 'src/config/prisma'));
const [email, what, value] = process.argv.slice(2);
(async () => {
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) throw new Error(`no dev account ${email}`);
  if (what === 'access') await prisma.user.update({ where: { id: user.id }, data: { accessLevel: value } });
  else if (what === 'tier') await prisma.profile.updateMany({ where: { userId: user.id }, data: { subscriptionTier: value, subscriptionEndDate: value === 'FREE' ? null : new Date('2027-12-31') } });
  else throw new Error('what must be access or tier');
  console.log(email, what, value);
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
