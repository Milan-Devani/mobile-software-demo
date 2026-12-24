import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const env = { NODE_ENV: 'production', APP_URL: 'https://example.test', CLIENT_URL: 'https://example.test', API_URL: 'https://api.example.test', FAST2SMS_API_KEY: '', OPENWA_API_KEY: '' };
let logs = [];
let emails = [];
let messages = [];
let pdfFailure = false;
let emailFailure = false;
let whatsappConnected = true;
const pdf = Buffer.from('%PDF-1.4 fixture');
const customer = { id: 'customer-1', full_name: 'Test Customer', email: 'customer@example.test', phone: '9876543210', whatsapp_number: '919876543210' };
const job = { id: 'job-1', job_number: 'JOB-1', customer_id: customer.id, customer, device: { brand: 'Test', model: 'Phone' }, status: 'RECEIVED' };

mock.module('../src/config/env.js', { namedExports: { env } });
mock.module('../src/db/db.js', { namedExports: { db: {
  shops: { getProfile: async () => ({ name: 'Test Shop' }) },
  invoices: { getByJobId: async () => ({ invoice_number: 'INV-1' }) },
  jobs: { findById: async () => job },
  customers: { findById: async () => customer },
  notifications: { log: async entry => { logs.push(entry); } },
} } });
mock.module('../src/services/brevoEmailService.js', { namedExports: { sendBrevoEmail: async message => {
  if (emailFailure) throw new Error('Email unavailable');
  emails.push(message); return { success: true, provider: 'TEST_EMAIL' };
} } });
mock.module('../src/services/baileysService.js', { namedExports: {
  getBaileysStatus: () => ({ isConnected: whatsappConnected }),
  sendBaileysMessage: async message => { messages.push(message); return { success: true, provider: 'TEST_WA' }; },
} });
mock.module('../src/services/fast2smsService.js', { namedExports: { sendFast2SmsWhatsApp: async () => { throw new Error('WhatsApp is not connected'); } } });
mock.module('../src/services/openWaService.js', { namedExports: { sendOpenWaMessage: async () => { throw new Error('Unexpected OpenWA'); } } });
mock.module('../src/services/pdfService.js', { namedExports: {
  generateJobSheetPdfBuffer: async () => { if (pdfFailure) throw new Error('PDF unavailable'); return pdf; },
  generateInvoicePdfBuffer: async () => { if (pdfFailure) throw new Error('PDF unavailable'); return pdf; },
  generateSaleInvoicePdfBuffer: async () => pdf,
} });
mock.module('../src/config/supabase.js', { namedExports: { isSupabaseConfigured: () => false, uploadToSupabaseStorage: async () => ({}) } });
mock.module('../src/services/birthdayService.js', { namedExports: { runBirthdayWishes: async () => {}, sendBirthdayWish: async () => {}, BIRTHDAY_MESSAGE_TYPE: 'BIRTHDAY' } });
const { dispatchNotification } = await import('../src/services/notificationService.js');
const { resendNotification } = await import('../src/controllers/notificationController.js');

function reset() { logs = []; emails = []; messages = []; pdfFailure = false; emailFailure = false; whatsappConnected = true; }

for (const type of ['JOB_CREATED', 'INVOICE_GENERATED']) {
  test(`${type} attaches the generated PDF to both channels`, async () => {
    reset();
    const result = await dispatchNotification({ job, customer, type });
    assert.equal(result.success, true);
    assert.equal(emails.length, 1);
    assert.deepEqual(emails[0].attachments[0].content, pdf);
    assert.equal(messages.length, 1);
    assert.deepEqual(messages[0].documentBuffer, pdf);
    assert.deepEqual(logs.map(entry => entry.status), ['SENT', 'SENT']);
  });

  test(`${type} records a PDF failure for both channels without sending`, async () => {
    reset(); pdfFailure = true;
    await assert.rejects(dispatchNotification({ job, customer, type }), /PDF unavailable/);
    assert.equal(emails.length + messages.length, 0);
    assert.equal(logs.length, 2);
    assert.ok(logs.every(entry => entry.status === 'FAILED' && entry.provider === 'PDF_GENERATION'));
  });
}

test('a provider failure is logged and resend reports failure', async () => {
  reset(); emailFailure = true;
  let failure;
  await resendNotification({ body: { jobId: job.id, channel: 'EMAIL', type: 'JOB_CREATED' } }, { json: () => assert.fail('must not report success') }, err => { failure = err; });
  assert.equal(failure?.code, 'NOTIFICATION_SEND_FAILED');
  assert.equal(logs[0].status, 'FAILED');
});

test('a disconnected WhatsApp channel does not report a simulated send', async () => {
  reset(); whatsappConnected = false;
  const result = await dispatchNotification({ job, customer, type: 'JOB_CREATED', channels: ['WHATSAPP'] });
  assert.equal(result.success, false);
  assert.equal(logs[0].status, 'FAILED');
});
