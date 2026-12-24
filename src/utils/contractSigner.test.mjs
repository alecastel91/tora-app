import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasViewedContract } from './contractSigner.js';

test('a view counts only for the contract that is there now', () => {
  const viewedBy = [{ profile: 'V', viewedAt: '2026-12-10T10:00:00.000Z' }];
  assert.equal(hasViewedContract({ sentAt: '2026-12-09T10:00:00.000Z', viewedBy }, 'V'), true);
  assert.equal(hasViewedContract({ sentAt: '2026-12-11T10:00:00.000Z', viewedBy }, 'V'), false);
  assert.equal(hasViewedContract({ sentAt: '2026-12-09T10:00:00.000Z', viewedBy }, 'A'), false);
  assert.equal(hasViewedContract({ viewedBy }, 'V'), true);
  assert.equal(hasViewedContract(null, 'V'), false);
});
