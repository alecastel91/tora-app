import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lastOfferIsOurs, offerSeen, bookingStatusLine, canMarkPayment, wasAgreed } from './bookingStatus.js';

const t = (key, vars = {}) => `${key}|${Object.entries(vars).map(([k, v]) => `${k}=${v}`).join(',')}`;
const artist = { id: 'A', role: 'ARTIST' };
const booker = { id: 'V', role: 'VENUE' };
const base = { artistId: 'A', venueId: 'V', artist: { id: 'A', name: 'Lucio' }, venue: { id: 'V', name: 'CIRCUIT' }, initiator: { id: 'V' }, currency: 'EUR', currentFee: 800 };

test('incoming offer: artist must answer, booker waits', () => {
  const deal = { ...base, status: 'PENDING', offerHistory: [{ offeredBy: 'V', fee: 800 }] };
  assert.deepEqual(bookingStatusLine(deal, artist, t), { text: 'bookings.line.offerToAnswer|name=CIRCUIT', mine: true, key: 'offerToAnswer' });
  assert.deepEqual(bookingStatusLine(deal, booker, t), { text: 'bookings.line.waitingAnswer|name=Lucio', mine: false, key: 'waitingAnswer' });
});

test('counter offer from the artist side flips the turn', () => {
  const deal = { ...base, status: 'NEGOTIATING', offerHistory: [{ offeredBy: 'V', fee: 800 }, { offeredBy: 'A', fee: 900 }] };
  assert.equal(bookingStatusLine(deal, booker, t).text, 'bookings.line.counterToAnswer|name=Lucio');
  assert.equal(bookingStatusLine(deal, artist, t).mine, false);
});

test('an artist on an agent-led deal has no move of their own', () => {
  assert.equal(bookingStatusLine({ ...base, status: 'ACCEPTED', bookedArtistId: base.artistId }, { ...artist, role: 'ARTIST' }, t), null);
});

test('accepted: contract to send, then to sign by the receiver', () => {
  const noContract = { ...base, status: 'ACCEPTED' };
  assert.equal(bookingStatusLine(noContract, artist, t).text, 'bookings.line.sendContract|name=CIRCUIT');
  assert.equal(bookingStatusLine(noContract, booker, t).text, 'bookings.line.waitingContract|name=Lucio');
  const sent = { ...base, status: 'ACCEPTED', contract: { status: 'SENT', sentBy: 'A' } };
  assert.equal(bookingStatusLine(sent, booker, t).text, 'bookings.line.signContract|name=Lucio');
  assert.equal(bookingStatusLine(sent, artist, t).text, 'bookings.line.waitingSignature|name=CIRCUIT');
  const venueSigned = { ...base, status: 'ACCEPTED', contract: { status: 'VENUE_SIGNED', sentBy: 'V' } };
  assert.equal(bookingStatusLine(venueSigned, artist, t).mine, true);
});

test('payment: marked deposit asks the artist to confirm, booker waits', () => {
  const deal = { ...base, status: 'ACCEPTED', contract: { status: 'FULLY_SIGNED' },
    payment: { depositHistory: [{ amount: 200, confirmedAt: null }], currency: 'EUR' } };
  assert.deepEqual(bookingStatusLine(deal, artist, t), { text: 'bookings.line.confirmPayment|name=CIRCUIT,amount=200 EUR', mine: true, key: 'confirmPayment' });
  assert.deepEqual(bookingStatusLine(deal, booker, t), { text: 'bookings.line.waitingConfirm|name=Lucio,amount=200 EUR', mine: false, key: 'waitingConfirm' });
});

test('payment: nothing marked yet → booker must send; docs ask the artist', () => {
  const deal = { ...base, status: 'ACCEPTED', contract: { status: 'FULLY_SIGNED' } };
  assert.equal(bookingStatusLine(deal, booker, t).text, 'bookings.line.sendPayment|name=Lucio');
  assert.equal(bookingStatusLine(deal, artist, t).text, 'bookings.line.waitingPayment|name=CIRCUIT');
  assert.equal(bookingStatusLine(deal, artist, t, { hasPendingDocs: true }).text, 'bookings.line.shareDocs|name=CIRCUIT');
});

test('cancelled booking with an unconfirmed deposit asks the artist to resolve it', () => {
  const deal = { ...base, status: 'CANCELLED', payment: { depositHistory: [{ amount: 200, confirmedAt: null }], currency: 'EUR' } };
  assert.equal(bookingStatusLine(deal, artist, t).text, 'bookings.line.settle|name=CIRCUIT,amount=200 EUR');
  assert.equal(bookingStatusLine(deal, booker, t), null);
  assert.equal(bookingStatusLine({ ...base, status: 'DECLINED' }, artist, t), null);
});

test('parity with the backend: deposit marked at ARTIST_SIGNED asks the artist to confirm', () => {
  const deal = { ...base, status: 'ACCEPTED', contract: { status: 'ARTIST_SIGNED', sentBy: 'A' },
    payment: { depositHistory: [{ amount: 200, confirmedAt: null }], currency: 'EUR' } };
  assert.equal(bookingStatusLine(deal, artist, t).text, 'bookings.line.confirmPayment|name=CIRCUIT,amount=200 EUR');
  assert.equal(bookingStatusLine(deal, booker, t).mine, false);
});

test('SENT without sentBy counts as sent by the artist side', () => {
  const deal = { ...base, status: 'ACCEPTED', contract: { status: 'SENT' } };
  assert.equal(bookingStatusLine(deal, booker, t).text, 'bookings.line.signContract|name=Lucio');
});

test('cancelled booking with confirmed but unsettled money asks the artist to resolve it', () => {
  const deal = { ...base, status: 'CANCELLED', payment: { depositHistory: [{ amount: 200, confirmedAt: '2026-10-01' }], currency: 'EUR' } };
  assert.equal(bookingStatusLine(deal, artist, t).text, 'bookings.line.resolve|name=CIRCUIT');
  assert.equal(bookingStatusLine({ ...deal, payment: { ...deal.payment, settlement: { outcome: 'settled' } } }, artist, t), null);
});

test('an agent gets no line on a deal they do not lead', () => {
  const agent = { id: 'G', role: 'AGENT', representingArtists: [{ profileId: 'A' }] };
  const direct = { ...base, status: 'ACCEPTED', contract: { status: 'FULLY_SIGNED' } }; // artist-direct, no bookedArtistId
  assert.equal(bookingStatusLine(direct, agent, t), null);
  const led = { ...direct, bookedArtistId: 'A', agentId: 'G' };
  assert.equal(bookingStatusLine(led, agent, t).text, 'bookings.line.waitingPayment|name=CIRCUIT');
});

test('an amount awaiting confirmation is rounded and grouped, never a float tail', () => {
  const deal = { ...base, status: 'ACCEPTED', contract: { status: 'FULLY_SIGNED' }, currentFee: 5000,
    payment: { depositHistory: [{ amount: 200.1, confirmedAt: null }, { amount: 0.1, confirmedAt: null }, { amount: 1000, confirmedAt: null }], currency: 'EUR' } };
  assert.equal(bookingStatusLine(deal, artist, t).text, `bookings.line.confirmPayment|name=CIRCUIT,amount=${(1200.2).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 3 })} EUR`);
});

test('a counter reads as a counter from a list that carries only the newest entry', () => {
  const deal = { ...base, status: 'NEGOTIATING', offerHistory: [{ offeredBy: 'A', fee: 900 }] };
  assert.equal(bookingStatusLine(deal, booker, t).key, 'counterToAnswer');
  assert.equal(bookingStatusLine(deal, artist, t).key, 'waitingCounter');
});

test('completed: only an open payment still asks', () => {
  const done = { ...base, status: 'COMPLETED', contract: { status: 'FULLY_SIGNED' } };
  assert.equal(bookingStatusLine(done, booker, t).key, 'sendPayment');
  assert.equal(bookingStatusLine(done, booker, t).mine, true);
  assert.equal(bookingStatusLine(done, artist, t, { hasPendingDocs: true }).key, 'waitingPayment');
  const marked = { ...done, payment: { depositHistory: [{ amount: 200, confirmedAt: null }], currency: 'EUR' } };
  assert.equal(bookingStatusLine(marked, artist, t).key, 'confirmPayment');
  assert.equal(bookingStatusLine(marked, booker, t).key, 'waitingConfirm');
  const paid = { ...done, payment: { depositHistory: [{ amount: 800, confirmedAt: '2026-12-01' }], currency: 'EUR' } };
  const settled = { ...done, payment: { settlement: { outcome: 'waived' } } };
  for (const deal of [paid, settled]) {
    assert.deepEqual([bookingStatusLine(deal, booker, t).key, bookingStatusLine(deal, booker, t).mine], ['completed', false]);
    assert.equal(bookingStatusLine(deal, artist, t).key, 'completed');
  }
});

test('completed before the contract was settled: the fee is still owed, a sent contract still signable', () => {
  const noContract = { ...base, status: 'COMPLETED', contract: {} };
  assert.equal(bookingStatusLine(noContract, booker, t).key, 'sendPayment');
  assert.equal(bookingStatusLine(noContract, artist, t).key, 'waitingPayment');
  assert.equal(canMarkPayment(noContract), true);
  assert.equal(canMarkPayment({ ...noContract, status: 'ACCEPTED' }), false);
  const sent = { ...base, status: 'COMPLETED', contract: { status: 'SENT', sentBy: base.venueId } };
  assert.equal(bookingStatusLine(sent, artist, t).key, 'signContract');
  assert.equal(bookingStatusLine(sent, booker, t).key, 'sendPayment');
});

test('an offer its tagged venue turned down was never agreed; a cancelled booking was', () => {
  const declined = { ...base, status: 'CANCELLED', eventVenueStatus: 'DECLINED', acceptedAt: null, cancelledById: null };
  assert.equal(wasAgreed(declined), false);
  assert.equal(wasAgreed({ ...declined, acceptedAt: '2026-12-01' }), true);
  assert.equal(wasAgreed({ ...declined, eventVenueStatus: 'APPROVED', cancelledById: 'x' }), true);
  assert.equal(wasAgreed({ ...base, status: 'PENDING' }), false);
});

test('the counter of an agent who left still belongs to the artist side', () => {
  const deal = { ...base, status: 'NEGOTIATING', bookedArtistId: null, agentId: null, offerHistory: [{ offeredBy: 'V', fee: 800 }, { offeredBy: 'EX', fee: 900 }] };
  assert.equal(lastOfferIsOurs(deal, artist), true);
  assert.equal(lastOfferIsOurs(deal, booker), false);
  assert.equal(bookingStatusLine(deal, artist, t).mine, false);
});

test('without a history the first offer is the initiator\'s', () => {
  const deal = { ...base, status: 'PENDING', offerHistory: [], initiatorId: 'V' };
  assert.equal(lastOfferIsOurs(deal, artist), false);
  assert.equal(lastOfferIsOurs(deal, booker), true);
});

test('the offer on screen is named by its newest entry, and only when the screen has the history', () => {
  assert.equal(offerSeen({ id: 'd', offerHistory: [{ createdAt: 'a' }, { createdAt: 'b' }] }), 'b');
  assert.equal(offerSeen({ id: 'd', offerHistory: [] }), 'first');
  assert.equal(offerSeen({ id: 'd', offerHistory: [{ fee: 1 }] }), 'first');
  // A chat card's deal has no history, and a deal that failed to load has no id: not checked.
  for (const deal of [{ id: 'd' }, { offerHistory: [] }, null]) assert.equal(offerSeen(deal), undefined);
});
