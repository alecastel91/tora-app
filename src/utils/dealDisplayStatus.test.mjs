import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getDealDisplayStatus } from './dealDisplayStatus.js';

const accepted = { status: 'ACCEPTED', currentFee: 500, payment: { currency: 'EUR' } };
const docs = { sharedDocuments: { technicalRider: { documentId: 'd1' } } };

test('documents seeded at acceptance do not read as DOCS SHARED before the contract', () => {
  assert.equal(getDealDisplayStatus({ ...accepted, ...docs }), 'ACCEPTED');
  assert.equal(getDealDisplayStatus({ ...accepted, ...docs, contract: { status: 'SENT' } }), 'ACCEPTED');
});

test('docs count once the contract is fully signed or skipped', () => {
  assert.equal(getDealDisplayStatus({ ...accepted, ...docs, contract: { status: 'FULLY_SIGNED' } }), 'DOCS SHARED');
  assert.equal(getDealDisplayStatus({ ...accepted, ...docs, contract: { skipped: true } }), 'DOCS SHARED');
  assert.equal(getDealDisplayStatus({ ...accepted, contract: { status: 'FULLY_SIGNED' } }), 'CONTRACT SIGNED');
  assert.equal(getDealDisplayStatus({ ...accepted, contract: { skipped: true } }), 'ACCEPTED');
});

test('confirmed full payment reads PAID; end states and pre-acceptance pass through', () => {
  assert.equal(getDealDisplayStatus({ ...accepted, payment: { currency: 'EUR', depositHistory: [{ amount: 300.1, confirmedAt: 'x' }, { amount: 199.9, confirmedAt: 'x' }] } }), 'PAID');
  for (const s of ['PENDING', 'NEGOTIATING', 'DECLINED', 'CANCELLED', 'COMPLETED']) assert.equal(getDealDisplayStatus({ status: s }), s);
});
