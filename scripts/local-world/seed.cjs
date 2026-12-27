// Fills the empty local database. Every person, club and address here is
// invented; all of them sign in with the password in env.mjs.
//   * the accounts the layout sweep walks through (…@torashoot.local)
//   * an artist, a promoter and a traveller per screen size for the journeys
const path = require('node:path');
const { createRequire } = require('node:module');
const need = createRequire(path.resolve(__dirname, '../../../tora-backend/package.json'));
const bcrypt = need('bcrypt');
const prisma = need('./src/config/prisma');
const { establishRepresentation } = need('./src/utils/representation');

const DAY = 864e5;
const now = Date.now();
const day = (n) => new Date(new Date(now + n * DAY).toISOString().slice(0, 10));
const iso = (n) => day(n).toISOString().slice(0, 10);

const PLACES = {
  Berlin: ['Germany', 'Europe'], London: ['United Kingdom', 'Europe'], Milan: ['Italy', 'Europe'], Lisbon: ['Portugal', 'Europe'],
  Tokyo: ['Japan', 'Asia'], Osaka: ['Japan', 'Asia'], Seoul: ['South Korea', 'Asia'], Bangkok: ['Thailand', 'Asia'], Singapore: ['Singapore', 'Asia'],
};
const BIO = 'Invented profile of the local test world. Records, long nights and careful sound, told in enough words to wrap over a few lines on a phone.';

async function main(password) {
  const hash = await bcrypt.hash(password, 4);
  const member = async (email, name, role, city, extra = {}) => {
    const [country, zone] = PLACES[city];
    const user = await prisma.user.create({ data: {
      email, password: hash, role, firstName: name.split(' ')[0], lastName: name.split(' ').slice(1).join(' ') || null,
      isVerified: true, onboardedAt: new Date(now - 90 * DAY), createdAt: new Date(now - 120 * DAY), language: 'en',
    } });
    return prisma.profile.create({ data: {
      userId: user.id, name, role, city, country, zone, location: `${city}, ${country}`,
      bio: BIO, genres: ['Techno', 'House'], instagram: `https://instagram.com/local.${email.split('@')[0]}`,
      verifyStatus: 'VERIFIED', verifiedAt: new Date(now - 80 * DAY), verifyReviewedBy: 'local-world',
      subscriptionTier: 'YEARLY', subscriptionStartDate: new Date(now - 30 * DAY), subscriptionEndDate: new Date(now + 335 * DAY),
      requestFilter: 'EVERYONE', isDemo: true, ...extra,
    } });
  };
  const connect = (a, b) => prisma.connection.create({ data: { fromProfileId: a.id, toProfileId: b.id, type: 'CONNECTED', status: 'ACCEPTED', message: 'Hello from the local world', acceptedAt: new Date(now - 40 * DAY) } });
  const say = (a, b, text, hours) => prisma.message.create({ data: { fromProfileId: a.id, toProfileId: b.id, text, createdAt: new Date(now - hours * 36e5) } });
  const yearlyAgent = { agencyName: 'Halcyon Local', agentTier: 'AGENCY_S', agentBillingInterval: 'YEARLY', agentTierStartDate: new Date(now - 30 * DAY), agentTierEndDate: new Date(now + 335 * DAY) };
  const sweep = (handle) => `${handle}@torashoot.local`;

  // --- the layout sweep's cast
  const han = await member(sweep('han.seoa'), 'Han Seo-a', 'ARTIST', 'Seoul', {
    availableDates: [12, 13, 20, 27].map(iso),
    travelSchedule: [{ id: 'trip-1', city: 'Tokyo', country: 'Japan', zone: 'Asia', startDate: iso(18), endDate: iso(24) }],
  });
  const levent = await member(sweep('levent.oskay'), 'Levent Oskay', 'ARTIST', 'Berlin', { availableDates: [9, 10].map(iso) });
  const shin = await member(sweep('shin.woojin'), 'Shin Woo-jin', 'PROMOTER', 'Seoul', { nights: [] });
  const radio = await member(sweep('lowhum.fm'), 'Low Hum FM', 'PROMOTER', 'Lisbon', { promoterKind: 'RADIO' });
  const elliot = await member(sweep('elliot.marsh'), 'Elliot Marsh', 'AGENT', 'London', yearlyAgent);
  const jennifer = await member(sweep('jennifer.chang'), 'Jennifer Chang', 'AGENT', 'Singapore', yearlyAgent);
  const alex = await member('alex.james@torashoot.local', 'Alex James', 'ARTIST', 'London');
  const venue = await member('basement.six@torashoot.local', 'Basement Six', 'VENUE', 'Tokyo', {
    venueCapacity: 320, venueRooms: 2, venueRoomsSpec: [{ name: 'Main room', capacity: 250, equipment: [] }, { name: 'Bar', capacity: 70, equipment: [] }],
  });
  await prisma.$transaction((tx) => establishRepresentation(tx, jennifer.id, alex.id));

  // A crowd, so lists scroll and the globe has dots.
  const cities = Object.keys(PLACES); const roles = ['ARTIST', 'PROMOTER', 'VENUE', 'ARTIST', 'AGENT'];
  const crowd = [];
  for (let i = 0; i < 24; i++) crowd.push(await member(`crowd${i}@torashoot.local`, `Local ${roles[i % 5][0]}${roles[i % 5].slice(1).toLowerCase()} ${i + 1}`, roles[i % 5], cities[i % cities.length], { availableDates: [12, 20].map(iso) }));
  for (const me of [han, levent, shin, radio, elliot, jennifer]) {
    for (const [i, other] of crowd.slice(0, 8).entries()) {
      await connect(me, other);
      if (i < 5) { await say(other, me, 'Are you around in the spring? We have a Saturday open.', 30 + i); await say(me, other, 'Yes, send me the details.', 20 + i); }
    }
    for (const other of crowd.slice(8, 13)) await prisma.connection.create({ data: { fromProfileId: other.id, toProfileId: me.id, type: 'LIKE', status: 'ACCEPTED' } });
  }
  await connect(shin, han); await connect(venue, levent);

  const deal = (booker, artist, status, inDays, name) => prisma.deal.create({ data: {
    initiatorId: booker.id, venueId: booker.id, artistId: artist.id, eventName: name, venueName: 'Basement Six', city: 'Tokyo', country: 'Japan', zone: 'Asia',
    eventCapacity: 320, eventRoomsCount: 2, eventStage: 'Main room', date: day(inDays), startTime: '23:00', endTime: '05:00', currentFee: 900, currency: 'USD', status,
    ...(['ACCEPTED', 'COMPLETED'].includes(status) ? { acceptedAt: new Date(now - 60 * DAY) } : {}), ...(status === 'COMPLETED' ? { completedAt: day(inDays + 1) } : {}),
  } });
  for (const [booker, artist] of [[shin, han], [venue, levent], [radio, han]]) {
    await deal(booker, artist, 'COMPLETED', -45, 'Long Night'); await deal(booker, artist, 'ACCEPTED', 25, 'Slow Motion'); await deal(booker, artist, 'PENDING', 40, 'After Hours');
  }
  await prisma.tour.create({ data: { artistId: han.id, zone: 'Europe', country: 'Germany', startDate: day(50), endDate: day(64), minRevenue: 2000, targetCities: ['Berlin'], feeExpectation: '800', createdByProfileId: han.id } });
  for (let i = 0; i < 6; i++) await prisma.post.create({ data: { authorId: crowd[i].id, type: 'TEXT', text: `Post ${i + 1} from the local world: a line or two about last weekend.`, createdAt: new Date(now - i * DAY) } });

  // --- the journeys' cast: nothing between them but the connection
  for (const size of ['phone', 'desktop']) {
    const artist = await member(`artist.${size}@journey.local`, `Artist ${size}`, 'ARTIST', 'Berlin');
    const promoter = await member(`promoter.${size}@journey.local`, `Promoter ${size}`, 'PROMOTER', 'Tokyo');
    await connect(promoter, artist);
    await member(`traveller.${size}@journey.local`, `Traveller ${size}`, 'ARTIST', 'Lisbon');
  }

  // Money needs a full table of rates; the real provider can't be reached.
  const rates = Object.fromEntries('USD EUR GBP JPY KRW THB SGD CNY HKD TWD AUD CAD CHF SEK NOK DKK PLN CZK HUF RON TRY ILS AED SAR ZAR NGN KES EGP MAD INR IDR MYR PHP VND NZD BRL MXN ARS CLP COP PEN CRC UYU GEL UAH BGN ISK KZT LKR NPR PKR BDT'.split(' ').map((c) => [c, 1]));
  await prisma.exchangeRate.create({ data: { date: day(0), rates: { ...rates, EUR: 0.9, GBP: 0.8, JPY: 150 } } });
}

main(process.argv[2]).then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
