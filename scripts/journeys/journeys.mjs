// The main things a member does, from first visit to a signed contract. Each
// journey signs in as its own accounts (scripts/local-world/seed.cjs), so they
// run at the same time. What matters is checked after a reload or on the other
// member's screen: saved on the server, not just shown.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { API_KEY, API_URL, BACKEND, PASSWORD, dbUrl } from '../local-world/env.mjs';

const later = (days) => { const d = new Date(Date.now() + days * 864e5); return d.toISOString().slice(0, 10); };
// The bar on the phone, the side menu on the desktop.
const go = (page, tab) => page.tap({ text: tab, css: '.tab-item' });

async function testPdf(outDir) {
  const { PDFDocument } = createRequire(path.join(BACKEND, 'package.json'))('pdf-lib');
  const doc = await PDFDocument.create();
  doc.addPage([420, 595]).drawText('Performance agreement (local test)', { x: 40, y: 520, size: 14 });
  const file = path.join(outDir, 'Performance agreement.pdf');
  fs.writeFileSync(file, await doc.save());
  return file;
}

async function testFlyer(outDir, size) {
  const sharp = createRequire(path.join(BACKEND, 'package.json'))('sharp');
  const file = path.join(outDir, `flyer-${size}.png`);
  await sharp({ create: { width: 800, height: 1000, channels: 3, background: '#FF3366' } }).png().toFile(file);
  return file;
}

/** The night of this event was two days ago. */
async function letTheShowPass(eventName, artistName) {
  const { Client } = createRequire(path.join(BACKEND, 'package.json'))('pg');
  const db = new Client({ connectionString: dbUrl('tora') }); await db.connect();
  const { rowCount } = await db.query("update deals set date = current_date - 2 where event_name = $1 and artist_id = (select id from profiles where name = $2)", [eventName, artistName]);
  await db.end();
  if (rowCount !== 1) throw new Error(`moved ${rowCount} bookings to the past, not 1`);
}

export const JOURNEYS = {
  /** Invitation link → account → profile edited (a typed genre, a night with its flyer) → out → wrong password → in. */
  async join({ open, size, outDir }) {
    const email = `new.${size}@journey.local`; const code = `TORA-NEW-${size.toUpperCase()}`; const password = 'Journey1234';
    // What the website's admin page does when an application is approved.
    const invited = await fetch(`${API_URL}/invitations/create`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': API_KEY },
      body: JSON.stringify({ code, email, couponPackage: 'STANDARD', firstName: 'New', lastName: 'Member', profileName: `New ${size}`, role: 'Artist', zone: 'Europe', country: 'Germany', city: 'Berlin', genres: 'Techno', accessLevel: 'FULL' }),
    });
    if (invited.status !== 201) throw new Error(`invitation: ${invited.status} ${await invited.text()}`);

    const page = await open('new');
    await page.open(`/?code=${code}`);
    await page.see({ text: 'Welcome, New!', css: '.invitation-success' }, { partial: true });
    await page.fill('input[name=password]', password); await page.fill('input[name=confirmPassword]', password);
    await page.tap('Create account');
    await page.tap('Skip'); // the welcome slides
    await openOwnProfile(page);
    await page.tap({ text: 'Edit profile', css: 'button' });
    await page.fill('textarea', 'Edited by the journey', { nth: 0 });
    // Genres from outside the list alone: said there, and Save waits.
    await page.fill('input[placeholder^="Other genre"]', 'Gqom');
    await page.tap({ text: '+ Add', css: 'button' });
    await page.tap({ text: 'Techno', css: 'button' });
    await page.see('Select at least one genre from the list');
    await page.see({ text: 'Save changes', css: 'button:disabled' });
    await page.shot('edit-genre-rule');
    await page.tap({ text: 'Ambient', css: 'button' });
    await page.gone('Select at least one genre from the list');
    await page.fill('input[placeholder^="Other genre"]', 'dnb, acid h');
    await page.tap({ text: '+ Acid House', css: 'button' });
    await page.tap({ text: 'Add highlight', css: 'button' }, { partial: true });
    const night = '[data-edit-section="highlights"]';
    await page.fill('input[placeholder^="Venue"]', 'Flyer Club', { within: night });
    await page.fill('input[placeholder="City"], input[placeholder^="Search"], input[placeholder^="Type"]', 'Berlin', { within: night });
    await page.tap('Berlin, Germany', { within: night });
    await page.fill('input[inputmode=numeric]', '2024', { within: night });
    await page.upload(`${night} input[type=file]`, await testFlyer(outDir, size));
    await page.see({ css: 'button[aria-label="Remove the flyer"]' });
    await page.shot('edit-flyer');
    await page.tap('Save changes');
    await page.gone({ css: 'textarea' }); // the button says "Saving…" first: only leaving the editor means saved
    await page.open();
    await openOwnProfile(page);
    await page.see('Edited by the journey'); await page.see('Ambient');
    await page.see('Acid House'); await page.see('Drum & Bass');
    await page.tap({ text: 'Flyer: Flyer Club', css: 'button' });
    await page.see('Flyer Club · Berlin · 2024');
    await page.shot('flyer-open');
    await page.tap({ css: '.modal-close' });
    await page.shot('profile-flyer');

    await page.tap({ text: 'Settings', css: 'button' });
    await page.tap('Sign out');
    await page.fill('input[name=email]', email); await page.fill('input[name=password]', 'not the password');
    page.allow('401 /auth/login');
    await page.tap({ text: 'Log in', css: 'button' });
    await page.see('Incorrect email or password.');
    await page.fill('input[name=password]', password);
    await page.tap({ text: 'Log in', css: 'button' });
    await page.see({ text: 'News', css: '.tab-item' });
  },

  /** Open two dates, close one, add a trip; all there after a reload. The trip changed and deleted from Los Angeles. */
  async calendar({ open, size }) {
    const page = await open('traveller');
    await page.signIn(`traveller.${size}@journey.local`, PASSWORD);
    const toCalendar = async () => {
      await go(page, 'Tour'); await page.tap({ text: 'Calendar', css: 'button' });
      await page.see({ css: '.calendar-nav-btn' });
    };
    const next = { css: '.calendar-nav-btn', text: 'Next' };
    const day = (n, open_) => ({ css: `.calendar-day[data-day="${n}"][data-month="${month}"]${open_ ? '.available' : ''}` });
    const today = new Date(); const month = (today.getMonth() + 1) % 12; // next month: every day is ahead
    await toCalendar(); await page.tap(next);
    // On a slow connection, and leaving at once: taps still waiting are not lost.
    await page.slow(1500);
    for (const n of [10, 11, 12]) { await page.tap(day(n)); await page.see(day(n, true)); }
    await page.tap(day(11)); await page.gone(day(11, true));
    await page.open(); await page.slow(0); await toCalendar(); await page.tap(next);
    await page.see(day(12, true)); await page.see(day(10, true)); await page.gone(day(11, true));

    // Closed and opened again while taps still wait: the last tap decides.
    await page.slow(1500);
    await page.tap(day(14)); await page.see(day(14, true)); await page.tap(day(14)); await page.gone(day(14, true));
    await page.tap({ text: 'Matches', css: 'button' }); await page.gone({ css: '.calendar-nav-btn' });
    await page.tap({ text: 'Calendar', css: 'button' }); await page.tap(next);
    await page.tap(day(14)); await page.see(day(14, true));
    await new Promise((r) => { setTimeout(r, 8000); }); // all of them answered
    await page.slow(0); await page.open(); await toCalendar(); await page.tap(next);
    await page.see(day(14, true)); await page.see(day(10, true));

    await page.tap({ text: 'Add schedule', css: 'button' });
    await page.fill('.schedule-form select', 'Asia', { nth: 0 });
    await page.fill('.schedule-form select', 'Japan', { nth: 1 });
    await page.fill('.schedule-form select', 'Osaka', { nth: 2 });
    await page.fill('.schedule-form input[type=date]', later(70), { nth: 0 });
    await page.fill('.schedule-form input[type=date]', later(75), { nth: 1 });
    await page.tap('Save schedule');
    await page.gone({ css: '.schedule-form' });

    await page.open(); await toCalendar();
    await page.see({ text: 'Osaka' }, { partial: true });
    await page.tap(next); await page.see(day(10, true)); await page.gone(day(11, true));

    // West of UTC a trip keeps its days: read, changed and deleted there.
    await page.zone('America/Los_Angeles'); await page.open(); await toCalendar();
    await page.see({ text: `${later(70)} - ${later(75)}` }, { partial: true });
    await page.tap({ css: '.icon-btn-edit' });
    await page.fill('.schedule-form input[type=date]', later(77), { nth: 1 });
    await page.tap('Update schedule'); await page.gone({ css: '.schedule-form' });
    await page.open(); await toCalendar();
    await page.see({ text: `${later(70)} - ${later(77)}` }, { partial: true });
    await page.tap({ css: '.icon-btn-delete' }); await page.tap({ text: 'Delete', css: '.btn-danger' });
    await page.gone({ text: 'Osaka' }, { partial: true });
    await page.open(); await toCalendar(); await page.see({ text: 'Add schedule', css: 'button' });
    await page.gone({ text: 'Osaka' }, { partial: true });
  },

  /** Search → offer → accepted → contract sent signed → countersigned → chat → played → payment still open. */
  async booking({ open, size, outDir }) {
    const [promoter, artist] = [await open('promoter'), await open('artist')];
    await Promise.all([promoter.signIn(`promoter.${size}@journey.local`, PASSWORD), artist.signIn(`artist.${size}@journey.local`, PASSWORD)]);

    await go(promoter, 'Search'); await promoter.tap({ text: 'List', css: 'button' });
    await promoter.tap({ text: `Artist ${size}`, css: '.photo-card-open, .d3-sr-hit' });
    if (size === 'desktop') await promoter.tap('Open profile');
    await promoter.tap({ text: 'Make an offer', css: 'button' });
    await promoter.fill('.make-offer-modal input[type=text]', 'Journey night', { nth: 0 });
    await promoter.fill('[data-field=venueName] input', 'Basement Local');
    await promoter.fill('[data-field=city] input', 'Osaka');
    await promoter.tap({ text: 'Osaka, Japan', css: '[data-field=city] button' });
    await promoter.fill('.make-offer-modal input[name=date]', later(80));
    await promoter.fill('input[name=fee]', '1500');
    await promoter.fill('input[name=eventCapacity]', 300); await promoter.fill('input[name=eventRoomsCount]', 2); await promoter.fill('input[name=eventStage]', 'Main room');
    await promoter.tap('Send offer'); await promoter.gone({ css: '.make-offer-modal' });

    await openChat(artist, `Promoter ${size}`);
    await artist.tap({ text: 'View details', css: 'button' });
    await artist.see('Journey night'); await artist.see('1500 USD');
    // A counter-offer sent and taken back: the promoter's offer stands again, as it was.
    await artist.tap({ text: 'Review', css: 'button' });
    await artist.fill('.review-modal input[inputmode=decimal]', '1800');
    await artist.tap({ text: 'Send Counter-Offer', css: 'button' });
    await artist.open(); await go(artist, 'Bookings'); await artist.tap('Journey night', { partial: true });
    await artist.tap({ text: 'Withdraw counter-offer', css: 'button' });
    await artist.shot('withdraw-counter');
    await artist.tap({ text: 'Withdraw', css: 'button.flex-1' });
    await artist.see({ text: 'Accept', css: 'button' });
    await artist.shot('counter-withdrawn');
    await openChat(promoter, `Artist ${size}`); await promoter.see(`Artist ${size} withdrew the counter-offer`);
    await promoter.shot('counter-withdrawn');
    await promoter.open();
    await artist.open(); await openChat(artist, `Promoter ${size}`); await artist.tap({ text: 'View details', css: 'button' });
    await artist.see('1500 USD');
    await artist.tap({ text: 'Accept', css: 'button' });
    await artist.tap({ text: 'Send contract', css: 'button' });
    await artist.upload('.modal-content input[type=file]', await testPdf(outDir));
    await artist.tap({ text: 'Continue to sign', css: 'button' });
    await sign(artist, 'Artist Local', 'Sign & Send Contract');
    await artist.see('Contract sent and signed successfully!'); await artist.tap({ text: 'OK', css: 'button' });

    await openChat(promoter, `Artist ${size}`);
    await promoter.tap({ text: '✓ Sign', css: 'button' });
    await promoter.tap('Open contract (PDF)'); // must be opened before it can be signed
    await promoter.see({ css: 'canvas.react-pdf__Page__canvas' });
    await promoter.tap({ text: 'Close', css: 'button' });
    await sign(promoter, 'Promoter Local', 'Sign Contract');
    await promoter.see('Contract signed successfully!'); await promoter.tap({ text: 'OK', css: 'button' });

    // Both on the chat: what one writes shows on the other's screen by itself.
    for (const [from, to, text] of [[promoter, artist, 'See you in Osaka'], [artist, promoter, 'Looking forward to it']]) {
      await from.fill('.chat-input', text); await from.tap({ css: '.send-btn' });
      await to.see(text);
    }
    await artist.open(); await go(artist, 'Bookings');
    await artist.see('Journey night', { partial: true });

    await letTheShowPass('Journey night', `Artist ${size}`);
    const openPast = async (page) => {
      await page.open(); await go(page, 'Bookings');
      await page.tap({ text: 'Past', css: 'button' }, { partial: true }); await page.tap('Journey night', { partial: true });
    };
    await openPast(artist);
    await artist.tap({ text: 'Mark as completed', css: 'button' });
    await artist.gone({ text: 'Mark as completed', css: 'button' });
    await openPast(promoter);
    await promoter.see({ text: 'Update Payment', css: 'button' }, { partial: true });
    await Promise.all([artist.shot('completed'), promoter.shot('completed')]);
  },
};

async function openOwnProfile(page) { await page.tap({ css: '.tab-item' }); await page.see({ text: 'Edit profile', css: 'button' }); }
async function openChat(page, name) { await go(page, 'Messages'); await page.tap(name); await page.see({ css: '.chat-input' }); }
async function sign(page, name, button) {
  await page.fill('#fullName', name);
  await page.draw('.modal-content canvas');
  await page.tap({ css: '.modal-content input[type=checkbox]' });
  await page.tap({ text: button, css: 'button[type=submit]' }, { partial: true });
}
