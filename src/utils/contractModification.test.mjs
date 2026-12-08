import test from 'node:test';
import assert from 'node:assert/strict';
import { readContractModification } from './contractModification.js';

test('contract modification requests, new and legacy', () => {
  assert.deepEqual(readContractModification({ text: 'Move to 10pm', data: { kind: 'contractModification' } }), { text: 'Move to 10pm', isMod: true });
  assert.deepEqual(readContractModification({ text: 'Contract Modification Request: Move to 10pm' }), { text: 'Move to 10pm', isMod: true });
  assert.deepEqual(readContractModification({ text: 'hello' }), { text: 'hello', isMod: false });
  assert.deepEqual(readContractModification({ text: null }), { text: '', isMod: false });
});
