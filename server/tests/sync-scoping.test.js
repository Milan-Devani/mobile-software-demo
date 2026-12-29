import { mock, test } from 'node:test';
import assert from 'node:assert/strict';

const rows = new Map();
const reads = [];
const transport = {
  from(table) {
    return {
      select() {
        let shopId;
        const read = (offset, limit) => {
          const matching = (rows.get(table) || []).filter(row => !shopId || row.shop_id === shopId);
          reads.push({ table, shopId });
          return { data: structuredClone(matching.slice(offset, offset + Math.min(limit, 1000))), count: matching.length, error: null };
        };
        const query = {
          eq(_key, shop) { shopId = shop; return query; },
          order() { return query; },
          limit: async limit => read(0, limit),
          range: async (start, end) => read(start, end - start + 1),
        };
        return query;
      },
      insert() {
        return { select: async () => ({ data: null, error: { code: '23514', message: 'Fixture storage rejected the insert' } }) };
      },
    };
  },
};
mock.module('../src/config/env.js', { namedExports: { env: { NODE_ENV: 'test' } } });
mock.module('../src/config/supabase.js', {
  namedExports: { isSupabaseConfigured: () => true, getSupabase: () => transport },
});
mock.module('../src/db/seedData.js', { namedExports: { createInitialSeedData: async () => ({}) } });
assert.equal((await import('../src/config/supabase.js')).getSupabase(), transport);
const timers = mock.method(globalThis, 'setInterval', () => ({ unref() {} }));
const { db, initDb, generateNextSaleInvoiceNumber, getRawLocalDb } = await import('../src/db/db.js');
timers.mock.restore();

test('concurrent stale job and inventory reads share requests and refresh only their dependencies', async t => {
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now);
  await initDb();
  assert.equal(reads.length, 33);
  reads.length = 0;
  clock.mock.mockImplementation(() => now + 6000);
  await Promise.all([db.jobs.list(), db.jobs.list(), db.parts.list()]);
  assert.deepEqual(reads.map(read => read.table).sort(), [
    'customers', 'devices', 'parts', 'repair_estimate_items', 'repair_estimates', 'repair_jobs', 'users',
  ]);
  reads.length = 0;
  await db.jobs.list();
  assert.equal(reads.length, 0);
});

test('invoice preview uses the refreshed mirror while respecting legacy and archived numbers', async t => {
  t.mock.method(db.shops, 'getProfile', async () => ({ name: 'Fixture Shop' }));
  rows.set('sales', Array.from({ length: 1201 }, (_, index) => ({
    id: String(index), invoice_number: String(index + 1),
  })));
  rows.set('invoices', Array.from({ length: 1202 }, (_, index) => ({
    id: String(index), invoice_number: `INV-2026-${index + 1}`,
  })));
  rows.set('recycle_bin', [{ id: 'archive', entity_type: 'sale', data: { sale: { invoice_number: '#1300' } } }]);
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now);
  await initDb();
  reads.length = 0;
  assert.equal((await generateNextSaleInvoiceNumber({ preview: true })).seqNumber, 1301);
  assert.equal(reads.length, 0);
  clock.mock.mockImplementation(() => now + 3000);
  assert.equal((await generateNextSaleInvoiceNumber({ preview: true })).seqNumber, 1301);
  assert.equal(reads.length, 7);
  assert.ok(reads.every(read => ['sales', 'invoices', 'recycle_bin'].includes(read.table)));
});

test('a rejected part insert never appears in the mirror or returns a successful record', async () => {
  rows.set('parts', []);
  await initDb();
  await assert.rejects(db.parts.create({ name: 'Rejected fixture part', selling_price: 10 }), {
    code: 'DATABASE_WRITE_UNCONFIRMED',
    statusCode: 503,
  });
  assert.equal((await db.parts.list({ search: 'Rejected fixture part' })).total, 0);
});

test('shop expense pages read past the storage page cap without including another shop', async () => {
  rows.set('shops', [{ id: 'shop-one' }]);
  rows.set('sales', []);
  rows.set('expense_entries', [
    ...Array.from({ length: 1101 }, (_, index) => ({
      id: `manual-${index}`, shop_id: 'shop-one', entry_type: 'GIVE', amount: 1, entry_date: '2026-01-01T10:00:00Z',
    })),
    { id: 'other-shop', shop_id: 'shop-two', entry_type: 'GIVE', amount: 250 },
  ]);
  await initDb();
  reads.length = 0;
  const [left, right] = await Promise.all([
    db.expenseEntries.listUnified('shop-one', { all: true }),
    db.expenseEntries.listUnified('shop-one', { all: true }),
  ]);
  assert.deepEqual(left, right);
  assert.equal(left.filtered_summary.total_give, 1101);
  assert.equal(left.entries.length, 1101);
  assert.ok(left.entries.every(row => row.shop_id === 'shop-one'));
  assert.equal(reads.filter(read => read.shopId === 'shop-one').length, 2);
  assert.ok(getRawLocalDb().expense_entries.some(row => row.id === 'other-shop'));
});
