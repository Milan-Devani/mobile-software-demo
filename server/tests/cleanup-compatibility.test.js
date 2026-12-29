import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { safeErrorDetails, developmentLog } from '../src/utils/operationalLog.js';
import { errorHandler, AppError } from '../src/middleware/errorHandler.js';

let configured = false;
let reply = { data: null, error: null };
let reject = false;
const lookups = [];
const transport = {
  from(table) {
    assert.equal(table, 'vendor_transactions');
    return { select(columns) {
      assert.equal(columns, '*');
      return { eq(key, value) {
        lookups.push({ key, value });
        return { async maybeSingle() {
          if (reject) throw new Error('fixture offline');
          return reply;
        } };
      } };
    } };
  },
};
mock.module('../src/config/supabase.js', {
  namedExports: { isSupabaseConfigured: () => configured, getSupabase: () => transport },
});
const { setupVendorRepo } = await import('../src/db/vendorRepo.js');

test('active vendor transaction lookup preserves raw rows, ID matching and local fallback', async () => {
  const local = { id: 'local-id', vendor_id: 'vendor-1', txn_number: 'TXN-0001', amount: 45 };
  const db = { vendor_transactions: [local] };
  const { vendorDbMethods: repo } = setupVendorRepo(() => db, () => {});
  assert.deepEqual(await repo.vendor_transactions.findById('local-id'), local);
  assert.equal(await repo.vendor_transactions.findById('TXN-0001'), null);
  assert.equal(await repo.vendor_transactions.findById(undefined), null);
  configured = true;
  const remote = { id: 'remote-id', vendor_id: 'vendor-2', amount: 80 };
  reply = { data: remote, error: null };
  assert.deepEqual(await repo.vendor_transactions.findById('remote-id'), remote);
  assert.deepEqual(lookups.at(-1), { key: 'id', value: 'remote-id' });
  reply = { data: null, error: null };
  assert.equal(await repo.vendor_transactions.findById('missing'), null);
  assert.deepEqual(await repo.vendor_transactions.findById('local-id'), local);
  reply = { data: null, error: { code: '08006' } };
  assert.deepEqual(await repo.vendor_transactions.findById('local-id'), local);
  reject = true;
  assert.deepEqual(await repo.vendor_transactions.findById('local-id'), local);
  configured = false;
});

test('operational metadata excludes customer data, tokens, URLs and provider responses', () => {
  const secret = 'private@example.test token-secret https://host.test/?token=secret';
  const error = Object.assign(new Error(secret), {
    code: 'ECONNRESET', response: { status: 503, data: { secret } }, customer: secret,
  });
  assert.deepEqual(safeErrorDetails(error), { name: 'Error', code: 'ECONNRESET', status: 503 });
  assert.deepEqual(safeErrorDetails({ name: secret, code: secret, status: secret }), {});
  assert.deepEqual(safeErrorDetails({ get name() { throw new Error(secret); } }), {});
  assert.equal(JSON.stringify(safeErrorDetails(error)).includes('secret'), false);
});

test('routine logging is available only in development', t => {
  const original = process.env.NODE_ENV;
  t.after(() => { if (original === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = original; });
  const log = t.mock.method(console, 'debug', () => {});
  process.env.NODE_ENV = 'production';
  developmentLog('fixture event');
  assert.equal(log.mock.callCount(), 0);
  process.env.NODE_ENV = 'development';
  developmentLog('fixture event');
  assert.deepEqual(log.mock.calls[0].arguments, ['fixture event']);
});

test('Express error handler keeps four arguments, response semantics and safe console diagnostics', t => {
  assert.equal(errorHandler.length, 4);
  const log = t.mock.method(console, 'error', () => {});
  const error = new AppError('Fixture validation message', 422, 'INVALID_INPUT', ['field']);
  const response = { status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; } };
  errorHandler(error, { method: 'POST', route: { path: '/jobs/:id' }, originalUrl: '/jobs/secret?token=private' }, response, () => {});
  assert.equal(response.statusCode, 422);
  assert.deepEqual(response.body, { success: false, message: 'Fixture validation message', code: 'INVALID_INPUT', errors: ['field'] });
  const output = JSON.stringify(log.mock.calls[0].arguments);
  assert.equal(output.includes('private'), false);
  assert.equal(output.includes('Fixture validation message'), false);
  assert.equal(output.includes('/jobs/:id'), true);
});
