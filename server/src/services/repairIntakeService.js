import { v4 as uuidv4, v5 as uuidv5 } from 'uuid';
import { createHash } from 'node:crypto';
import { getRawLocalDb, generateNextJobNumber, safeSupabaseInsert } from '../db/db.js';
import { getSupabase, isSupabaseConfigured } from '../config/supabase.js';
import { AppError } from '../middleware/errorHandler.js';

// Serialise number allocation within this worker. Database primary keys also
// make retries safe across workers and after a lost HTTP response.
let intakeQueue = Promise.resolve();
const TESTS = [
  ['power_on', 'Device Powers On'], ['display', 'Display & Color Quality'],
  ['touch', 'Touchscreen Responsiveness'], ['charging', 'Charging Port & Current Draw'],
  ['camera_rear', 'Rear Main Camera & Focus'], ['camera_front', 'Front Camera'],
  ['speaker_loud', 'Loudspeaker / Media Audio'], ['speaker_ear', 'Earpiece Speaker'],
  ['microphone', 'Microphone & Noise Cancelling'], ['wifi', 'Wi-Fi Connection & Signal'],
  ['bluetooth', 'Bluetooth Pairing'], ['sim_network', 'SIM Card & Cellular Network'],
  ['biometrics', 'Fingerprint / Face ID'], ['buttons', 'Physical Buttons (Power/Volume)'],
  ['battery_health', 'Battery Health & Charge Hold'], ['sensors', 'Proximity Sensor & Accelerometer'],
];

async function findRow(table, id) {
  if (isSupabaseConfigured()) {
    const { data, error } = await getSupabase().from(table).select('*').eq('id', id).maybeSingle();
    if (error) throw new AppError('Unable to check your submission. Please try again.', 503, 'INTAKE_UNAVAILABLE');
    return data;
  }
  return (getRawLocalDb()[table] || []).find(row => row.id === id) || null;
}

function publish(table, row) {
  const store = getRawLocalDb();
  store[table] ||= [];
  const index = store[table].findIndex(item => item.id === row.id);
  if (index < 0) store[table].push(row);
  else store[table][index] = row;
  return row;
}

async function insertOnce(table, makeRow) {
  // Retry number collisions with staff or a second worker. Never report a
  // successful submission based only on the process-local mirror.
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await makeRow();
    const existing = await findRow(table, row.id);
    if (existing) return publish(table, existing);
    if (!isSupabaseConfigured()) return publish(table, row);
    const inserted = await safeSupabaseInsert(table, row);
    if (inserted?.[0]) return publish(table, inserted[0]);
    const saved = await findRow(table, row.id);
    if (saved) return publish(table, saved);
  }
  throw new AppError('Your repair sheet could not be confirmed. Please retry this form or ask the shop for help.', 503, 'INTAKE_SAVE_UNCONFIRMED');
}

async function nextCustomerCode() {
  let codes = getRawLocalDb().customers || [];
  if (isSupabaseConfigured()) {
    const { data, error } = await getSupabase().from('customers').select('customer_code')
      .like('customer_code', 'CUST-%').order('customer_code', { ascending: false }).limit(20);
    if (error) throw new AppError('Unable to save customer details. Please try again.', 503, 'INTAKE_UNAVAILABLE');
    codes = [...codes, ...(data || [])];
  }
  const highest = codes.reduce((max, row) => Math.max(max, Number(/^CUST-(\d+)$/.exec(row.customer_code || '')?.[1]) || 0), 0);
  return `CUST-${String(highest + 1).padStart(4, '0')}`;
}

async function saveIntake({ shop, submissionId, customer, device, condition, accessories, complaint, existingCustomer = null }) {
  const customerId = existingCustomer?.id || uuidv5('customer', submissionId);
  const deviceId = uuidv5('device', submissionId);
  const jobId = uuidv5('job', submissionId);
  const now = new Date().toISOString();
  const timestamps = { created_at: now, updated_at: now };
  const fingerprint = createHash('sha256').update(JSON.stringify({ shop: shop.id, customerId, customer, device, condition, accessories, complaint })).digest('hex');
  const intakeNotes = `${customer.notes}\nIntake reference: ${fingerprint}`;
  // Existing records are linked only after email ownership verification and
  // are never overwritten by public form values.
  const savedCustomer = existingCustomer || await insertOnce('customers', async () => ({
    ...customer, id: customerId, customer_code: await nextCustomerCode(),
    notes: intakeNotes, shop_id: shop.id, ...timestamps,
  }));
  if (!existingCustomer && (savedCustomer.notes !== intakeNotes || savedCustomer.shop_id !== shop.id)) {
    throw new AppError('This reference already belongs to an earlier submission. Keep the original details when retrying, or ask the shop to update your repair sheet.', 409, 'INTAKE_CONFLICT');
  }
  const savedDevice = await insertOnce('devices', async () => ({ ...device, id: deviceId, customer_id: customerId, ...timestamps }));
  if (savedDevice.customer_id !== customerId) {
    throw new AppError('This submission was started for a different customer. Please start a new repair sheet.', 409, 'INTAKE_CONFLICT');
  }
  const job = await insertOnce('repair_jobs', async () => ({
    id: jobId, job_number: await generateNextJobNumber({ reserve: true }), shop_id: shop.id,
    customer_id: customerId, device_id: deviceId, assigned_technician_id: null,
    created_by_user_id: null, status: 'RECEIVED', priority: 'NORMAL', service_type: 'Pending',
    customer_complaint: complaint,
    device_condition: { ...condition, intake_source: 'CUSTOMER_QR', intake_submission_id: submissionId, intake_fingerprint: fingerprint },
    accessories_received: accessories,
    subtotal: 0, discount: 0, discount_type: 'AMOUNT', discount_value: 0,
    tax_rate: 8.25, tax_amount: 0, total_amount: 0, paid_amount: 0, balance_due: 0,
    payment_status: 'UNPAID', is_warranty_claim: false, reopen_count: 0,
    approval_token: uuidv4(), approval_status: 'PENDING', warranty_days: 0,
    customer_tested_device: false, customer_acceptance_confirmed: false,
    ...timestamps,
  }));
  if (job.shop_id !== shop.id || job.customer_id !== customerId || job.device_condition?.intake_submission_id !== submissionId || (job.device_condition.intake_fingerprint && job.device_condition.intake_fingerprint !== fingerprint)) {
    throw new AppError('This submission reference cannot be used. Please reopen the form.', 409, 'INTAKE_CONFLICT');
  }
  await insertOnce('job_status_history', async () => ({
    id: uuidv5('history', submissionId), job_id: job.id, from_status: null, to_status: 'RECEIVED',
    action_title: 'Customer QR Repair Sheet Created',
    notes: 'Submitted by the customer using the shop QR code. Contact details, device condition and accessories require staff verification.',
    performed_by_user_id: null, created_at: job.created_at,
  }));
  for (const [key, label] of TESTS) {
    await insertOnce('repair_tests', async () => ({
      id: uuidv5(`test:${key}`, submissionId), job_id: job.id, test_key: key, test_label: label,
      result: 'NOT_TESTED', notes: '', tested_by_user_id: null, tested_at: null, ...timestamps,
    }));
  }
  // No customer data, device PIN, employee fields or approval tokens in public responses.
  return { job_number: job.job_number, submitted_at: job.created_at };
}

export function createRepairIntake(data) {
  const pending = intakeQueue.then(() => saveIntake(data));
  intakeQueue = pending.catch(() => {});
  return pending;
}
