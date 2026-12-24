import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { generateInvoicePdfBuffer } from '../services/pdfService.js';
import { warmPdfBrowser, stopPdfBrowser } from '../services/pdfBrowser.js';

// Exercise the same templates and browser lifecycle as production with no
// database, storage or messaging connections.
const customer = { id: 'fixture', full_name: 'Print Test', email: 'fixture@example.test', phone: '0000000000' };
const job = {
  id: 'fixture-job', job_number: 'TEST-0016', status: 'RECEIVED',
  customer, customer_id: customer.id, customer_complaint: 'Screen',
  device: { brand: 'Test', model: 'Phone' }, payments: [],
  created_at: '2026-01-01T00:00:00Z',
};
const logs = [];
const emails = [];
const messages = [];
let finish;
const dispatched = new Promise(resolve => { finish = resolve; });
const db = {
  jobs: { create: async () => job, findById: async () => job },
  customers: { findById: async () => customer },
  shops: { getProfile: async () => ({}) },
  notifications: { log: async entry => {
    logs.push(entry);
    if (logs.length === 2) finish();
  } },
};
mock.module('../db/db.js', { namedExports: { db } });
mock.module('../config/env.js', { namedExports: { env: {} } });
mock.module('../config/supabase.js', { namedExports: {
  isSupabaseConfigured: () => false, uploadToSupabaseStorage: assert.fail,
} });
mock.module('../services/reviewInvitationService.js', { namedExports: { triggerAutoReviewInvitation: assert.fail } });
mock.module('../services/brevoEmailService.js', { namedExports: {
  sendBrevoEmail: async mail => { emails.push(mail); return { success: true }; },
} });
mock.module('../services/baileysService.js', { namedExports: {
  getBaileysStatus: () => ({ isConnected: true }),
  sendBaileysMessage: async message => { messages.push(message); return { success: true }; },
} });
const { createJob } = await import('../controllers/jobController.js');
let timer;
try {
  await warmPdfBrowser();
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Job creation did not dispatch both notifications')), 90000);
  });
  await createJob({
    body: { customer_id: customer.id, device_id: 'device', customer_complaint: job.customer_complaint },
    user: { id: 'staff' }, get: () => undefined,
  }, {
    status(code) { assert.equal(code, 201); return this; },
    json(result) { assert.equal(result.data.job.id, job.id); },
  }, error => { throw error; });
  const [invoice] = await Promise.all([
    generateInvoicePdfBuffer({ job, shop: {}, invoice: { invoice_number: 'TEST-INV', items: [], total_amount: 100 } }),
    Promise.race([dispatched, timeout]),
  ]);
  assert.equal(emails.length, 1);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].documentFilename, 'Service_Order_TEST-0016.pdf');
  assert.deepEqual(emails[0].attachments[0].content, messages[0].documentBuffer);
  assert.ok(logs.every(log => log.status === 'SENT' && log.messageType === 'JOB_CREATED'));
  for (const bytes of [invoice, messages[0].documentBuffer]) {
    assert.ok(bytes.length > 15000 && bytes.subarray(0, 5).toString() === '%PDF-');
  }
  console.log('Automatic job sheet attachments and concurrent invoice verified');
} finally {
  clearTimeout(timer);
  await stopPdfBrowser();
}
