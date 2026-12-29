import { test, mock, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { formatDocumentNumber, getShopNumberPrefix } from '../src/utils/documentNumbers.js';

mock.module('../src/config/supabase.js', { namedExports: {
  isSupabaseConfigured: () => false,
  getSupabase: () => { throw new Error('Offline tests must not contact a database'); },
} });
const interval = globalThis.setInterval;
const intervalMock = mock.method(globalThis, 'setInterval', (...args) => interval(...args).unref());
const { db, initDb, getRawLocalDb, generateNextJobNumber, generateNextInvoiceNumber, generateNextSaleInvoiceNumber, extractInvoiceSeq } = await import('../src/db/db.js');
intervalMock.mock.restore();

const year = new Date().getFullYear();
let state;
let cleanState;
before(async () => {
  await initDb();
  cleanState = structuredClone(getRawLocalDb());
});
beforeEach(async () => {
  await initDb();
  state = getRawLocalDb();
  Object.assign(state, structuredClone(cleanState));
  state.shops[0].name = 'Sai Repair';
});
const createJob = () => db.jobs.create({ jobData: { customer_id: 'customer', device_id: 'device', customer_complaint: 'Screen repair' }, userId: 'owner' });

test('shop prefixes remain short and safe for document columns, URLs and barcodes', () => {
  assert.equal(getShopNumberPrefix({ name: '  Sai Repair & Care!  ' }), 'sai-repair-care');
  assert.equal(getShopNumberPrefix({ name: 'Café Répair' }), 'cafe-repair');
  assert.equal(getShopNumberPrefix({ name: '   ' }), 'demo');
  const number = formatDocumentNumber({ name: 'A very long workshop name with many words' }, 'invoice', year, 1234567);
  assert.ok(number.length <= 50);
  assert.match(number, /^[a-z0-9-]+-INV-\d{4}-1234567$/);
});

test('new jobs continue legacy mobo sequences, including numbers above 9999', async () => {
  const legacy = { id: 'old-job', job_number: `mobo-${year}-9999`, approval_token: 'old-token' };
  state.repair_jobs.push(legacy, { job_number: `mobo-${year - 1}-99999` });
  assert.equal(await generateNextJobNumber(), `sai-repair-${year}-10000`);
  const created = await createJob();
  assert.equal(created.job_number, `sai-repair-${year}-10000`);
  assert.equal((await db.jobs.findById(legacy.job_number)).id, legacy.id);
  assert.equal(legacy.job_number, `mobo-${year}-9999`);
});

test('renaming the shop changes only new jobs and continues their sequence', async () => {
  const first = await createJob();
  await db.shops.updateProfile({ name: 'New Workshop' });
  const second = await createJob();
  assert.equal(first.job_number, `sai-repair-${year}-0001`);
  assert.equal(second.job_number, `new-workshop-${year}-0002`);
  assert.equal((await db.jobs.findById(first.job_number)).id, first.id);
  assert.equal((await db.jobs.findById(first.approval_token)).id, first.id);
});

test('repair invoices continue legacy numbering and retain issued identities on updates', async () => {
  const job = await createJob();
  state.invoices.push({ id: 'legacy-invoice', job_id: 'older-job', invoice_number: `INV-${year}-000041` });
  assert.equal(await generateNextInvoiceNumber(), `sai-repair-INV-${year}-000042`);
  const invoice = await db.invoices.createOrUpdateForJob({ jobId: job.id, userId: 'owner' });
  assert.equal(invoice.invoice_number, `sai-repair-INV-${year}-000042`);
  await db.shops.updateProfile({ name: 'New Workshop' });
  const updated = await db.invoices.createOrUpdateForJob({ jobId: job.id, userId: 'owner', notes: 'Updated notes' });
  assert.equal(updated.invoice_number, invoice.invoice_number);
  assert.equal(updated.id, invoice.id);
  assert.equal(state.invoices[0].invoice_number, `INV-${year}-000041`);
});

test('sales previews include branding and continue sequences across legacy and recycled invoices', async () => {
  state.sales.push({ id: 'old-sale', invoice_number: '17', invoice_no_seq: 17 });
  state.invoices.push({ invoice_number: `INV-${year}-000019` });
  state.recycle_bin.push({ entity_type: 'sale', data: { sale: { invoice_number: `INV-${year}-000020` } } });
  const next = await generateNextSaleInvoiceNumber({ preview: true });
  assert.deepEqual(next, { fullNumber: `sai-repair-INV-${year}-000021`, seqNumber: 21, shortNumber: '21' });
  assert.equal(extractInvoiceSeq(next.fullNumber), 21);
  assert.equal(state.sales[0].invoice_number, '17');
  const sale = await db.sales.create({ customer_name: 'Customer' });
  assert.equal(sale.invoice_number, next.fullNumber);
  assert.equal(sale.invoice_no_seq, 21);
  assert.equal(await generateNextInvoiceNumber(), `sai-repair-INV-${year}-000022`);
});

test('new numeric sales numbers receive the shop prefix and collisions advance safely', async () => {
  const first = await db.sales.create({ invoice_number: '22', customer_name: 'Customer' });
  const second = await db.sales.create({ invoice_number: '22', customer_name: 'Customer' });
  assert.equal(first.invoice_number, `sai-repair-INV-${year}-000022`);
  assert.equal(second.invoice_number, `sai-repair-INV-${year}-000023`);
  assert.equal((await db.sales.findById(first.invoice_number)).id, first.id);
  const custom = await db.sales.create({ invoice_number: 'CUSTOM-RECEIPT', customer_name: 'Customer' });
  assert.equal(custom.invoice_number, 'CUSTOM-RECEIPT');
});

test('blank shop names use demo prefixes and zero does not create an invalid invoice', async () => {
  state.shops[0].name = ' ';
  assert.equal(await generateNextJobNumber(), `demo-${year}-0001`);
  assert.equal(await generateNextInvoiceNumber(), `demo-INV-${year}-000001`);
  const sale = await db.sales.create({ invoice_number: '0', customer_name: 'Customer' });
  assert.equal(sale.invoice_number, `demo-INV-${year}-000001`);
});

test('shop profile saves and clears social links and both logos without losing existing fields', async () => {
  const profile = { logo_url: '/light.png', logo_url_dark: '/dark.png', instagram_qr_url: '/qr.png', instagram_url: '@shop', facebook_url: 'facebook.com/shop', website: 'example.test' };
  const saved = await db.shops.updateProfile(profile);
  assert.equal(saved.name, 'Sai Repair');
  for (const [key, value] of Object.entries(profile)) assert.equal(saved[key], value);
  const renamed = await db.shops.updateProfile({ name: 'Renamed Shop' });
  for (const [key, value] of Object.entries(profile)) assert.equal(renamed[key], value);
  assert.equal((await db.shops.getProfile()).logo_url_dark, '/dark.png');
  await db.shops.updateProfile({ logo_url_dark: '', instagram_url: '', facebook_url: '' });
  const cleared = await db.shops.getProfile();
  assert.equal(cleared.logo_url_dark, '');
  assert.equal(cleared.instagram_url, '');
  assert.equal(cleared.facebook_url, '');
  assert.equal(cleared.logo_url, '/light.png');
  assert.equal(cleared.instagram_qr_url, '/qr.png');
});

test('parallel job and shared invoice number allocations do not return duplicates', async () => {
  const jobs = await Promise.all(Array.from({ length: 12 }, () => createJob()));
  assert.equal(new Set(jobs.map(job => job.job_number)).size, jobs.length);
  const invoices = await Promise.all(Array.from({ length: 12 }, (_, index) => index % 2
    ? generateNextInvoiceNumber({ reserve: true })
    : generateNextSaleInvoiceNumber().then(number => number.fullNumber)));
  assert.equal(new Set(invoices).size, invoices.length);
});

test('concurrent regeneration of one repair invoice retains a single issued identity', async () => {
  const job = await createJob();
  const invoices = await Promise.all(Array.from({ length: 8 }, () =>
    db.invoices.createOrUpdateForJob({ jobId: job.id, userId: 'owner' })));
  assert.equal(new Set(invoices.map(invoice => invoice.id)).size, 1);
  assert.equal(new Set(invoices.map(invoice => invoice.invoice_number)).size, 1);
});

test('previous years do not advance this year and archived repair invoices cannot be reissued', async () => {
  state.sales.push({ invoice_number: `old-INV-${year - 1}-999999`, invoice_no_seq: 999999 });
  state.recycle_bin.push({ entity_type: 'job', data: { invoices: [{ invoice_number: `old-INV-${year}-000080` }] } });
  assert.equal((await generateNextSaleInvoiceNumber({ preview: true })).seqNumber, 81);
  assert.equal(await generateNextInvoiceNumber(), `sai-repair-INV-${year}-000081`);
});

test('plain legacy invoice numbers and saved bank details remain compatible', async () => {
  state.sales.push({ invoice_number: '99', invoice_no_seq: 99 });
  assert.equal(await generateNextInvoiceNumber(), `sai-repair-INV-${year}-000100`);
  await db.shops.updateProfile({ bank_details: { bank_name: 'Fixture Bank', account_number: 'TEST-ACCOUNT' }, google_review_url: 'https://example.test/reviews' });
  assert.equal((await db.shops.getProfile()).bank_details.account_number, 'TEST-ACCOUNT');
  assert.equal((await db.reviewSettings.get()).google_review_url, 'https://example.test/reviews');
  await db.shops.updateProfile({ google_review_url: '' });
  assert.equal((await db.reviewSettings.get()).google_review_url, '');
});
