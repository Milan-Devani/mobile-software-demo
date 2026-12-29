import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reserveDocumentSequence } from '../src/utils/documentNumbers.js';

function storage(existing = []) {
  const slots = new Map(existing.map(key => [key, {}]));
  return { slots, from(table) {
    assert.equal(table, 'settings');
    return { insert(row) { return { async select() {
      await Promise.resolve();
      if (slots.has(row.key)) return { data: null, error: { code: '23505' } };
      slots.set(row.key, structuredClone(row));
      return { data: [{ key: row.key }], error: null };
    } }; } };
  } };
}

test('independent workers reserve distinct durable invoice slots without shared process state', async () => {
  const database = storage();
  const numbers = await Promise.all(Array.from({ length: 24 }, () =>
    reserveDocumentSequence(database, 'invoice', 2026, 1)));
  assert.equal(new Set(numbers).size, 24);
  assert.equal(database.slots.size, 24);
  assert.equal(await reserveDocumentSequence(database, 'invoice', 2026, 1), 25);
});

test('reservations remain independent by year and document type', async () => {
  const database = storage(['document-number:invoice:2026:100']);
  assert.equal(await reserveDocumentSequence(database, 'invoice', 2026, 100), 101);
  assert.equal(await reserveDocumentSequence(database, 'invoice', 2027, 100), 100);
  assert.equal(await reserveDocumentSequence(database, 'job', 2026, 100), 100);
});

test('an unavailable reservation store fails instead of issuing an unreserved number', async () => {
  const database = { from: () => ({ insert: () => ({ select: async () => ({ data: null, error: { code: '503' } }) }) }) };
  await assert.rejects(reserveDocumentSequence(database, 'invoice', 2026, 1), /storage is unavailable/);
});

test('reservation collision retries are bounded and local fixtures need no database', async () => {
  const existing = Array.from({ length: 100 }, (_, index) => `document-number:job:2026:${index + 1}`);
  await assert.rejects(reserveDocumentSequence(storage(existing), 'job', 2026, 1), /could not be reserved/);
  assert.equal(await reserveDocumentSequence(null, 'job', 2026, 7), 7);
});
