// Runs the journeys on the local test world and says plainly whether they all
// passed: exit 0 only when every one did.
//   npm run journeys                      all, phone and desktop
//   npm run journeys -- booking phone     only these
import fs from 'node:fs';
import path from 'node:path';
import { DATA } from '../local-world/env.mjs';
import { JOURNEYS } from './journeys.mjs';
import { SIZES, openPage } from './page.mjs';

if (!process.env.TORA_LOCAL_WORLD) { console.error('Run it with: npm run journeys'); process.exit(2); }
const words = process.argv.slice(2);
const unknown = words.filter((w) => !JOURNEYS[w] && !SIZES[w]);
if (unknown.length) { console.error(`unknown: ${unknown.join(', ')} (journeys: ${Object.keys(JOURNEYS).join(', ')}; sizes: ${Object.keys(SIZES).join(', ')})`); process.exit(2); }
const pick = (all) => { const named = all.filter((x) => words.includes(x)); return named.length ? named : all; };

const outDir = path.join(DATA, 'journeys');
fs.rmSync(outDir, { recursive: true, force: true }); fs.mkdirSync(outDir, { recursive: true });

async function run(journey, size) {
  const started = Date.now(); const pages = []; const problems = [];
  const open = async (name) => { const page = await openPage(`${journey}-${size}-${name}`, size, outDir); pages.push(page); return page; };
  try { await JOURNEYS[journey]({ open, size, outDir }); } catch (e) {
    problems.push(e.message);
    for (const page of pages) problems.push(`picture (and .log): ${await page.failed().catch(() => 'none')}`);
  }
  problems.push(...new Set(pages.flatMap((p) => p.troubles.map((x) => `${p.name}: ${x}`))));
  pages.forEach((p) => p.close());
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${journey} ${size} (${Math.round((Date.now() - started) / 1000)} s)${problems.map((p) => `\n       ${p}`).join('')}`);
  return !problems.length;
}
const results = await Promise.all(pick(Object.keys(SIZES)).flatMap((size) => pick(Object.keys(JOURNEYS)).map((journey) => run(journey, size))));
const failed = results.filter((ok) => !ok).length;
console.log(`journeys: ${results.length - failed} ok, ${failed} FAIL`);
process.exit(results.length && !failed ? 0 : 1);
