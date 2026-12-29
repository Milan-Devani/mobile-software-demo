import { safeErrorDetails, developmentLog } from '../utils/operationalLog.js';
import { v4 as uuidv4 } from 'uuid';
import { getSupabase, isSupabaseConfigured } from '../config/supabase.js';
import { createInitialSeedData } from './seedData.js';
import { setupVendorRepo } from './vendorRepo.js';
import { setupGoogleBusinessRepo } from './googleBusinessRepo.js';
import { setupExpenseRepo } from './expenseRepo.js';
import { AppError } from '../middleware/errorHandler.js';
import { getShopDetails } from '../utils/shopProfile.js';
import { formatDocumentNumber, getYearlyDocumentSequence, reserveDocumentSequence } from '../utils/documentNumbers.js';

// In-memory synchronized mirror of Supabase PostgreSQL tables
let localDb = null;
export const getRawLocalDb = () => localDb;

export const sanitizeRecord = (record) => {
  if (!record || typeof record !== 'object') return record;
  const clean = { ...record };
  for (const [key, val] of Object.entries(clean)) {
    if (val === '') {
      if (
        key.endsWith('_date') ||
        key.endsWith('_at') ||
        key.endsWith('_id') ||
        key === 'valid_until' ||
        key === 'invoice_date' ||
        key === 'expiry_date' ||
        key === 'rejection_reason' ||
        key === 'date'
      ) {
        clean[key] = null;
      }
    }
  }
  return clean;
};

export const safeSupabaseInsert = async (table, data) => {
  if (!isSupabaseConfigured()) return null;
  try {
    const supabase = getSupabase();
    if (!supabase) return null;
    let payload = Array.isArray(data)
      ? data.map(r => ({ ...sanitizeRecord(r) }))
      : { ...sanitizeRecord(data) };

    for (let attempts = 0; attempts < 10; attempts++) {
      const { data: res, error } = await supabase.from(table).insert(payload).select();
      if (!error) return res;

      const match = error.message.match(/Could not find the '([^']+)' column/i);
      if (match && match[1]) {
        const missingCol = match[1];
        if (Array.isArray(payload)) {
          payload.forEach(r => delete r[missingCol]);
        } else {
          delete payload[missingCol];
        }
      } else {
        if (error.code !== 'PGRST205') {
          console.warn("[Database] Supabase insert failed", safeErrorDetails(error));
        }
        return null;
      }
    }
    return null;
  } catch (err) {
    console.warn("[Database] Supabase insert failed", safeErrorDetails(err));
    return null;
  }
};

export const safeSupabaseUpdate = async (table, id, updates) => {
  if (!isSupabaseConfigured()) return null;
  try {
    const supabase = getSupabase();
    if (!supabase) return null;
    let payload = { ...sanitizeRecord(updates) };

    for (let attempts = 0; attempts < 10; attempts++) {
      const { data: res, error } = await supabase.from(table).update(payload).eq('id', id).select();
      if (!error) return res;

      const match = error.message.match(/Could not find the '([^']+)' column/i);
      if (match && match[1]) {
        const missingCol = match[1];
        delete payload[missingCol];
      } else {
        if (error.code !== 'PGRST205') {
          console.warn("[Database] Supabase update failed", safeErrorDetails(error));
        }
        return null;
      }
    }
    return null;
  } catch (err) {
    console.warn("[Database] Supabase update failed", safeErrorDetails(err));
    return null;
  }
};

export const safeSupabaseDelete = async (table, id, idColumn = 'id') => {
  if (!isSupabaseConfigured()) return false;
  try {
    const supabase = getSupabase();
    if (!supabase) return false;
    let query = supabase.from(table).delete();
    if (Array.isArray(id)) {
      if (id.length === 0) return true;
      query = query.in(idColumn, id);
    } else {
      query = query.eq(idColumn, id);
    }
    const { error } = await query;
    if (error) {
      if (error.code !== 'PGRST205') {
        console.warn("[Database] Supabase delete failed", safeErrorDetails(error));
      }
      return false;
    }
    return true;
  } catch (err) {
    console.warn("[Database] Supabase delete failed", safeErrorDetails(err));
    return false;
  }
};

export const safeSupabaseUpsert = async (table, data, onConflict = 'id') => {
  if (!isSupabaseConfigured()) return null;
  try {
    const supabase = getSupabase();
    if (!supabase) return null;
    let payload = Array.isArray(data)
      ? data.map(r => ({ ...sanitizeRecord(r) }))
      : { ...sanitizeRecord(data) };

    for (let attempts = 0; attempts < 10; attempts++) {
      const { data: res, error } = await supabase.from(table).upsert(payload, { onConflict }).select();
      if (!error) return res;

      const match = error.message.match(/Could not find the '([^']+)' column/i);
      if (match && match[1]) {
        const missingCol = match[1];
        if (Array.isArray(payload)) {
          payload.forEach(r => delete r[missingCol]);
        } else {
          delete payload[missingCol];
        }
      } else {
        if (error.code !== 'PGRST205') {
          console.warn("[Database] Supabase upsert failed", safeErrorDetails(error));
        }
        return null;
      }
    }
    return null;
  } catch (err) {
    console.warn("[Database] Supabase upsert failed", safeErrorDetails(err));
    return null;
  }
};

const tableSyncedAt = new Map();
const tableSyncRequests = new Map();
let reservedPartSequence = 0;
const reservedJobSequences = new Map();
const reservedInvoiceSequences = new Map();
const invoiceWrites = new Map();

async function serializeInvoice(jobId, write) {
  const previous = invoiceWrites.get(jobId) || Promise.resolve();
  const pending = previous.catch(() => {}).then(write);
  invoiceWrites.set(jobId, pending);
  try { return await pending; }
  finally { if (invoiceWrites.get(jobId) === pending) invoiceWrites.delete(jobId); }
}

async function insertNumberedRecord(table, record, numberField, allocate) {
  if (!isSupabaseConfigured()) return;
  const payload = { ...sanitizeRecord(record) };
  for (let attempt = 0; attempt < 10; attempt++) {
    const { data, error } = await getSupabase().from(table).insert(payload).select();
    if (!error && data?.length) return;
    const missing = error?.message?.match(/Could not find the '([^']+)' column/i)?.[1];
    if (missing && missing !== numberField) { delete payload[missing]; continue; }
    if (error?.code === '23505' && `${error.message || ''} ${error.details || ''}`.includes(numberField)) {
      record[numberField] = payload[numberField] = await allocate();
      continue;
    }
    throw new AppError('The document could not be saved. Refresh and retry.', 503, 'DATABASE_WRITE_UNCONFIRMED');
  }
  throw new AppError('A unique document number could not be saved. Refresh and retry.', 503, 'DATABASE_WRITE_UNCONFIRMED');
}

const SYNC_TABLES = [
  'shops', 'roles', 'users', 'customers', 'devices', 'parts', 'repair_jobs',
  'job_status_history', 'diagnoses', 'repair_estimates', 'repair_estimate_items',
  'part_stock_movements', 'repair_tests', 'payments', 'invoices', 'invoice_items',
  'notification_logs', 'attachments', 'backup_logs', 'settings', 'sales', 'vendors',
  'vendor_transactions', 'vendor_mobiles', 'vendor_status_history', 'vendor_ledger',
  'vendor_payments', 'recycle_bin', 'review_settings', 'review_requests',
  'google_business_connections', 'google_business_reviews', 'expense_entries',
];
const JOB_LIST_TABLES = ['repair_jobs', 'customers', 'devices', 'users', 'repair_estimates', 'repair_estimate_items'];
const JOB_DETAIL_TABLES = [...JOB_LIST_TABLES, 'diagnoses', 'repair_job_parts', 'repair_job_labor',
  'repair_tests', 'payments', 'invoices', 'attachments', 'job_status_history'];
const SALE_NUMBER_TABLES = ['sales', 'invoices', 'recycle_bin'];
const SEED_FALLBACK_TABLES = new Set(['shops', 'roles']);

export const extractInvoiceSeq = (rawNumber, explicitSeq = null) => {
  const numSeq = parseInt(explicitSeq, 10);
  if (!isNaN(numSeq) && numSeq > 0) return numSeq;
  if (rawNumber === undefined || rawNumber === null) return 0;
  const str = String(rawNumber).trim();
  if (!str) return 0;
  const invMatch = str.match(/^INV-\d{4}-(\d+)$/i);
  if (invMatch) return parseInt(invMatch[1], 10) || 0;
  const plainMatch = str.match(/^#?(\d+)$/);
  if (plainMatch) return parseInt(plainMatch[1], 10) || 0;
  const tailMatch = str.match(/(?:^|[-_#/])(\d+)$/);
  if (tailMatch) return parseInt(tailMatch[1], 10) || 0;
  return 0;
};

// Supabase's REST API caps every response (1000 rows by default), so a plain
// select('*') silently returns a truncated table once it grows past that. This keeps the
// original single request for normal-sized tables (same rows, same order) and only pages
// through the table, in a stable id order, when the first response hits the cap.
const SUPABASE_PAGE_SIZE = 1000;
const SUPABASE_MAX_ROWS_PER_TABLE = 200000; // safety ceiling for the in-memory copy

const selectAllRows = async (supabase, table, columns = '*') => {
  const first = await supabase.from(table).select(columns).limit(3000);
  if (first.error || !Array.isArray(first.data) || first.data.length < SUPABASE_PAGE_SIZE) {
    return first;
  }
  const rows = [];
  for (let from = 0; from < SUPABASE_MAX_ROWS_PER_TABLE; from += SUPABASE_PAGE_SIZE) {
    const { data, error } = await supabase
      .from(table)
      .select(columns)
      .order('id', { ascending: true })
      .range(from, from + SUPABASE_PAGE_SIZE - 1);
    if (error || !Array.isArray(data)) return first; // paging not possible: keep previous behaviour
    rows.push(...data);
    if (data.length < SUPABASE_PAGE_SIZE) return { data: rows, error: null };
  }
  console.warn("[Database] Row limit reached; in-memory copy truncated", safeErrorDetails());
  return { data: rows, error: null };
};

const syncTable = (supabase, table) => {
  const pending = tableSyncRequests.get(table);
  if (pending) return pending;
  const store = localDb;
  const startedAt = Date.now();
  const request = Promise.resolve().then(async () => {
    try {
      const { data, error } = await selectAllRows(supabase, table);
      if (!store || store !== localDb || error || !Array.isArray(data)) return;
      if (SEED_FALLBACK_TABLES.has(table) && data.length === 0) return;
      if (table === 'repair_jobs') {
        for (const job of data) {
          if (job.status === 'RETURNED_UNREPAIRED') job.status = 'CANCELLED';
          for (const key of ['warranty_parts', 'warranty_history']) {
            if (!job[key]?.length && Array.isArray(job.device_condition?.[key])) {
              job[key] = job.device_condition[key];
            }
          }
        }
      } else if (table === 'sales') {
        for (const sale of data) {
          if (!sale.invoice_no_seq) {
            const seq = extractInvoiceSeq(sale.invoice_number);
            if (seq > 0) sale.invoice_no_seq = seq;
          }
        }
      }
      const remoteIds = new Set(data.map(row => row.id));
      const recent = (store[table] || []).filter(row =>
        row?.id && !remoteIds.has(row.id) && new Date(row.created_at || 0).getTime() >= startedAt - 5000
      );
      store[table] = recent.length ? [...data, ...recent] : data;
    } catch (_) {
      // Retain the last available copy if an optional table or transport is unavailable.
    } finally {
      if (tableSyncRequests.get(table) === request) {
        tableSyncRequests.delete(table);
        if (localDb === store) tableSyncedAt.set(table, Date.now());
      }
    }
  });
  tableSyncRequests.set(table, request);
  return request;
};

export const syncFromSupabase = async (tables = SYNC_TABLES) => {
  if (!isSupabaseConfigured()) return;
  const supabase = getSupabase();
  if (supabase) await Promise.all(tables.map(table => syncTable(supabase, table)));
};

export const ensureFreshSync = async (maxAgeMs = 5000, tables = SYNC_TABLES) => {
  if (!isSupabaseConfigured()) return;
  const now = Date.now();
  const stale = tables.filter(table => now - (tableSyncedAt.get(table) ?? -Infinity) > maxAgeMs);
  if (stale.length) await syncFromSupabase(stale);
};

// Initialize database directly from Supabase PostgreSQL (no local db.json file)
export const initDb = async () => {
  tableSyncedAt.clear();
  tableSyncRequests.clear();
  reservedPartSequence = 0;
  reservedJobSequences.clear();
  reservedInvoiceSequences.clear();
  localDb = await createInitialSeedData();
  // Never use published demo credentials with a configured database, even if
  // its users table is empty or a database request fails.
  if (isSupabaseConfigured()) localDb.users = [];

  localDb.vendors = localDb.vendors || [];
  localDb.vendor_transactions = localDb.vendor_transactions || [];
  localDb.vendor_mobiles = localDb.vendor_mobiles || [];
  localDb.vendor_status_history = localDb.vendor_status_history || [];
  localDb.vendor_ledger = localDb.vendor_ledger || [];
  localDb.vendor_payments = localDb.vendor_payments || [];
  localDb.sales = localDb.sales || [];
  localDb.attachments = localDb.attachments || [];
  localDb.backup_logs = localDb.backup_logs || [];
  localDb.recycle_bin = localDb.recycle_bin || [];
  localDb.review_settings = localDb.review_settings || [];
  localDb.review_requests = localDb.review_requests || [];
  localDb.google_business_connections = localDb.google_business_connections || [];
  localDb.google_business_reviews = localDb.google_business_reviews || [];
  localDb.expense_entries = localDb.expense_entries || [];

  if (isSupabaseConfigured()) {
    developmentLog("✅ Supabase PostgreSQL is connected as permanent primary database. Syncing live tables...");
    await syncFromSupabase();
  } else {
    console.warn('⚠️ Supabase is not configured in environment variables.');
  }
};
const saveLocalDb = () => {};

const requirePersistedRow = (rows, message) => {
  if (isSupabaseConfigured() && !rows?.length) {
    throw new AppError(message, 503, 'DATABASE_WRITE_UNCONFIRMED');
  }
};

// Payment deletion changes balances only. Keep the issued invoice identity,
// existing item IDs, warranty terms and notes as they were.
const refreshBalancesAfterPaymentDeletion = async (jobId) => {
  const job = (localDb.repair_jobs || []).find(row => row.id === jobId);
  if (!job) return;
  const totalPaid = (localDb.payments || []).reduce(
    (sum, payment) => payment.job_id === jobId ? sum + (parseFloat(payment.amount) || 0) : sum,
    0
  );
  const balanceDue = Math.max(0, parseFloat(((job.total_amount || 0) - totalPaid).toFixed(2)));
  const balance = {
    paid_amount: parseFloat(totalPaid.toFixed(2)),
    balance_due: balanceDue,
    payment_status: Number(job.total_amount || 0) > 0 && balanceDue === 0
      ? 'PAID'
      : totalPaid > 0 ? 'PARTIAL' : 'UNPAID',
  };
  Object.assign(job, balance, { updated_at: new Date().toISOString() });
  const invoices = (localDb.invoices || []).filter(row => row.job_id === jobId);
  const invoiceUpdates = invoices.map(invoice => {
    const due = Math.max(0, Number(((invoice.total_amount ?? job.total_amount ?? 0) - totalPaid).toFixed(2)));
    const fields = {
      paid_amount: balance.paid_amount,
      balance_due: due,
      payment_status: due === 0 ? 'PAID' : totalPaid > 0 ? 'PARTIAL' : 'UNPAID',
    };
    Object.assign(invoice, fields);
    return { id: invoice.id, fields };
  });
  if (!isSupabaseConfigured()) return;
  const saved = await Promise.all([
    safeSupabaseUpdate('repair_jobs', jobId, { ...balance, updated_at: job.updated_at }),
    ...invoiceUpdates.map(({ id, fields }) => safeSupabaseUpdate('invoices', id, fields)),
  ]);
  for (const rows of saved) {
    requirePersistedRow(rows, 'Payment deleted, but balance storage could not be confirmed. Refresh and check the job and invoice.');
  }
};

/** Map of key → FIRST row with that key (same result as rows.find(r => r[key] === k)). */
const indexFirstBy = (rows, key) => {
  const map = new Map();
  for (const row of rows || []) {
    if (!map.has(row[key])) map.set(row[key], row);
  }
  return map;
};

/** Map of key → all rows with that key, in original order (same as rows.filter(r => r[key] === k)). */
const groupBy = (rows, key) => {
  const map = new Map();
  for (const row of rows || []) {
    const list = map.get(row[key]);
    if (list) list.push(row);
    else map.set(row[key], [row]);
  }
  return map;
};

export const parseWarrantyDays = (val) => {
  if (val === undefined || val === null || val === '') return -1;
  if (typeof val === 'number') return val;
  const str = String(val).toLowerCase().trim();
  if (str === 'no warranty' || str === 'none' || str === 'no' || str === '0') return 0;
  if (str.includes('continue') || str.includes('existing')) return -1;
  const match = str.match(/(\d+)\s*(d|day|m|month|y|year)?/i);
  if (!match) return -1;
  const num = parseInt(match[1], 10);
  const unit = (match[2] || '').toLowerCase();
  if (unit.startsWith('y')) return num * 365;
  if (unit.startsWith('m')) return num * 30;
  return num;
};

// Use current shop branding for new jobs, continuing the year's existing sequence.
export const generateNextJobNumber = async ({ reserve = false } = {}) => {
  const currentYear = new Date().getFullYear();
  const shop = await db.shops.getProfile();
  let highestSeq = 0;

  // 1. Check local engine records
  const localNumbers = (localDb?.repair_jobs || [])
    .map(j => j.job_number);
  for (const entry of localDb?.recycle_bin || []) {
    if (entry.entity_type === 'job') localNumbers.push(entry.data?.job?.job_number);
  }

  for (const num of localNumbers) {
    const seq = getYearlyDocumentSequence(num, currentYear);
    if (seq > highestSeq) highestSeq = seq;
  }

  // 2. Also check Supabase records if configured
  if (isSupabaseConfigured()) {
    try {
      const supabase = getSupabase();
      const { data } = await selectAllRows(supabase, 'repair_jobs', 'id, job_number');

      if (data && data.length > 0) {
        for (const row of data) {
          const seq = getYearlyDocumentSequence(row.job_number, currentYear);
          if (seq > highestSeq) highestSeq = seq;
        }
      }
    } catch (_) {
      // Non-blocking fallback to local highest sequence
    }
  }

  let next = Math.max(highestSeq, reservedJobSequences.get(currentYear) || 0) + 1;
  if (reserve && isSupabaseConfigured()) next = await reserveDocumentSequence(getSupabase(), 'job', currentYear, next);
  if (reserve) reservedJobSequences.set(currentYear, next);
  return formatDocumentNumber(shop, 'job', currentYear, next);
};

// Issued invoice numbers are retained; only newly issued numbers use current branding.
export const generateNextInvoiceNumber = async ({ reserve = false } = {}) => {
  const currentYear = new Date().getFullYear();
  const shop = await db.shops.getProfile();
  let highestSeq = 0;

  // 1. Check local engine records
  const localInvoices = [
    ...(localDb?.invoices || []).map(inv => inv.invoice_number),
    ...(localDb?.sales || []).map(sale => sale.invoice_number),
    ...(localDb?.recycle_bin || []).filter(entry => entry.entity_type === 'sale').map(entry => entry.data?.sale?.invoice_number),
    ...(localDb?.recycle_bin || []).flatMap(entry => [entry.data?.invoice?.invoice_number, ...(entry.data?.invoices || []).map(invoice => invoice.invoice_number)]),
  ];

  for (const num of localInvoices) {
    const seq = getYearlyDocumentSequence(num, currentYear);
    if (seq > highestSeq) highestSeq = seq;
  }

  // 2. Also check Supabase records if configured
  if (isSupabaseConfigured()) {
    try {
      const supabase = getSupabase();
      const results = await Promise.all([
        selectAllRows(supabase, 'invoices', 'id, invoice_number'),
        selectAllRows(supabase, 'sales', 'id, invoice_number'),
      ]);
      const data = results.flatMap(result => result.data || []);

      if (data && data.length > 0) {
        for (const row of data) {
          const seq = getYearlyDocumentSequence(row.invoice_number, currentYear);
          if (seq > highestSeq) highestSeq = seq;
        }
      }
    } catch (_) {
      // Non-blocking fallback
    }
  }

  let next = Math.max(highestSeq, reservedInvoiceSequences.get(currentYear) || 0) + 1;
  if (reserve && isSupabaseConfigured()) next = await reserveDocumentSequence(getSupabase(), 'invoice', currentYear, next);
  if (reserve) reservedInvoiceSequences.set(currentYear, next);
  return formatDocumentNumber(shop, 'invoice', currentYear, next);
};

// Next Sales Invoice Number generator
export const generateNextSaleInvoiceNumber = async ({ preview = false, minimumSequence = 1 } = {}) => {
  await ensureFreshSync(2000, SALE_NUMBER_TABLES);
  const currentYear = new Date().getFullYear();
  const shop = await db.shops.getProfile();
  let highestSeq = 0;
  const usedNumbers = new Set();

  const recordSeq = (rawNumber, explicitSeq = null) => {
    if (rawNumber) {
      usedNumbers.add(String(rawNumber).trim().toLowerCase());
    }
    const dated = String(rawNumber || '').match(/-(\d{4})-\d+$/);
    if (dated && Number(dated[1]) !== currentYear) return;
    const seq = extractInvoiceSeq(rawNumber, explicitSeq);
    if (seq > highestSeq) {
      highestSeq = seq;
    }
  };

  for (const s of (localDb?.sales || [])) {
    recordSeq(s.invoice_number, s.invoice_no_seq);
  }

  for (const i of (localDb?.invoices || [])) {
    recordSeq(i.invoice_number, null);
  }

  for (const rb of (localDb?.recycle_bin || [])) {
    if (rb.entity_type === 'sale' && rb.data?.sale) {
      recordSeq(rb.data.sale.invoice_number, rb.data.sale.invoice_no_seq);
    }
    if (rb.data?.invoice) recordSeq(rb.data.invoice.invoice_number);
    for (const invoice of rb.data?.invoices || []) recordSeq(invoice.invoice_number);
  }

  if (!preview && isSupabaseConfigured()) {
    try {
      const supabase = getSupabase();
      if (supabase) {
        const [{ data: remoteSales }, { data: remoteInvoices }] = await Promise.all([
          selectAllRows(supabase, 'sales', 'id, invoice_number, invoice_no_seq'),
          selectAllRows(supabase, 'invoices', 'id, invoice_number'),
        ]);
        for (const s of (remoteSales || [])) {
          recordSeq(s.invoice_number, s.invoice_no_seq);
        }
        for (const i of (remoteInvoices || [])) {
          recordSeq(i.invoice_number, null);
        }
      }
    } catch (_) {
      // Non-blocking fallback to localDb
    }
  }

  let nextSeq = Math.max(highestSeq, reservedInvoiceSequences.get(currentYear) || 0, minimumSequence - 1) + 1;
  while (
    usedNumbers.has(String(nextSeq).toLowerCase()) ||
    usedNumbers.has(formatDocumentNumber(shop, 'invoice', currentYear, nextSeq).toLowerCase())
  ) {
    nextSeq++;
  }

  if (!preview) {
    if (isSupabaseConfigured()) nextSeq = await reserveDocumentSequence(getSupabase(), 'invoice', currentYear, nextSeq);
    reservedInvoiceSequences.set(currentYear, nextSeq);
  }
  return {
    fullNumber: formatDocumentNumber(shop, 'invoice', currentYear, nextSeq),
    seqNumber: nextSeq,
    shortNumber: String(nextSeq)
  };
};

// Vendor Repository instance
const supabaseHelpers = {
  safeInsert: safeSupabaseInsert,
  safeUpdate: safeSupabaseUpdate,
  safeDelete: safeSupabaseDelete,
  safeUpsert: safeSupabaseUpsert,
};

const {
  generateNextVendorCode,
  generateNextVendorTxnNumber,
  generateNextVendorVoucherNumber,
  vendorDbMethods,
} = setupVendorRepo(
  () => localDb,
  () => saveLocalDb(),
  supabaseHelpers,
  () => db.recycle_bin,
  () => ensureFreshSync(5000)
);

const {
  googleBusinessConnections,
  googleBusinessReviews,
} = setupGoogleBusinessRepo(
  () => localDb,
  supabaseHelpers,
  () => db.settings,
  () => ensureFreshSync(5000)
);

const { expenseEntries } = setupExpenseRepo(
  () => localDb,
  supabaseHelpers,
  () => db.settings,
  (maxAgeMs) => ensureFreshSync(maxAgeMs, ['shops', 'settings', 'repair_jobs', 'customers', 'devices', 'payments', 'sales'])
);

export {
  generateNextVendorCode,
  generateNextVendorTxnNumber,
  generateNextVendorVoucherNumber,
};

// Unified Database Repository
export const db = {
  // USERS
  users: {
    findByEmail: async (email) => {
      const cleanEmail = email.toLowerCase().trim();
      if (isSupabaseConfigured()) {
        const { data, error } = await getSupabase()
          .from('users')
          .select('*')
          .eq('email', cleanEmail)
          .single();
        if (error && error.code !== 'PGRST116') throw error;
        return data || null;
      }
      return (localDb.users || []).find(u => u.email.toLowerCase() === cleanEmail) || null;
    },
    findById: async (id) => {
      if (isSupabaseConfigured()) {
        const { data } = await getSupabase().from('users').select('*').eq('id', id).single();
        return data || null;
      }
      return (localDb.users || []).find(u => u.id === id) || null;
    },
    // Lightweight lookup for the auth middleware (runs on every request): never exposes password_hash
    findAuthById: async (id) => {
      if (isSupabaseConfigured()) {
        const { data } = await getSupabase()
          .from('users')
          .select('*')
          .eq('id', id)
          .single();
        if (!data) return null;
        return {
          id: data.id,
          email: data.email,
          role_id: data.role_id,
          full_name: data.full_name,
          is_active: data.is_active,
          shop_id: data.shop_id || null,
        };
      }
      const localUser = (localDb.users || []).find(u => u.id === id);
      if (!localUser) return null;
      const { password_hash, ...safe } = localUser;
      return safe;
    },
    list: async () => {
      const isVisibleUser = (u) =>
        u && u.is_active !== false && !String(u.email || '').startsWith('deleted_');
      if (isSupabaseConfigured()) {
        const { data, error } = await getSupabase()
          .from('users')
          .select('id, role_id, full_name, email, phone, is_active, created_at');
        if (error) throw error;
        return (data || []).filter(isVisibleUser);
      }
      return (localDb.users || [])
        .filter(isVisibleUser)
        .map(({ password_hash, ...u }) => u);
    },
    create: async (userData) => {
      const newUser = {
        id: uuidv4(),
        ...userData,
        email: userData.email.toLowerCase().trim(),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      };
      if (isSupabaseConfigured()) {
        const { data, error } = await getSupabase().from('users').insert(newUser).select().single();
        if (error) throw error;
        const created = data || newUser;
        localDb.users.push(created);
        saveLocalDb();
        const { password_hash: _ph, ...safeData } = created;
        return safeData;
      }
      localDb.users.push(newUser);
      saveLocalDb();
      const { password_hash, ...safe } = newUser;
      return safe;
    },
    delete: async (id, currentUserId, actorRole = null) => {
      if (id === currentUserId) {
        throw new Error('You cannot delete your own active account.');
      }
      const deletedCount = await db.users.bulkDelete([id], currentUserId, actorRole);
      return deletedCount > 0;
    },
    bulkDelete: async (ids, currentUserId, actorRole = null) => {
      const candidateIds = Array.from(new Set((ids || []).filter((id) => id && id !== currentUserId)));
      if (candidateIds.length === 0) return 0;

      const filterAllowed = (rows) =>
        (rows || []).filter(
          (u) => u && candidateIds.includes(u.id) && (actorRole === 'developer' || !actorRole || u.role_id !== 'developer')
        );

      let removedIds = [];

      if (isSupabaseConfigured()) {
        const supabase = getSupabase();
        const { data: targetRows, error: fetchErr } = await supabase
          .from('users')
          .select('id, email, role_id')
          .in('id', candidateIds);
        if (fetchErr) throw fetchErr;

        const deletableRows = filterAllowed(targetRows);
        const deletableIds = deletableRows.map((u) => u.id);
        if (deletableIds.length === 0) return 0;

        const { error: batchDeleteErr } = await supabase
          .from('users')
          .delete()
          .in('id', deletableIds);

        if (!batchDeleteErr) {
          removedIds = deletableIds;
        } else {
          // Fall back row-by-row so foreign-key constrained accounts are revoked & scrubbed cleanly
          for (const target of deletableRows) {
            const { error: singleErr } = await supabase
              .from('users')
              .delete()
              .eq('id', target.id);
            if (!singleErr) {
              removedIds.push(target.id);
              continue;
            }
            if (singleErr.code === '23503') {
              const scrubbedEmail = `deleted_${Date.now()}_${String(target.id).slice(0, 8)}@deleted.local`;
              const { error: scrubErr } = await supabase
                .from('users')
                .update({
                  is_active: false,
                  email: scrubbedEmail,
                  password_hash: '!ACCOUNT_DELETED!',
                  updated_at: new Date().toISOString(),
                })
                .eq('id', target.id);
              if (scrubErr) throw scrubErr;
              removedIds.push(target.id);
            } else {
              throw singleErr;
            }
          }
        }
      } else {
        removedIds = filterAllowed(localDb.users).map((u) => u.id);
      }

      if (removedIds.length > 0) {
        const removedSet = new Set(removedIds);
        localDb.users = (localDb.users || []).filter((u) => !removedSet.has(u.id));
        saveLocalDb();
      }

      return removedIds.length;
    }
  },

  // SHOPS
  shops: {
    isOnlyShop: async (shopId) => {
      let shops = localDb.shops || [];
      if (isSupabaseConfigured()) {
        const { data, error } = await getSupabase().from('shops').select('id').limit(2);
        if (error) throw error;
        shops = data || [];
      }
      return shops.length === 1 && shops[0].id === shopId;
    },
    findById: async (shopId) => {
      if (!shopId) return null;
      if (isSupabaseConfigured()) {
        try {
          const { data, error } = await getSupabase().from('shops').select('*').eq('id', shopId).maybeSingle();
          if (!error && data) {
            const primary = await db.shops.getProfile();
            return primary?.id === data.id ? primary : { ...data };
          }
        } catch (_) {}
      }
      const localMatch = (localDb.shops || []).find((s) => s.id === shopId);
      return localMatch ? { ...localMatch } : null;
    },
    list: async () => {
      if (isSupabaseConfigured()) {
        try {
          const { data, error } = await getSupabase().from('shops').select('*').order('created_at', { ascending: true });
          if (!error && Array.isArray(data) && data.length > 0) {
            return data;
          }
        } catch (_) {}
      }
      return [...(localDb.shops || [])];
    },
    create: async (shopData = {}) => {
      const nowIso = new Date().toISOString();
      const newShop = {
        id: shopData.id || uuidv4(),
        name: shopData.name || '',
        tagline: shopData.tagline || '',
        logo_url: shopData.logo_url || '',
        phone: shopData.phone || '',
        email: shopData.email || '',
        address: shopData.address || '',
        city: shopData.city || '',
        state: shopData.state || '',
        postal_code: shopData.postal_code || '',
        country: shopData.country || 'India',
        tax_number: shopData.tax_number || '',
        website: shopData.website || '',
        currency: shopData.currency || 'INR',
        currency_symbol: shopData.currency_symbol || '₹',
        warranty_terms: shopData.warranty_terms || '',
        terms_conditions: shopData.terms_conditions || '',
        created_at: nowIso,
        updated_at: nowIso,
      };
      localDb.shops = localDb.shops || [];
      if (!localDb.shops.some((s) => s.id === newShop.id)) {
        localDb.shops.push(newShop);
      }
      if (isSupabaseConfigured()) {
        await safeSupabaseUpsert('shops', newShop, 'id');
      }
      return newShop;
    },
    getProfile: async () => {
      let profile = null;
      if (isSupabaseConfigured()) {
        const { data } = await getSupabase().from('shops').select('*').limit(1).single();
        profile = data ? { ...data } : null;
      } else {
        profile = (localDb.shops && localDb.shops[0]) ? { ...localDb.shops[0] } : null;
      }
      if (!profile) return null;

      try {
        const extra = await db.settings.get('shop_profile_extra');
        if (extra && typeof extra === 'object') {
          profile = { ...profile, ...extra };
        }
      } catch (err) {
        // ignore fallback
      }

      if (localDb.shops && localDb.shops[0]) {
        localDb.shops[0] = { ...localDb.shops[0], ...profile };
      }

      return profile;
    },
    updateProfile: async (updates) => {
      const extraFields = ['instagram_qr_url', 'logo_url_dark', 'instagram_url', 'facebook_url', 'bank_details', 'google_review_url'];
      const validShopUpdates = { ...updates };
      const currentExtra = (await db.settings.get('shop_profile_extra')) || {};
      const extraUpdates = {};
      for (const field of extraFields) {
        delete validShopUpdates[field];
        if (updates[field] !== undefined) extraUpdates[field] = updates[field];
      }
      let savedProfile = localDb.shops?.[0] || null;
      let previousStoredProfile = null;
      if (isSupabaseConfigured()) {
        const current = (await getSupabase().from('shops').select('*').limit(1).single()).data;
        if (!current) throw new AppError('Shop profile not found.', 404, 'SHOP_NOT_FOUND');
        previousStoredProfile = current;

        const allowedCols = new Set([
          'name',
          'tagline',
          'logo_url',
          'phone',
          'email',
          'address',
          'city',
          'state',
          'postal_code',
          'country',
          'tax_number',
          'website',
          'currency',
          'currency_symbol',
          'warranty_terms',
          'terms_conditions',
        ]);

        const dbPayload = { updated_at: new Date().toISOString() };
        for (const [k, v] of Object.entries(validShopUpdates)) {
          if (allowedCols.has(k)) {
            dbPayload[k] = v;
          }
        }

        const { data, error } = await getSupabase()
          .from('shops')
          .update(dbPayload)
          .eq('id', current.id)
          .select()
          .single();
        if (error) throw error;

        savedProfile = data;
      }
      if (!savedProfile) throw new AppError('Shop profile not found.', 404, 'SHOP_NOT_FOUND');
      const savedExtra = { ...currentExtra, ...extraUpdates };
      if (Object.keys(extraUpdates).length > 0) {
        try {
          await db.settings.set('shop_profile_extra', savedExtra, 'Shop logos, social links, QR and bank details');
        } catch (error) {
          if (previousStoredProfile) {
            const rollback = {};
            for (const key of Object.keys(validShopUpdates)) {
              if (Object.hasOwn(previousStoredProfile, key) && !['id', 'created_at'].includes(key)) rollback[key] = previousStoredProfile[key];
            }
            const result = await getSupabase().from('shops').update(rollback).eq('id', previousStoredProfile.id).select().single();
            if (result.error) throw new AppError('The profile was only partially saved. Refresh to check the saved details before retrying.', 503, 'SHOP_PROFILE_PARTIAL_SAVE');
          }
          throw error;
        }
      }
      const profile = { ...savedProfile, ...validShopUpdates, ...savedExtra, updated_at: new Date().toISOString() };
      if (localDb.shops?.[0]) localDb.shops[0] = profile;
      return profile;
    },
  },

  // CUSTOMERS
  customers: {
    matchPhone: async (digits, shopId) => {
      await ensureFreshSync(5000, ['customers', 'shops']);
      const onlyShopId = localDb.shops?.length === 1 ? localDb.shops[0].id : null;
      const staffShop = shopId || onlyShopId;
      if (!staffShop) return [];
      const matches = [];
      for (const customer of localDb.customers || []) {
        if ((customer.shop_id || onlyShopId) !== staffShop) continue;
        const phones = [customer.phone, customer.whatsapp_number, customer.alternate_phone, customer.alternate_whatsapp]
          .map(value => String(value ?? '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, ''));
        if (phones.some(number => number.includes(digits))) {
          const rank = phones[0] === digits ? 0 : phones.includes(digits) ? 1 : 2;
          matches.push({ customer, rank });
        }
      }
      return matches.sort((a, b) => a.rank - b.rank || (a.customer.full_name || '').localeCompare(b.customer.full_name || ''))
        .slice(0, 20).map(match => match.customer);
    },
    findByEmail: async (email) => {
      const address = email.trim().toLowerCase();
      if (!isSupabaseConfigured()) {
        return (localDb.customers || []).filter(row => row.email?.trim().toLowerCase() === address);
      }
      // Pass the value as its own filter parameter, never as a PostgREST .or() expression.
      const pattern = address.replace(/[\\%_]/g, '\\$&');
      const { data, error } = await getSupabase().from('customers')
        .select('*')
        .ilike('email', pattern);
      if (error) throw error;
      return (data || []).filter(row => row.email?.trim().toLowerCase() === address);
    },
    list: async ({ search = '', startDate = '', endDate = '', limit = 50, offset = 0 } = {}) => {
      if (isSupabaseConfigured()) {
        let query = getSupabase().from('customers').select('*', { count: 'exact' });
        if (search) {
          query = query.or(`full_name.ilike.%${search}%,phone.ilike.%${search}%,email.ilike.%${search}%`);
        }
        if (startDate) {
          query = query.gte('created_at', startDate.length === 10 ? `${startDate}T00:00:00` : startDate);
        }
        if (endDate) {
          query = query.lte('created_at', endDate.length === 10 ? `${endDate}T23:59:59.999` : endDate);
        }
        const { data, count, error } = await query.range(offset, offset + limit - 1).order('created_at', { ascending: false });
        if (error) throw error;
        return { customers: data || [], total: count || 0 };
      }

      let filtered = [...(localDb.customers || [])];

      if (startDate) {
        const startObj = startDate.length === 10 ? new Date(`${startDate}T00:00:00`) : new Date(startDate);
        const startTime = startObj.getTime();
        if (!isNaN(startTime)) {
          filtered = filtered.filter(c => {
            if (!c.created_at) return false;
            const t = new Date(c.created_at).getTime();
            return !isNaN(t) && t >= startTime;
          });
        }
      }
      if (endDate) {
        const endObj = endDate.length === 10 ? new Date(`${endDate}T23:59:59.999`) : new Date(endDate);
        const endTime = endObj.getTime();
        if (!isNaN(endTime)) {
          filtered = filtered.filter(c => {
            if (!c.created_at) return false;
            const t = new Date(c.created_at).getTime();
            return !isNaN(t) && t <= endTime;
          });
        }
      }

      if (search) {
        const q = search.toLowerCase();
        filtered = filtered.filter(c =>
          (c.full_name && c.full_name.toLowerCase().includes(q)) ||
          (c.phone && c.phone.includes(q)) ||
          (c.email && c.email.toLowerCase().includes(q)) ||
          (c.customer_code && c.customer_code.toLowerCase().includes(q))
        );
      }
      filtered.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      const total = filtered.length;
      return { customers: filtered.slice(offset, offset + limit), total };
    },
    findById: async (id) => {
      if (isSupabaseConfigured()) {
        const { data } = await getSupabase().from('customers').select('*').eq('id', id).single();
        return data || null;
      }
      return (localDb.customers || []).find(c => c.id === id) || null;
    },
    create: async (customerData) => {
      let nextSeq = 1;
      if (isSupabaseConfigured()) {
        const { data } = await getSupabase()
          .from('customers')
          .select('customer_code')
          .like('customer_code', 'CUST-%')
          .order('customer_code', { ascending: false })
          .limit(1);
        if (data && data.length > 0 && data[0].customer_code) {
          const num = parseInt(data[0].customer_code.replace('CUST-', ''), 10) || 0;
          nextSeq = num + 1;
        }
      } else {
        const existingCodes = (localDb.customers || [])
          .map(c => c.customer_code)
          .filter(code => code && code.startsWith('CUST-'));
        let highest = 0;
        for (const code of existingCodes) {
          const num = parseInt(code.replace('CUST-', ''), 10) || 0;
          if (num > highest) highest = num;
        }
        nextSeq = highest + 1;
      }

      const newCustomer = {
        id: uuidv4(),
        customer_code: `CUST-${String(nextSeq).padStart(4, '0')}`,
        ...customerData,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      };
      localDb.customers.push(newCustomer);
      saveLocalDb();
      if (isSupabaseConfigured()) {
        const inserted = await safeSupabaseInsert('customers', newCustomer);
        if (Array.isArray(inserted) && inserted[0]) {
          return inserted[0];
        }
      }
      return newCustomer;
    },
    update: async (id, updates) => {
      const idx = (localDb.customers || []).findIndex(c => c.id === id);
      if (idx !== -1) {
        localDb.customers[idx] = { ...localDb.customers[idx], ...updates, updated_at: new Date().toISOString() };
      }
      if (isSupabaseConfigured()) {
        const updated = await safeSupabaseUpdate('customers', id, { ...updates, updated_at: new Date().toISOString() });
        if (Array.isArray(updated) && updated[0]) {
          return updated[0];
        }
      }
      return idx !== -1 ? localDb.customers[idx] : null;
    },
    delete: async (id, deletedBy = 'Staff') => {
      let idx = (localDb.customers || []).findIndex(c => c.id === id);
      if (idx === -1 && isSupabaseConfigured()) {
        try {
          const supabase = getSupabase();
          if (supabase) {
            const { data: cData } = await supabase.from('customers').select('*').eq('id', id).maybeSingle();
            if (cData) {
              localDb.customers = localDb.customers || [];
              localDb.customers.push(cData);
              idx = localDb.customers.length - 1;
            }
          }
        } catch (_) {}
      }
      if (idx === -1) return false;
      const customer = localDb.customers[idx];

      try {
        if (db?.recycle_bin) {
          await db.recycle_bin.add({
            entity_type: 'customer',
            original_id: id,
            title: `Customer: ${customer.full_name || 'Customer'}`,
            subtitle: `Phone: ${customer.phone || 'N/A'} • Email: ${customer.email || 'N/A'} • City: ${customer.city || 'N/A'}`,
            data: { customer: { ...customer } },
            deleted_by: deletedBy,
          });
        }
      } catch (err) {
        console.warn("Recycle bin archive customer warning:", safeErrorDetails(err));
      }

      localDb.customers.splice(idx, 1);
      saveLocalDb();
      await safeSupabaseDelete('customers', id);
      return true;
    },
    bulkDelete: async (ids = [], force = false, deletedBy = 'Staff') => {
      if (!Array.isArray(ids) || ids.length === 0) return 0;
      let count = 0;
      for (const id of ids) {
        if (force) {
          // Remove associated jobs
          const customerJobs = (localDb.repair_jobs || []).filter(j => j.customer_id === id);
          for (const cj of customerJobs) {
            await db.jobs.delete(cj.id, deletedBy);
          }
        }
        const deleted = await db.customers.delete(id, deletedBy);
        if (deleted) count++;
      }
      return count;
    }
  },

  // DEVICES
  devices: {
    findById: async (id) => {
      if (isSupabaseConfigured()) {
        const { data } = await getSupabase().from('devices').select('*').eq('id', id).single();
        return data || null;
      }
      return (localDb.devices || []).find(d => d.id === id) || null;
    },
    listByCustomerId: async (customerId) => {
      if (isSupabaseConfigured()) {
        const { data } = await getSupabase().from('devices').select('*').eq('customer_id', customerId);
        return data || [];
      }
      return (localDb.devices || []).filter(d => d.customer_id === customerId);
    },
    create: async (deviceData) => {
      const newDevice = {
        id: uuidv4(),
        ...deviceData,
        invoice_date: deviceData.invoice_date || null,
        expiry_date: deviceData.expiry_date || null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      };
      localDb.devices.push(newDevice);
      if (isSupabaseConfigured()) {
        const inserted = await safeSupabaseInsert('devices', newDevice);
        if (Array.isArray(inserted) && inserted[0]) {
          return inserted[0];
        }
      }
      return newDevice;
    },
    update: async (id, updates) => {
      const idx = (localDb.devices || []).findIndex(d => d.id === id);
      if (idx !== -1) {
        localDb.devices[idx] = { ...localDb.devices[idx], ...updates, updated_at: new Date().toISOString() };
      }
      if (isSupabaseConfigured()) {
        const updated = await safeSupabaseUpdate('devices', id, { ...updates, updated_at: new Date().toISOString() });
        if (Array.isArray(updated) && updated[0]) {
          return updated[0];
        }
      }
      return idx !== -1 ? localDb.devices[idx] : null;
    }
  },

  // REPAIR JOBS
  jobs: {
    refreshDetails: () => ensureFreshSync(5000, JOB_DETAIL_TABLES),
    list: async ({ status, customerId, technicianId, search, startDate, endDate, limit = 50, offset = 0, sortBy = 'created_at', sortDir = 'desc', hydrateLimit = Infinity } = {}) => {
      await ensureFreshSync(5000, JOB_LIST_TABLES);
      // In local engine
      let jobs = [...(localDb.repair_jobs || [])];

      if (status) {
        jobs = jobs.filter(j => j.status === status);
      }
      if (customerId) {
        jobs = jobs.filter(j => j.customer_id === customerId);
      }
      if (technicianId) {
        jobs = jobs.filter(j => j.assigned_technician_id === technicianId);
      }
      if (startDate) {
        const startObj = startDate.length === 10 ? new Date(`${startDate}T00:00:00`) : new Date(startDate);
        const startTime = startObj.getTime();
        if (!isNaN(startTime)) {
          jobs = jobs.filter(j => {
            if (!j.created_at) return false;
            const t = new Date(j.created_at).getTime();
            return !isNaN(t) && t >= startTime;
          });
        }
      }
      if (endDate) {
        const endObj = endDate.length === 10 ? new Date(`${endDate}T23:59:59.999`) : new Date(endDate);
        const endTime = endObj.getTime();
        if (!isNaN(endTime)) {
          jobs = jobs.filter(j => {
            if (!j.created_at) return false;
            const t = new Date(j.created_at).getTime();
            return !isNaN(t) && t <= endTime;
          });
        }
      }

      // Lookup maps built once per call (O(n)) instead of scanning every table for every job.
      // indexFirstBy keeps the FIRST match per key, exactly like Array.prototype.find did;
      // groupBy keeps original order, exactly like Array.prototype.filter did.
      const customersById = indexFirstBy(localDb.customers, 'id');
      const devicesById = indexFirstBy(localDb.devices, 'id');

      // Search needs only customer/device fields. Defer warranty calculation and
      // response-object allocation until after pagination for ordinary sort keys.
      if (search) {
        const q = search.toLowerCase();
        jobs = jobs.filter(j => {
          const customer = customersById.get(j.customer_id) || {};
          const device = devicesById.get(j.device_id) || {};
          return (
            (j.job_number && j.job_number.toLowerCase().includes(q)) ||
            (customer.full_name && customer.full_name.toLowerCase().includes(q)) ||
            (customer.phone && customer.phone.includes(q)) ||
            (customer.whatsapp_number && customer.whatsapp_number.includes(q)) ||
            (customer.alternate_phone && customer.alternate_phone.includes(q)) ||
            (customer.alternate_whatsapp && customer.alternate_whatsapp.includes(q)) ||
            (device.model && device.model.toLowerCase().includes(q)) ||
            (device.imei && device.imei.toLowerCase().includes(q)) ||
            (j.customer_complaint && j.customer_complaint.toLowerCase().includes(q))
          );
        });
      }
      const createdTimes = sortBy === 'created_at'
        ? new Map(jobs.map(job => [job, new Date(job.created_at).getTime()]))
        : null;
      const compareJobs = (a, b) => {
        let valA = a[sortBy];
        let valB = b[sortBy];
        if (createdTimes) {
          valA = createdTimes.get(a);
          valB = createdTimes.get(b);
        }
        if (sortDir === 'asc') return valA > valB ? 1 : -1;
        return valA < valB ? 1 : -1;
      };
      const total = jobs.length;
      // These fields are calculated below, so preserve their existing sort semantics.
      const needsHydratedSort = ['warranty_days', 'customer', 'device', 'technician'].includes(sortBy);
      if (!needsHydratedSort) jobs = jobs.sort(compareJobs).slice(offset, offset + limit);

      const usersById = indexFirstBy(localDb.users, 'id');
      const estimateByJobId = indexFirstBy(localDb.repair_estimates, 'job_id');
      const itemsByEstimateId = groupBy(localDb.repair_estimate_items, 'estimate_id');

      // Populate joined customer & device
      const hydrateCount = needsHydratedSort ? jobs.length : Math.min(hydrateLimit, jobs.length);
      let populated = (hydrateCount === jobs.length ? jobs : jobs.slice(0, hydrateCount)).map(j => {
        const customer = customersById.get(j.customer_id) || {};
        const device = devicesById.get(j.device_id) || {};
        const tech = usersById.get(j.assigned_technician_id) || null;

        // Dynamic warranty days calculation based on estimate items
        let effectiveWarrantyDays = 0;
        const est = estimateByJobId.get(j.id);
        if (est) {
          const estItems = itemsByEstimateId.get(est.id) || [];
          const warranties = estItems
            .map(it => it.warranty)
            .filter(w => w !== undefined && w !== null && String(w).trim() !== '');
          if (warranties.length > 0) {
            let maxDays = -1;
            for (const w of warranties) {
              const d = parseWarrantyDays(w);
              if (d > maxDays) maxDays = d;
            }
            if (maxDays >= 0) {
              effectiveWarrantyDays = maxDays;
            }
          } else if (j.warranty_days && j.status === 'DELIVERED') {
            effectiveWarrantyDays = Number(j.warranty_days);
          }
        } else if (j.status === 'DELIVERED' && j.warranty_days) {
          effectiveWarrantyDays = Number(j.warranty_days);
        }

        return {
          ...j,
          warranty_days: effectiveWarrantyDays,
          customer: {
            id: customer.id,
            full_name: customer.full_name,
            phone: customer.phone,
            email: customer.email,
            whatsapp_number: customer.whatsapp_number,
            alternate_phone: customer.alternate_phone || '',
            alternate_whatsapp: customer.alternate_whatsapp || '',
            gender: customer.gender || 'male',
            user_type: customer.user_type || 'End User',
            address: customer.address || '',
            city: customer.city || '',
            state: customer.state || '',
            postal_code: customer.postal_code || ''
          },
          device: {
            id: device.id,
            brand: device.brand,
            model: device.model,
            imei: device.imei,
            color: device.color,
            serial_number: device.serial_number || '',
            storage_capacity: device.storage_capacity || '',
            invoice_date: device.invoice_date || '',
            invoice_number: device.invoice_number || '',
            expiry_date: device.expiry_date || '',
            cosmetic_condition: device.cosmetic_condition || ''
          },
          technician: tech ? { id: tech.id, full_name: tech.full_name } : null
        };
      });

      if (needsHydratedSort) populated = populated.sort(compareJobs).slice(offset, offset + limit);
      else if (hydrateCount < jobs.length) populated = populated.concat(jobs.slice(hydrateCount));
      return { jobs: populated, total };
    },

    findById: async (id) => {
      let job = (localDb.repair_jobs || []).find(j => j.id === id || j.job_number === id || j.approval_token === id);
      if (!job && isSupabaseConfigured()) {
        try {
          const supabase = getSupabase();
          if (supabase) {
            const { data: sbJob } = await supabase
              .from('repair_jobs')
              .select('*')
              .or(`id.eq.${id},job_number.eq.${id},approval_token.eq.${id}`)
              .maybeSingle();
            if (sbJob) {
              if (sbJob.status === 'RETURNED_UNREPAIRED') sbJob.status = 'CANCELLED';
              localDb.repair_jobs = localDb.repair_jobs || [];
              localDb.repair_jobs.push(sbJob);
              job = sbJob;
            }
          }
        } catch (_) {}
      }
      if (!job) return null;

      const customer = (localDb.customers || []).find(c => c.id === job.customer_id) || null;
      const device = (localDb.devices || []).find(d => d.id === job.device_id) || null;
      const technician = (localDb.users || []).find(u => u.id === job.assigned_technician_id) || null;
      const createdBy = (localDb.users || []).find(u => u.id === job.created_by_user_id) || null;
      const diagnosis = (localDb.diagnoses || []).find(d => d.job_id === job.id) || null;
      const estimate = (localDb.repair_estimates || []).find(e => e.job_id === job.id) || null;
      const estimateItems = estimate
        ? (localDb.repair_estimate_items || []).filter(ei => ei.estimate_id === estimate.id)
        : [];
      const partsUsed = (localDb.repair_job_parts || []).filter(p => p.job_id === job.id);
      const laborItems = (localDb.repair_job_labor || []).filter(l => l.job_id === job.id);
      const tests = (localDb.repair_tests || []).filter(t => t.job_id === job.id);
      const payments = (localDb.payments || []).filter(p => p.job_id === job.id);
      const invoice = (localDb.invoices || []).find(inv => inv.job_id === job.id) || null;
      const attachments = (localDb.attachments || []).filter(att => att.job_id === job.id);
      const history = (localDb.job_status_history || [])
        .filter(h => h.job_id === job.id)
        .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

      const warrantyParts = (Array.isArray(job.warranty_parts) && job.warranty_parts.length > 0)
        ? job.warranty_parts
        : (Array.isArray(job.device_condition?.warranty_parts)
            ? job.device_condition.warranty_parts
            : []);

      const warrantyHistory = (Array.isArray(job.warranty_history) && job.warranty_history.length > 0)
        ? job.warranty_history
        : (Array.isArray(job.device_condition?.warranty_history)
            ? job.device_condition.warranty_history
            : []);

      return {
        ...job,
        warranty_parts: warrantyParts,
        warranty_history: warrantyHistory,
        customer,
        device,
        technician: technician ? { id: technician.id, full_name: technician.full_name, email: technician.email } : null,
        created_by: createdBy ? { id: createdBy.id, full_name: createdBy.full_name } : null,
        diagnosis,
        estimate: estimate ? { ...estimate, items: estimateItems } : null,
        parts_used: partsUsed,
        labor_items: laborItems,
        tests,
        payments,
        invoice,
        attachments,
        history
      };
    },

    create: async ({ jobData, userId }) => {
      const jobNumber = await generateNextJobNumber({ reserve: true });
      const approvalToken = uuidv4();
      const shop = (localDb.shops && localDb.shops[0]) || {};

      const newJob = {
        id: uuidv4(),
        job_number: jobNumber,
        shop_id: shop.id || 'a0000000-0000-0000-0000-000000000001',
        customer_id: jobData.customer_id,
        device_id: jobData.device_id,
        assigned_technician_id: jobData.assigned_technician_id || null,
        created_by_user_id: userId,
        status: 'RECEIVED',
        priority: jobData.priority || 'NORMAL',
        service_type: jobData.service_type || 'Pending',
        customer_complaint: jobData.customer_complaint,
        device_condition: jobData.device_condition || {},
        accessories_received: jobData.accessories_received || [],
        subtotal: 0.00,
        discount: 0.00,
        discount_type: 'AMOUNT',
        discount_value: 0.00,
        tax_rate: 8.25,
        tax_amount: 0.00,
        total_amount: 0.00,
        paid_amount: 0.00,
        balance_due: 0.00,
        payment_status: 'UNPAID',
        is_warranty_claim: false,
        reopen_count: 0,
        customer_tested_device: false,
        customer_acceptance_confirmed: false,
        customer_signature: null,
        delivery_notes: null,
        delivered_at: null,
        delivered_by_user_id: null,
        approval_token: approvalToken,
        approval_status: 'PENDING',
        approval_decision_at: null,
        rejection_reason: null,
        warranty_days: 0,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      };

      await insertNumberedRecord('repair_jobs', newJob, 'job_number', () => generateNextJobNumber({ reserve: true }));
      localDb.repair_jobs.push(newJob);

      // Create initial timeline event
      localDb.job_status_history.push({
        id: uuidv4(),
        job_id: newJob.id,
        from_status: null,
        to_status: 'RECEIVED',
        action_title: 'Device Received & Job Sheet Created',
        notes: `Device accepted into shop service. Assigned Job #${newJob.job_number}. Customer complaint: "${jobData.customer_complaint}".`,
        performed_by_user_id: userId,
        created_at: new Date().toISOString()
      });

      // Initialize standard quality test checklist for this job
      const standardTests = [
        { key: 'power_on', label: 'Device Powers On' },
        { key: 'display', label: 'Display & Color Quality' },
        { key: 'touch', label: 'Touchscreen Responsiveness' },
        { key: 'charging', label: 'Charging Port & Current Draw' },
        { key: 'camera_rear', label: 'Rear Main Camera & Focus' },
        { key: 'camera_front', label: 'Front Camera' },
        { key: 'speaker_loud', label: 'Loudspeaker / Media Audio' },
        { key: 'speaker_ear', label: 'Earpiece Speaker' },
        { key: 'microphone', label: 'Microphone & Noise Cancelling' },
        { key: 'wifi', label: 'Wi-Fi Connection & Signal' },
        { key: 'bluetooth', label: 'Bluetooth Pairing' },
        { key: 'sim_network', label: 'SIM Card & Cellular Network' },
        { key: 'biometrics', label: 'Fingerprint / Face ID' },
        { key: 'buttons', label: 'Physical Buttons (Power/Volume)' },
        { key: 'battery_health', label: 'Battery Health & Charge Hold' },
        { key: 'sensors', label: 'Proximity Sensor & Accelerometer' }
      ];

      for (const t of standardTests) {
        localDb.repair_tests.push({
          id: uuidv4(),
          job_id: newJob.id,
          test_key: t.key,
          test_label: t.label,
          result: 'NOT_TESTED',
          notes: '',
          tested_by_user_id: null,
          tested_at: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        });
      }

      saveLocalDb();

      // Persist to Supabase PostgreSQL
      const firstHistory = (localDb.job_status_history || []).find(h => h.job_id === newJob.id);
      if (firstHistory) await safeSupabaseInsert('job_status_history', firstHistory);
      const testsToInsert = (localDb.repair_tests || []).filter(t => t.job_id === newJob.id);
      if (testsToInsert.length > 0) await safeSupabaseInsert('repair_tests', testsToInsert);

      return newJob;
    },

    update: async (id, updates) => {
      const idx = (localDb.repair_jobs || []).findIndex(j => j.id === id);
      if (idx === -1) return null;
      localDb.repair_jobs[idx] = {
        ...localDb.repair_jobs[idx],
        ...updates,
        updated_at: new Date().toISOString()
      };
      saveLocalDb();
      await safeSupabaseUpdate('repair_jobs', id, updates);
      return localDb.repair_jobs[idx];
    },

    delete: async (id, deletedBy = 'Staff') => {
      let idx = (localDb.repair_jobs || []).findIndex(j => j.id === id);
      if (idx === -1 && isSupabaseConfigured()) {
        try {
          const supabase = getSupabase();
          if (supabase) {
            const { data: sbJob } = await supabase.from('repair_jobs').select('*').eq('id', id).maybeSingle();
            if (sbJob) {
              localDb.repair_jobs = localDb.repair_jobs || [];
              localDb.repair_jobs.push(sbJob);
              idx = localDb.repair_jobs.length - 1;
            }
          }
        } catch (_) {}
      }
      if (idx === -1) return false;

      const job = localDb.repair_jobs[idx];
      let customer = (localDb.customers || []).find(c => c.id === job.customer_id);
      let device = (localDb.devices || []).find(d => d.id === job.device_id);

      if ((!customer || !device) && isSupabaseConfigured()) {
        try {
          const supabase = getSupabase();
          if (supabase) {
            if (!customer && job.customer_id) {
              const { data: cData } = await supabase.from('customers').select('*').eq('id', job.customer_id).maybeSingle();
              if (cData) customer = cData;
            }
            if (!device && job.device_id) {
              const { data: dData } = await supabase.from('devices').select('*').eq('id', job.device_id).maybeSingle();
              if (dData) device = dData;
            }
          }
        } catch (_) {}
      }

      let tests = (localDb.repair_tests || []).filter(t => t.job_id === id);
      let diagnoses = (localDb.diagnoses || []).filter(d => d.job_id === id);
      let statusHistory = (localDb.job_status_history || []).filter(h => h.job_id === id);
      let estimates = (localDb.repair_estimates || []).filter(e => e.job_id === id);
      let estimateIds = new Set(estimates.map(e => e.id));
      let estimateItems = (localDb.repair_estimate_items || []).filter(i => estimateIds.has(i.estimate_id));
      let invoices = (localDb.invoices || []).filter(i => i.job_id === id);
      let invoiceIds = new Set(invoices.map(i => i.id));
      let invoiceItems = (localDb.invoice_items || []).filter(i => invoiceIds.has(i.invoice_id));
      let payments = (localDb.payments || []).filter(p => p.job_id === id);

      if (isSupabaseConfigured()) {
        try {
          const supabase = getSupabase();
          if (supabase) {
            if (tests.length === 0) {
              const { data } = await supabase.from('repair_tests').select('*').eq('job_id', id);
              if (data && data.length > 0) tests = data;
            }
            if (diagnoses.length === 0) {
              const { data } = await supabase.from('diagnoses').select('*').eq('job_id', id);
              if (data && data.length > 0) diagnoses = data;
            }
            if (statusHistory.length === 0) {
              const { data } = await supabase.from('job_status_history').select('*').eq('job_id', id);
              if (data && data.length > 0) statusHistory = data;
            }
            if (estimates.length === 0) {
              const { data } = await supabase.from('repair_estimates').select('*').eq('job_id', id);
              if (data && data.length > 0) {
                estimates = data;
                estimateIds = new Set(estimates.map(e => e.id));
              }
            }
            if (estimateIds.size > 0 && estimateItems.length === 0) {
              const { data } = await supabase.from('repair_estimate_items').select('*').in('estimate_id', Array.from(estimateIds));
              if (data && data.length > 0) estimateItems = data;
            }
            if (invoices.length === 0) {
              const { data } = await supabase.from('invoices').select('*').eq('job_id', id);
              if (data && data.length > 0) {
                invoices = data;
                invoiceIds = new Set(invoices.map(i => i.id));
              }
            }
            if (invoiceIds.size > 0 && invoiceItems.length === 0) {
              const { data } = await supabase.from('invoice_items').select('*').in('invoice_id', Array.from(invoiceIds));
              if (data && data.length > 0) invoiceItems = data;
            }
            if (payments.length === 0) {
              const { data } = await supabase.from('payments').select('*').eq('job_id', id);
              if (data && data.length > 0) payments = data;
            }
          }
        } catch (_) {}
      }

      // Archive into Recycle Bin
      try {
        if (db?.recycle_bin) {
          await db.recycle_bin.add({
            entity_type: 'job',
            original_id: id,
            title: `Job #${job.job_number || 'JOB'} — ${device ? `${device.brand} ${device.model}` : 'Device Repair'}`,
            subtitle: `Customer: ${customer?.full_name || 'Walk-in'} • Problem: ${job.problem_description || 'General Repair'} • Amount: ₹${job.total_amount || 0}`,
            data: {
              job: { ...job },
              device: device ? { ...device } : null,
              tests,
              diagnoses,
              statusHistory,
              estimates,
              estimateItems,
              invoices,
              invoiceItems,
              payments,
            },
            deleted_by: deletedBy,
          });
        }
      } catch (err) {
        console.warn("Recycle bin archive job warning:", safeErrorDetails(err));
      }

      // Remove from repair_jobs
      localDb.repair_jobs.splice(idx, 1);

      // Clean up related records from active state
      localDb.repair_tests = (localDb.repair_tests || []).filter(t => t.job_id !== id);
      localDb.diagnoses = (localDb.diagnoses || []).filter(d => d.job_id !== id);
      localDb.job_status_history = (localDb.job_status_history || []).filter(h => h.job_id !== id);
      localDb.repair_estimates = (localDb.repair_estimates || []).filter(e => e.job_id !== id);
      localDb.repair_estimate_items = (localDb.repair_estimate_items || []).filter(i => !estimateIds.has(i.estimate_id));
      localDb.invoices = (localDb.invoices || []).filter(i => i.job_id !== id);
      localDb.invoice_items = (localDb.invoice_items || []).filter(i => !invoiceIds.has(i.invoice_id));
      localDb.payments = (localDb.payments || []).filter(p => p.job_id !== id);
      localDb.notifications = (localDb.notifications || []).filter(n => n.job_id !== id);
      localDb.attachments = (localDb.attachments || []).filter(a => a.job_id !== id);

      saveLocalDb();

      // Delete from Supabase PostgreSQL in foreign-key dependency order
      try {
        if (estimateIds.size > 0) {
          await safeSupabaseDelete('repair_estimate_items', Array.from(estimateIds), 'estimate_id');
        }
        if (invoiceIds.size > 0) {
          await safeSupabaseDelete('invoice_items', Array.from(invoiceIds), 'invoice_id');
        }
        await safeSupabaseDelete('repair_estimates', id, 'job_id');
        await safeSupabaseDelete('invoices', id, 'job_id');
        await safeSupabaseDelete('payments', id, 'job_id');
        await safeSupabaseDelete('repair_tests', id, 'job_id');
        await safeSupabaseDelete('diagnoses', id, 'job_id');
        await safeSupabaseDelete('job_status_history', id, 'job_id');
        await safeSupabaseDelete('attachments', id, 'job_id');
        await safeSupabaseDelete('notifications', id, 'job_id');
        await safeSupabaseDelete('repair_jobs', id, 'id');
      } catch (sbErr) {
        console.warn("Supabase job delete notice:", safeErrorDetails(sbErr));
      }

      return true;
    },

    updateStatus: async (id, newStatus, actionTitle, notes, userId) => {
      const idx = (localDb.repair_jobs || []).findIndex(j => j.id === id);
      if (idx === -1) return null;
      const oldStatus = localDb.repair_jobs[idx].status;

      localDb.repair_jobs[idx].status = newStatus;
      localDb.repair_jobs[idx].updated_at = new Date().toISOString();

      const historyRecord = {
        id: uuidv4(),
        job_id: id,
        from_status: oldStatus,
        to_status: newStatus,
        action_title: actionTitle,
        notes: notes || '',
        performed_by_user_id: userId || null,
        created_at: new Date().toISOString()
      };
      localDb.job_status_history.push(historyRecord);

      saveLocalDb();

      await safeSupabaseUpdate('repair_jobs', id, { status: newStatus, updated_at: new Date().toISOString() });
      await safeSupabaseInsert('job_status_history', historyRecord);

      return localDb.repair_jobs[idx];
    },

    bulkDelete: async (ids = [], deletedBy = 'Staff') => {
      if (!Array.isArray(ids) || ids.length === 0) return 0;
      let count = 0;
      for (const id of ids) {
        const deleted = await db.jobs.delete(id, deletedBy);
        if (deleted) count++;
      }
      return count;
    },

    bulkUpdateStatus: async ({ ids = [], status, actionTitle, notes, userId }) => {
      if (!Array.isArray(ids) || ids.length === 0 || !status) return [];
      const updatedList = [];
      const defaultTitle = actionTitle || `Bulk Status Update to ${status}`;
      for (const id of ids) {
        const updated = await db.jobs.updateStatus(id, status, defaultTitle, notes || 'Updated via batch bulk action.', userId);
        if (updated) updatedList.push(updated);
      }
      return updatedList;
    }
  },

  // DIAGNOSES
  diagnoses: {
    getByJobId: async (jobId) => {
      return (localDb.diagnoses || []).find(d => d.job_id === jobId) || null;
    },
    upsert: async ({ jobId, reportedIssue, technicianFindings, rootCause, recommendedSolution, internalNotes, userId }) => {
      let diag = (localDb.diagnoses || []).find(d => d.job_id === jobId);
      if (diag) {
        diag.reported_issue = reportedIssue;
        diag.technician_findings = technicianFindings;
        diag.root_cause = rootCause;
        diag.recommended_solution = recommendedSolution;
        diag.internal_technician_notes = internalNotes;
        diag.diagnosed_by_user_id = userId;
        diag.updated_at = new Date().toISOString();
      } else {
        diag = {
          id: uuidv4(),
          job_id: jobId,
          diagnosed_by_user_id: userId,
          reported_issue: reportedIssue,
          technician_findings: technicianFindings,
          root_cause: rootCause,
          recommended_solution: recommendedSolution,
          internal_technician_notes: internalNotes,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        };
        localDb.diagnoses.push(diag);
      }
      saveLocalDb();
      await safeSupabaseUpsert('diagnoses', diag, 'id');
      return diag;
    }
  },

  // ESTIMATES
  estimates: {
    getByJobId: async (jobId) => {
      const est = (localDb.repair_estimates || []).find(e => e.job_id === jobId);
      if (!est) return null;
      const items = (localDb.repair_estimate_items || []).filter(i => i.estimate_id === est.id);
      return { ...est, items };
    },
    save: async ({ jobId, laborCharge = 0, items = [], discount = 0, taxRate = 8.25, notes = '', validUntil, userId, discountType = 'AMOUNT', discountValue = null }) => {
      // Server-side calculation of financial amounts
      let partsSubtotal = 0;
      const processedItems = items.map(item => {
        const qty = Math.max(1, parseInt(item.quantity, 10) || 1);
        const unitPrice = Math.max(0, parseFloat(item.unit_price) || 0);
        const itemDiscount = Math.max(0, parseFloat(item.discount) || 0);
        const total = Math.max(0, (qty * unitPrice) - itemDiscount);
        partsSubtotal += total;
        return {
          id: item.id || uuidv4(),
          part_id: item.part_id || null,
          item_name: item.item_name || 'Replacement Part',
          warranty: item.warranty || item.warranty_period || '',
          quantity: qty,
          unit_price: unitPrice,
          discount: itemDiscount,
          total_price: parseFloat(total.toFixed(2))
        };
      });

      const parsedLabor = Math.max(0, parseFloat(laborCharge) || 0);
      const isPercentage = String(discountType).toUpperCase() === 'PERCENTAGE';
      const baseTotal = partsSubtotal + parsedLabor;

      let parsedDiscount = 0;
      let finalDiscountValue = 0;

      if (isPercentage) {
        const rawPercent = Math.max(0, Math.min(100, parseFloat(discountValue !== null && discountValue !== undefined ? discountValue : discount) || 0));
        parsedDiscount = parseFloat(((baseTotal * rawPercent) / 100).toFixed(2));
        finalDiscountValue = rawPercent;
      } else {
        const rawAmount = Math.max(0, parseFloat(discountValue !== null && discountValue !== undefined ? discountValue : discount) || 0);
        parsedDiscount = Math.min(baseTotal, rawAmount);
        finalDiscountValue = rawAmount;
      }

      const parsedTaxRate = Math.max(0, parseFloat(taxRate) || 0);
      const subtotalBeforeTax = Math.max(0, baseTotal - parsedDiscount);
      const taxAmount = parseFloat(((subtotalBeforeTax * parsedTaxRate) / 100).toFixed(2));
      const grandTotal = parseFloat((subtotalBeforeTax + taxAmount).toFixed(2));

      let est = (localDb.repair_estimates || []).find(e => e.job_id === jobId);
      if (est) {
        est.labor_charge = parsedLabor;
        est.parts_subtotal = parseFloat(partsSubtotal.toFixed(2));
        est.discount = parsedDiscount;
        est.discount_type = isPercentage ? 'PERCENTAGE' : 'AMOUNT';
        est.discount_value = finalDiscountValue;
        est.tax_rate = parsedTaxRate;
        est.tax_amount = taxAmount;
        est.total_amount = grandTotal;
        est.notes = notes;
        est.valid_until = validUntil || null;
        est.updated_at = new Date().toISOString();
        // Remove old items and re-add
        localDb.repair_estimate_items = (localDb.repair_estimate_items || []).filter(i => i.estimate_id !== est.id);
      } else {
        est = {
          id: uuidv4(),
          job_id: jobId,
          labor_charge: parsedLabor,
          parts_subtotal: parseFloat(partsSubtotal.toFixed(2)),
          discount: parsedDiscount,
          discount_type: isPercentage ? 'PERCENTAGE' : 'AMOUNT',
          discount_value: finalDiscountValue,
          tax_rate: parsedTaxRate,
          tax_amount: taxAmount,
          total_amount: grandTotal,
          notes,
          valid_until: validUntil || null,
          status: 'SENT',
          created_by_user_id: userId,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        };
        localDb.repair_estimates.push(est);
      }

      const estimateItemsToInsert = processedItems.map(item => ({
        ...item,
        estimate_id: est.id,
        created_at: new Date().toISOString()
      }));

      for (const item of estimateItemsToInsert) {
        localDb.repair_estimate_items.push(item);
      }

      // Update cached totals on the repair_job record
      const jobIdx = (localDb.repair_jobs || []).findIndex(j => j.id === jobId);
      if (jobIdx !== -1) {
        localDb.repair_jobs[jobIdx].subtotal = parseFloat(baseTotal.toFixed(2));
        localDb.repair_jobs[jobIdx].discount = parsedDiscount;
        localDb.repair_jobs[jobIdx].discount_type = isPercentage ? 'PERCENTAGE' : 'AMOUNT';
        localDb.repair_jobs[jobIdx].discount_value = finalDiscountValue;
        localDb.repair_jobs[jobIdx].tax_rate = parsedTaxRate;
        localDb.repair_jobs[jobIdx].tax_amount = taxAmount;
        localDb.repair_jobs[jobIdx].total_amount = grandTotal;
        localDb.repair_jobs[jobIdx].balance_due = Math.max(0, grandTotal - (localDb.repair_jobs[jobIdx].paid_amount || 0));

        // Dynamically compute and save warranty_days from items
        let maxItemWarranty = -1;
        for (const item of processedItems) {
          if (item.warranty !== undefined && item.warranty !== null && String(item.warranty).trim() !== '') {
            const d = parseWarrantyDays(item.warranty);
            if (d > maxItemWarranty) maxItemWarranty = d;
          }
        }
        if (maxItemWarranty >= 0) {
          localDb.repair_jobs[jobIdx].warranty_days = maxItemWarranty;
        }

        localDb.repair_jobs[jobIdx].updated_at = new Date().toISOString();
      }

      saveLocalDb();

      // Persist estimate, items, and updated job to Supabase
      if (isSupabaseConfigured()) {
        await safeSupabaseUpsert('repair_estimates', est, 'id');
        try {
          const supabase = getSupabase();
          await supabase.from('repair_estimate_items').delete().eq('estimate_id', est.id);
          await safeSupabaseInsert('repair_estimate_items', estimateItemsToInsert);
        } catch (err) {
          console.warn("⚠️ Supabase estimate items sync error:", safeErrorDetails(err));
        }

        if (jobIdx !== -1) {
          const job = localDb.repair_jobs[jobIdx];
          await safeSupabaseUpdate('repair_jobs', jobId, {
            subtotal: job.subtotal,
            discount: job.discount,
            discount_type: job.discount_type,
            discount_value: job.discount_value,
            tax_rate: job.tax_rate,
            tax_amount: job.tax_amount,
            total_amount: job.total_amount,
            balance_due: job.balance_due,
            warranty_days: job.warranty_days,
            updated_at: job.updated_at
          });
        }
      }

      return { ...est, items: processedItems };
    },

    updateDiscount: async ({ jobId, discount, discountType, discountValue, taxAmount, totalAmount }) => {
      const est = (localDb.repair_estimates || []).find(e => e.job_id === jobId);
      if (est) {
        est.discount = discount;
        est.discount_type = discountType;
        est.discount_value = discountValue;
        if (taxAmount !== undefined) est.tax_amount = taxAmount;
        if (totalAmount !== undefined) est.total_amount = totalAmount;
        est.updated_at = new Date().toISOString();
        await safeSupabaseUpdate('repair_estimates', est.id, {
          discount: est.discount,
          discount_type: est.discount_type,
          discount_value: est.discount_value,
          tax_amount: est.tax_amount,
          total_amount: est.total_amount,
          updated_at: est.updated_at,
        });
      }
      return est;
    }
  },

  // PARTS & INVENTORY
  parts: {
    list: async ({ category, search, lowStockOnly = false, startDate = '', endDate = '', limit = 50, offset = 0 } = {}) => {
      await ensureFreshSync(5000, ['parts']);
      let parts = [...(localDb.parts || [])];

      if (startDate) {
        const startObj = startDate.length === 10 ? new Date(`${startDate}T00:00:00`) : new Date(startDate);
        const startTime = startObj.getTime();
        if (!isNaN(startTime)) {
          parts = parts.filter(p => {
            if (!p.created_at) return false;
            const t = new Date(p.created_at).getTime();
            return !isNaN(t) && t >= startTime;
          });
        }
      }
      if (endDate) {
        const endObj = endDate.length === 10 ? new Date(`${endDate}T23:59:59.999`) : new Date(endDate);
        const endTime = endObj.getTime();
        if (!isNaN(endTime)) {
          parts = parts.filter(p => {
            if (!p.created_at) return false;
            const t = new Date(p.created_at).getTime();
            return !isNaN(t) && t <= endTime;
          });
        }
      }

      if (category) {
        const catClean = category.trim().toLowerCase();
        parts = parts.filter(p => (p.category || '').trim().toLowerCase() === catClean);
      }
      if (search) {
        const q = search.toLowerCase();
        parts = parts.filter(p =>
          p.name.toLowerCase().includes(q) ||
          (p.part_code && p.part_code.toLowerCase().includes(q)) ||
          (p.sku && String(p.sku).toLowerCase().includes(q)) ||
          (p.model_compatibility && String(p.model_compatibility).toLowerCase().includes(q)) ||
          (p.compatible_models && p.compatible_models.toLowerCase().includes(q)) ||
          (p.brand && p.brand.toLowerCase().includes(q)) ||
          (p.serial_number && p.serial_number.toLowerCase().includes(q)) ||
          (p.imei && p.imei.toLowerCase().includes(q))
        );
      }
      if (lowStockOnly) {
        parts = parts.filter(p => p.stock_quantity <= p.minimum_stock);
      }
      parts.sort((a, b) => a.name.localeCompare(b.name));
      const total = parts.length;
      const sliced = limit ? parts.slice(offset, offset + limit) : parts;
      return { parts: sliced, total };
    },
    findById: async (id) => {
      return (localDb.parts || []).find(p => p.id === id) || null;
    },
    create: async (partData) => {
      const parts = localDb.parts || [];
      const highest = parts.reduce((max, part) => {
        const match = /^PART-(\d+)$/i.exec(part.part_code || '');
        return match ? Math.max(max, Number(match[1])) : max;
      }, Math.max(reservedPartSequence, parts.length));
      const codeSeq = highest + 1;
      reservedPartSequence = codeSeq;
      const newPart = {
        id: uuidv4(),
        part_code: `PART-${String(codeSeq).padStart(3, '0')}`,
        shop_id: 'a0000000-0000-0000-0000-000000000001',
        ...partData,
        purchase_cost: parseFloat(partData.purchase_cost) || 0,
        selling_price: parseFloat(partData.selling_price) || 0,
        stock_quantity: parseInt(partData.stock_quantity, 10) || 0,
        minimum_stock: parseInt(partData.minimum_stock, 10) || 2,
        warranty: partData.warranty !== undefined && partData.warranty !== null && String(partData.warranty).trim() !== '' ? String(partData.warranty).trim() : '15 Days',
        serial_number: partData.serial_number ? String(partData.serial_number).trim() : '',
        imei: partData.imei ? String(partData.imei).trim() : '',
        status: (parseInt(partData.stock_quantity, 10) || 0) > 0 ? 'ACTIVE' : 'OUT_OF_STOCK',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      };
      const inserted = await safeSupabaseInsert('parts', newPart);
      requirePersistedRow(inserted, 'Inventory storage could not confirm the new part. Refresh and check the catalog.');
      localDb.parts ||= [];
      if (!localDb.parts.some(part => part.id === newPart.id)) localDb.parts.push(newPart);
      saveLocalDb();
      return newPart;
    },
    update: async (id, updates) => {
      const idx = (localDb.parts || []).findIndex(p => p.id === id);
      if (idx === -1) return null;
      const current = localDb.parts[idx];
      const stock = updates.stock_quantity !== undefined ? parseInt(updates.stock_quantity, 10) : current.stock_quantity;
      localDb.parts[idx] = {
        ...current,
        ...updates,
        purchase_cost: updates.purchase_cost !== undefined ? parseFloat(updates.purchase_cost) : current.purchase_cost,
        selling_price: updates.selling_price !== undefined ? parseFloat(updates.selling_price) : current.selling_price,
        stock_quantity: stock,
        warranty: updates.warranty !== undefined ? updates.warranty : (current.warranty || '15 Days'),
        serial_number: updates.serial_number !== undefined ? String(updates.serial_number).trim() : (current.serial_number || ''),
        imei: updates.imei !== undefined ? String(updates.imei).trim() : (current.imei || ''),
        status: stock > 0 ? 'ACTIVE' : 'OUT_OF_STOCK',
        updated_at: new Date().toISOString()
      };
      saveLocalDb();
      await safeSupabaseUpdate('parts', id, updates);
      return localDb.parts[idx];
    },
    adjustStock: async (arg1, arg2, arg3) => {
      let partId, quantityChange, movementType, referenceNumber, notes, jobId, userId;
      if (typeof arg1 === 'object' && arg1 !== null) {
        ({ partId, quantityChange, movementType, referenceNumber, notes, jobId, userId } = arg1);
      } else {
        partId = arg1;
        if (typeof arg2 === 'object' && arg2 !== null) {
          const { type, quantity, reason, created_by_user_id } = arg2;
          quantityChange = type === 'OUT' ? -(Math.abs(Number(quantity)) || 1) : (Math.abs(Number(quantity)) || 1);
          notes = reason || '';
          userId = created_by_user_id;
          movementType = type === 'OUT' ? 'JOB_USAGE' : 'ADJUSTMENT';
        } else {
          quantityChange = Number(arg2) || 0;
          notes = typeof arg3 === 'string' ? arg3 : (arg3?.notes || '');
          referenceNumber = arg3?.referenceNumber || null;
          jobId = arg3?.jobId || null;
          userId = arg3?.userId || null;
          movementType = quantityChange < 0 ? 'JOB_USAGE' : 'ADJUSTMENT';
        }
      }

      const part = (localDb.parts || []).find(p => p.id === partId);
      if (!part) throw new Error('Part not found');

      const prevStock = Number(part.stock_quantity ?? part.quantity ?? 0);
      const newStock = Math.max(0, prevStock + Number(quantityChange || 0));

      part.stock_quantity = newStock;
      part.quantity = newStock;
      part.status = newStock > 0 ? 'ACTIVE' : 'OUT_OF_STOCK';
      part.updated_at = new Date().toISOString();

      const movementRecord = {
        id: uuidv4(),
        part_id: partId,
        job_id: jobId || null,
        movement_type: movementType || (quantityChange < 0 ? 'JOB_USAGE' : 'ADJUSTMENT'),
        quantity: quantityChange,
        previous_stock: prevStock,
        new_stock: newStock,
        reference_number: referenceNumber || null,
        notes: notes || '',
        created_by_user_id: userId || null,
        created_at: new Date().toISOString()
      };

      localDb.part_stock_movements = localDb.part_stock_movements || [];
      localDb.part_stock_movements.push(movementRecord);

      saveLocalDb();
      await safeSupabaseUpdate('parts', partId, { stock_quantity: newStock, quantity: newStock, status: part.status, updated_at: part.updated_at });
      await safeSupabaseInsert('part_stock_movements', movementRecord);
      return part;
    },
    delete: async (id, deletedBy = 'Staff') => {
      let idx = (localDb.parts || []).findIndex(p => p.id === id);
      if (idx === -1 && isSupabaseConfigured()) {
        try {
          const supabase = getSupabase();
          if (supabase) {
            const { data: pData } = await supabase.from('parts').select('*').eq('id', id).maybeSingle();
            if (pData) {
              localDb.parts = localDb.parts || [];
              localDb.parts.push(pData);
              idx = localDb.parts.length - 1;
            }
          }
        } catch (_) {}
      }
      if (idx === -1) return false;
      const part = localDb.parts[idx];

      try {
        if (db?.recycle_bin) {
          await db.recycle_bin.add({
            entity_type: 'part',
            original_id: id,
            title: `Part: ${part.name || 'Component'}`,
            subtitle: `SKU: ${part.sku || 'N/A'} • Stock: ${part.stock_quantity ?? part.quantity ?? 0} • Price: ₹${part.selling_price ?? part.cost_price ?? 0}`,
            data: { part: { ...part } },
            deleted_by: deletedBy,
          });
        }
      } catch (err) {
        console.warn("Recycle bin archive part warning:", safeErrorDetails(err));
      }

      localDb.parts.splice(idx, 1);
      saveLocalDb();
      await safeSupabaseDelete('parts', id);
      return true;
    },
    bulkDelete: async (ids = [], deletedBy = 'Staff') => {
      if (!Array.isArray(ids) || ids.length === 0) return 0;
      let count = 0;
      for (const id of ids) {
        const deleted = await db.parts.delete(id, deletedBy);
        if (deleted) count++;
      }
      return count;
    },
    getCategories: async () => {
      await ensureFreshSync(5000, ['parts', 'settings']);
      const customSetting = await db.settings.get('part_categories');
      const customList = Array.isArray(customSetting) ? customSetting : [];
      const deletedSetting = await db.settings.get('deleted_part_categories');
      const deletedList = (Array.isArray(deletedSetting) ? deletedSetting : []).map(d => String(d).toLowerCase());

      const partsCategories = (localDb.parts || []).map(p => p.category).filter(Boolean);
      const defaultCategories = [
        'Screen / Display',
        'Display',
        'Battery',
        'Charging Port',
        'Camera',
        'Speaker',
        'Housing',
        'Motherboard',
        'Accessories',
        'Back Glass',
        'Touch Glass',
        'Flex Cable',
        'Tools & Consumables'
      ];
      const set = new Set([...defaultCategories, ...customList, ...partsCategories]);
      const active = Array.from(set).filter(cat => !deletedList.includes(cat.toLowerCase()));
      return active.sort((a, b) => a.localeCompare(b));
    },
    addCategory: async (categoryName) => {
      const clean = (categoryName || '').trim();
      if (!clean) return db.parts.getCategories();

      // If it was previously in deleted_part_categories, un-delete it
      const deletedSetting = await db.settings.get('deleted_part_categories');
      if (Array.isArray(deletedSetting)) {
        const remainingDeleted = deletedSetting.filter(d => d.toLowerCase() !== clean.toLowerCase());
        await db.settings.set('deleted_part_categories', remainingDeleted, 'Deleted categories blacklist');
      }

      const customSetting = await db.settings.get('part_categories');
      const customList = Array.isArray(customSetting) ? [...customSetting] : [];
      if (!customList.some(c => c.toLowerCase() === clean.toLowerCase())) {
        customList.push(clean);
        await db.settings.set('part_categories', customList, 'Custom part categories');
      }
      return db.parts.getCategories();
    },
    removeCategory: async (categoryName) => {
      const clean = (categoryName || '').trim();
      if (!clean) return db.parts.getCategories();

      // Add to deleted blacklist
      const deletedSetting = await db.settings.get('deleted_part_categories');
      const deletedList = Array.isArray(deletedSetting) ? [...deletedSetting] : [];
      if (!deletedList.some(d => d.toLowerCase() === clean.toLowerCase())) {
        deletedList.push(clean);
        await db.settings.set('deleted_part_categories', deletedList, 'Deleted categories blacklist');
      }

      // Remove from custom list
      const customSetting = await db.settings.get('part_categories');
      let customList = Array.isArray(customSetting) ? [...customSetting] : [];
      customList = customList.filter(c => c.toLowerCase() !== clean.toLowerCase());
      await db.settings.set('part_categories', customList, 'Custom part categories');

      return db.parts.getCategories();
    },
    bulkRemoveCategories: async (names = []) => {
      if (!Array.isArray(names) || names.length === 0) return db.parts.getCategories();
      const cleanNames = names.map(n => String(n).trim()).filter(Boolean);
      const lowerNames = cleanNames.map(n => n.toLowerCase());

      const deletedSetting = await db.settings.get('deleted_part_categories');
      const deletedList = Array.isArray(deletedSetting) ? [...deletedSetting] : [];
      for (const name of cleanNames) {
        if (!deletedList.some(d => d.toLowerCase() === name.toLowerCase())) {
          deletedList.push(name);
        }
      }
      await db.settings.set('deleted_part_categories', deletedList, 'Deleted categories blacklist');

      const customSetting = await db.settings.get('part_categories');
      let customList = Array.isArray(customSetting) ? [...customSetting] : [];
      customList = customList.filter(c => !lowerNames.includes(c.toLowerCase()));
      await db.settings.set('part_categories', customList, 'Custom part categories');

      return db.parts.getCategories();
    }
  },

  // TESTS (QC)
  tests: {
    getByJobId: async (jobId) => {
      return (localDb.repair_tests || []).filter(t => t.job_id === jobId);
    },
    saveTests: async (jobId, testsList, userId) => {
      for (const item of testsList) {
        const existing = (localDb.repair_tests || []).find(t => t.job_id === jobId && t.test_key === item.test_key);
        if (existing) {
          existing.result = item.result; // PASS, FAIL, NOT_TESTED
          existing.notes = item.notes || '';
          existing.tested_by_user_id = userId;
          existing.tested_at = new Date().toISOString();
          existing.updated_at = new Date().toISOString();
        } else {
          localDb.repair_tests.push({
            id: uuidv4(),
            job_id: jobId,
            test_key: item.test_key,
            test_label: item.test_label || item.test_key,
            result: item.result || 'NOT_TESTED',
            notes: item.notes || '',
            tested_by_user_id: userId,
            tested_at: new Date().toISOString(),
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
          });
        }
      }
      saveLocalDb();
      if (isSupabaseConfigured()) {
        const testsToSync = (localDb.repair_tests || []).filter(t => t.job_id === jobId);
        await safeSupabaseUpsert('repair_tests', testsToSync, 'id');
      }
      return (localDb.repair_tests || []).filter(t => t.job_id === jobId);
    }
  },

  // PAYMENTS
  payments: {
    listByJobId: async (jobId) => {
      return (localDb.payments || []).filter(p => p.job_id === jobId);
    },
    create: async ({ jobId, amount, paymentMethod, transactionReference, notes, userId, finalTotalAmount = null }) => {
      const jobIdx = (localDb.repair_jobs || []).findIndex(j => j.id === jobId);
      if (jobIdx === -1) throw new Error('Repair job not found');

      const job = localDb.repair_jobs[jobIdx];
      const parsedAmount = parseFloat(amount);
      if (isNaN(parsedAmount) || parsedAmount <= 0) {
        throw new Error('Payment amount must be a positive number');
      }

      const currentBalance = job.balance_due !== undefined ? job.balance_due : ((job.total_amount || 0) - (job.paid_amount || 0));
      const currentTotal = Number(job.total_amount || 0);

      // Check if payment exceeds remaining balance or if an explicit final total is provided
      let excessAmount = 0;
      if (currentTotal > 0 && parsedAmount > (currentBalance + 0.01)) {
        excessAmount = parseFloat((parsedAmount - currentBalance).toFixed(2));
      }

      let targetTotalAmount = currentTotal;
      if (finalTotalAmount !== null && !isNaN(parseFloat(finalTotalAmount)) && parseFloat(finalTotalAmount) > 0) {
        targetTotalAmount = parseFloat(parseFloat(finalTotalAmount).toFixed(2));
      } else if (excessAmount > 0) {
        targetTotalAmount = parseFloat((currentTotal + excessAmount).toFixed(2));
      }

      const paymentCount = (localDb.payments || []).length + 1;
      const paymentNumber = `PAY-${new Date().getFullYear()}-${String(paymentCount).padStart(5, '0')}`;

      const payment = {
        id: uuidv4(),
        payment_number: paymentNumber,
        job_id: jobId,
        customer_id: job.customer_id,
        amount: parseFloat(parsedAmount.toFixed(2)),
        payment_method: paymentMethod, // CASH, CARD, UPI, BANK_TRANSFER, OTHER
        payment_status: 'COMPLETED',
        transaction_reference: transactionReference || null,
        received_by_user_id: userId || null,
        notes: notes || '',
        paid_at: new Date().toISOString(),
        created_at: new Date().toISOString()
      };

      localDb.payments.push(payment);

      // Recalculate job paid amount, total amount, and balance
      const newPaidAmount = parseFloat(((job.paid_amount || 0) + parsedAmount).toFixed(2));
      const finalJobTotal = Math.max(targetTotalAmount, newPaidAmount);
      const newBalance = Math.max(0, parseFloat((finalJobTotal - newPaidAmount).toFixed(2)));
      const totalDiff = parseFloat((finalJobTotal - currentTotal).toFixed(2));

      job.total_amount = finalJobTotal;
      if (totalDiff > 0) {
        job.subtotal = parseFloat(((job.subtotal || currentTotal) + totalDiff).toFixed(2));
      }
      job.paid_amount = newPaidAmount;
      job.balance_due = newBalance;
      job.payment_status = (finalJobTotal > 0 && newBalance === 0) ? 'PAID' : (newPaidAmount > 0 ? 'PARTIAL' : 'UNPAID');
      job.updated_at = new Date().toISOString();

      // If estimate exists and total changed, sync estimate total and labor charge
      const est = (localDb.repair_estimates || []).find(e => e.job_id === jobId);
      if (est && totalDiff > 0) {
        est.total_amount = finalJobTotal;
        est.labor_charge = parseFloat(((est.labor_charge || 0) + totalDiff).toFixed(2));
        est.subtotal = parseFloat(((est.subtotal || 0) + totalDiff).toFixed(2));
        est.updated_at = new Date().toISOString();
        if (isSupabaseConfigured()) {
          await safeSupabaseUpdate('repair_estimates', est.id, {
            total_amount: est.total_amount,
            labor_charge: est.labor_charge,
            subtotal: est.subtotal,
            updated_at: est.updated_at
          });
        }
      }

      // Add timeline entry
      const timelineRecord = {
        id: uuidv4(),
        job_id: jobId,
        from_status: job.status,
        to_status: job.status,
        action_title: currentTotal === 0
          ? `Advance Deposit Received: ₹${parsedAmount.toFixed(2)} (${paymentMethod})`
          : (totalDiff > 0
              ? `Payment Received & Final Cost Updated: ₹${parsedAmount.toFixed(2)} (Total: ₹${finalJobTotal.toFixed(2)})`
              : `Payment Received: ₹${parsedAmount.toFixed(2)} (${paymentMethod})`),
        notes: `Recorded by staff. Total cost: ₹${finalJobTotal.toFixed(2)}, Total paid: ₹${newPaidAmount.toFixed(2)}, Remaining balance: ₹${newBalance.toFixed(2)}. Ref: ${transactionReference || 'N/A'}`,
        performed_by_user_id: userId,
        created_at: new Date().toISOString()
      };
      localDb.job_status_history.push(timelineRecord);

      saveLocalDb();

      await safeSupabaseInsert('payments', payment);
      await safeSupabaseUpdate('repair_jobs', jobId, {
        total_amount: job.total_amount,
        subtotal: job.subtotal,
        paid_amount: job.paid_amount,
        balance_due: job.balance_due,
        payment_status: job.payment_status,
        updated_at: job.updated_at
      });
      await safeSupabaseInsert('job_status_history', timelineRecord);

      return { payment, job };
    },

    list: async ({ search = '', method = 'ALL', startDate = '', endDate = '', limit = 50, offset = 0 } = {}) => {
      let payments = [...(localDb.payments || [])];

      // Merge "Sell & Invoice" (sales) entries into the unified payments ledger
      const saleEntries = (localDb.sales || []).map((s) => {
        const collected = Math.max(0, Number(s.total_amount || 0) - Number(s.balance_due || 0));
        return {
          id: s.id,
          payment_number: s.invoice_number || 'SALE',
          job_id: null,
          customer_id: null,
          source: 'SALE',
          invoice_number: s.invoice_number || '',
          job_number: s.invoice_number || 'N/A',
          customer_name: s.customer_name || 'Walk-in Customer',
          customer_phone: s.customer_phone || '',
          device_model: (Array.isArray(s.items) && s.items.length > 0 && (s.items[0].name || s.items[0].item_name)) || 'Sale Invoice',
          amount: parseFloat((collected > 0 ? collected : Number(s.total_amount || 0)).toFixed(2)),
          payment_method: (s.payment_mode || 'CASH').toUpperCase(),
          payment_status: 'COMPLETED',
          transaction_reference: '',
          notes: '',
          paid_at: s.invoice_date || s.created_at,
          created_at: s.created_at,
        };
      });
      payments = [...payments, ...saleEntries];

      if (startDate) {
        const startObj = startDate.length === 10 ? new Date(`${startDate}T00:00:00`) : new Date(startDate);
        const startTime = startObj.getTime();
        if (!isNaN(startTime)) {
          payments = payments.filter(p => {
            const raw = p.paid_at || p.created_at;
            if (!raw) return false;
            const t = new Date(raw).getTime();
            return !isNaN(t) && t >= startTime;
          });
        }
      }
      if (endDate) {
        const endObj = endDate.length === 10 ? new Date(`${endDate}T23:59:59.999`) : new Date(endDate);
        const endTime = endObj.getTime();
        if (!isNaN(endTime)) {
          payments = payments.filter(p => {
            const raw = p.paid_at || p.created_at;
            if (!raw) return false;
            const t = new Date(raw).getTime();
            return !isNaN(t) && t <= endTime;
          });
        }
      }

      const jobsById = indexFirstBy(localDb.repair_jobs, 'id');
      const customersById = indexFirstBy(localDb.customers, 'id');
      const devicesById = indexFirstBy(localDb.devices, 'id');
      let populated = payments.map(p => {
        if (p.source === 'SALE') {
          return { ...p, source: 'SALE' };
        }
        const job = jobsById.get(p.job_id) || {};
        const customer = customersById.get(p.customer_id || job.customer_id) || {};
        const device = devicesById.get(job.device_id) || {};
        return {
          ...p,
          source: 'REPAIR',
          job_number: job.job_number || 'N/A',
          customer_name: customer.full_name || 'Walk-in Customer',
          customer_phone: customer.phone || '',
          device_model: device.brand ? `${device.brand} ${device.model || ''}`.trim() : 'Device',
        };
      });

      if (method && method !== 'ALL') {
        populated = populated.filter(p => p.payment_method === method);
      }

      if (search) {
        const q = search.toLowerCase();
        populated = populated.filter(p =>
          (p.payment_number && p.payment_number.toLowerCase().includes(q)) ||
          (p.job_number && p.job_number.toLowerCase().includes(q)) ||
          (p.customer_name && p.customer_name.toLowerCase().includes(q)) ||
          (p.device_model && p.device_model.toLowerCase().includes(q)) ||
          (p.transaction_reference && p.transaction_reference.toLowerCase().includes(q))
        );
      }

      populated.sort((a, b) => new Date(b.paid_at || b.created_at) - new Date(a.paid_at || a.created_at));
      const total = populated.length;
      let totalAmount = 0, cashTotal = 0, cardTotal = 0, upiTotal = 0;
      for (const payment of populated) {
        const amount = Number(payment.amount || 0);
        totalAmount += amount;
        if (payment.payment_method === 'CASH') cashTotal += amount;
        if (payment.payment_method === 'CARD') cardTotal += amount;
        if (payment.payment_method === 'UPI') upiTotal += amount;
      }
      const sliced = limit ? populated.slice(offset, offset + limit) : populated;
      return { payments: sliced, total, stats: { totalAmount, cashTotal, cardTotal, upiTotal } };
    },
    delete: async (id) => {
      return (await db.payments.bulkDelete([id])) > 0;
    },
    bulkDelete: async (ids = []) => {
      if (!Array.isArray(ids) || ids.length === 0) return 0;
      const requestedIds = new Set(ids);
      const payments = (localDb.payments || []).filter(row => requestedIds.has(row.id));
      if (!payments.length) return 0;
      if (isSupabaseConfigured() && !(await safeSupabaseDelete('payments', payments.map(row => row.id)))) {
        throw new AppError('Payment deletion could not be confirmed. Refresh and check the ledger.', 503, 'DATABASE_WRITE_UNCONFIRMED');
      }
      localDb.payments = (localDb.payments || []).filter(row => !requestedIds.has(row.id));
      const affectedJobIds = new Set(payments.map(row => row.job_id).filter(Boolean));
      await Promise.all(Array.from(affectedJobIds, refreshBalancesAfterPaymentDeletion));
      return payments.length;
    }
  },

  // INVOICES
  invoices: {
    getByJobId: async (jobId) => {
      const inv = (localDb.invoices || []).find(i => i.job_id === jobId);
      if (!inv) return null;
      const items = (localDb.invoice_items || []).filter(item => item.invoice_id === inv.id);
      return { ...inv, items };
    },
    createOrUpdateForJob: async ({ jobId, warrantyDays = 90, notes = '', userId }) => serializeInvoice(jobId, async () => {
      const job = (localDb.repair_jobs || []).find(j => j.id === jobId);
      if (!job) throw new Error('Job not found');

      const est = (localDb.repair_estimates || []).find(e => e.job_id === jobId);
      const estItems = est ? (localDb.repair_estimate_items || []).filter(i => i.estimate_id === est.id) : [];
      const shop = (localDb.shops && localDb.shops[0]) || {};

      let invoice = (localDb.invoices || []).find(i => i.job_id === jobId);
      const isNewInvoice = !invoice;
      const invoiceNumber = invoice ? invoice.invoice_number : await generateNextInvoiceNumber({ reserve: true });

      const laborAmount = est ? est.labor_charge : 0;
      const partsAmount = est ? est.parts_subtotal : 0;
      const discount = est ? est.discount : (job.discount || 0);
      const discountType = est?.discount_type || job.discount_type || 'AMOUNT';
      const discountValue = est?.discount_value !== undefined ? est.discount_value : (job.discount_value !== undefined ? job.discount_value : discount);
      const taxRate = est
        ? (est.tax_rate !== undefined ? est.tax_rate : 0)
        : (job.tax_rate !== undefined ? job.tax_rate : 0);
      const taxAmount = est
        ? (est.tax_amount !== undefined ? est.tax_amount : 0)
        : (job.tax_amount !== undefined ? job.tax_amount : 0);
      const totalAmount = job.total_amount;
      const paidAmount = job.paid_amount || 0;
      const balanceDue = Math.max(0, totalAmount - paidAmount);

      if (invoice) {
        invoice.subtotal = partsAmount + laborAmount;
        invoice.labor_amount = laborAmount;
        invoice.parts_amount = partsAmount;
        invoice.discount = discount;
        invoice.discount_type = discountType;
        invoice.discount_value = discountValue;
        invoice.tax_rate = taxRate;
        invoice.tax_amount = taxAmount;
        invoice.total_amount = totalAmount;
        invoice.paid_amount = paidAmount;
        invoice.balance_due = balanceDue;
        invoice.payment_status = balanceDue === 0 ? 'PAID' : (paidAmount > 0 ? 'PARTIAL' : 'UNPAID');
        invoice.warranty_period = `${warrantyDays} Days Hardware Warranty`;
        invoice.notes = notes || invoice.notes;
        // Clear items
        localDb.invoice_items = (localDb.invoice_items || []).filter(i => i.invoice_id !== invoice.id);
      } else {
        invoice = {
          id: uuidv4(),
          invoice_number: invoiceNumber,
          job_id: jobId,
          customer_id: job.customer_id,
          shop_id: shop.id || 'a0000000-0000-0000-0000-000000000001',
          subtotal: partsAmount + laborAmount,
          labor_amount: laborAmount,
          parts_amount: partsAmount,
          discount,
          discount_type: discountType,
          discount_value: discountValue,
          tax_rate: taxRate,
          tax_amount: taxAmount,
          total_amount: totalAmount,
          paid_amount: paidAmount,
          balance_due: balanceDue,
          payment_status: balanceDue === 0 ? 'PAID' : (paidAmount > 0 ? 'PARTIAL' : 'UNPAID'),
          warranty_period: `${warrantyDays} Days Hardware Warranty`,
          notes: notes || `Thank you for choosing ${getShopDetails(shop).name} for your mobile device repair!`,
          pdf_url: null,
          issued_by_user_id: userId,
          issued_at: new Date().toISOString(),
          created_at: new Date().toISOString()
        };
        await insertNumberedRecord('invoices', invoice, 'invoice_number', () => generateNextInvoiceNumber({ reserve: true }));
        localDb.invoices.push(invoice);
      }

      // Add items
      const invoiceItems = [];
      if (laborAmount > 0) {
        const item = {
          id: uuidv4(),
          invoice_id: invoice.id,
          item_type: 'LABOR',
          item_name: 'Professional Repair Labor & Diagnostic Bench Fee',
          quantity: 1,
          unit_price: laborAmount,
          total_price: laborAmount,
          created_at: new Date().toISOString()
        };
        localDb.invoice_items.push(item);
        invoiceItems.push(item);
      }

      for (const ei of estItems) {
        const item = {
          id: uuidv4(),
          invoice_id: invoice.id,
          item_type: 'PART',
          item_name: ei.item_name,
          warranty: ei.warranty || '',
          quantity: ei.quantity,
          unit_price: ei.unit_price,
          total_price: ei.total_price,
          created_at: new Date().toISOString()
        };
        localDb.invoice_items.push(item);
        invoiceItems.push(item);
      }

      saveLocalDb();

      if (isSupabaseConfigured()) {
        if (!isNewInvoice) await safeSupabaseUpsert('invoices', invoice, 'id');
        try {
          const supabase = getSupabase();
          await supabase.from('invoice_items').delete().eq('invoice_id', invoice.id);
          await safeSupabaseInsert('invoice_items', invoiceItems);
        } catch (err) {
          console.warn("⚠️ Supabase invoice_items sync error:", safeErrorDetails(err));
        }
      }

      return { ...invoice, items: invoiceItems };
    })
  },


  // SALES (DIRECT INVOICES FOR PHONES & PARTS)
  sales: {
    list: async ({ search, status, sortBy = 'created_at', sortDir = 'desc', startDate, endDate, limit = 50, offset = 0 } = {}) => {
      await ensureFreshSync(5000, ['sales']);
      let sales = [...(localDb.sales || [])];

      if (startDate) {
        const startObj = startDate.length === 10 ? new Date(`${startDate}T00:00:00`) : new Date(startDate);
        const startTime = startObj.getTime();
        if (!isNaN(startTime)) {
          sales = sales.filter(s => {
            const raw = s.invoice_date || s.created_at;
            if (!raw) return false;
            const t = new Date(raw).getTime();
            return !isNaN(t) && t >= startTime;
          });
        }
      }
      if (endDate) {
        const endObj = endDate.length === 10 ? new Date(`${endDate}T23:59:59.999`) : new Date(endDate);
        const endTime = endObj.getTime();
        if (!isNaN(endTime)) {
          sales = sales.filter(s => {
            const raw = s.invoice_date || s.created_at;
            if (!raw) return false;
            const t = new Date(raw).getTime();
            return !isNaN(t) && t <= endTime;
          });
        }
      }

      // Status / Filter tabs
      if (status && status !== 'ALL') {
        if (status === 'WITH_GST') {
          sales = sales.filter((s) => s.gst_enabled === true);
        } else if (status === 'NON_GST') {
          sales = sales.filter((s) => !s.gst_enabled);
        } else if (status === 'CASH') {
          sales = sales.filter((s) => (s.payment_mode || 'CASH').toUpperCase() === 'CASH');
        } else if (status === 'UPI') {
          sales = sales.filter((s) => (s.payment_mode || '').toUpperCase() === 'UPI');
        } else if (status === 'CARD') {
          sales = sales.filter((s) => (s.payment_mode || '').toUpperCase() === 'CARD');
        }
      }

      // Search matching customer name, phone, email, invoice_number, sequence number, items name, description/IMEI
      if (search) {
        const q = search.toLowerCase();
        sales = sales.filter((s) =>
          (s.invoice_number && s.invoice_number.toLowerCase().includes(q)) ||
          (s.invoice_no_seq && String(s.invoice_no_seq).includes(q)) ||
          (s.customer_name && s.customer_name.toLowerCase().includes(q)) ||
          (s.customer_phone && s.customer_phone.includes(q)) ||
          (s.customer_email && s.customer_email.toLowerCase().includes(q)) ||
          (s.items && Array.isArray(s.items) && s.items.some((it) =>
            (it.name && it.name.toLowerCase().includes(q)) ||
            (it.item_name && it.item_name.toLowerCase().includes(q)) ||
            (it.imei && it.imei.toLowerCase().includes(q)) ||
            (it.description && it.description.toLowerCase().includes(q)) ||
            (it.warranty && it.warranty.toLowerCase().includes(q))
          ))
        );
      }

      // Sorting
      sales.sort((a, b) => {
        let valA, valB;
        if (sortBy === 'total_amount') {
          valA = parseFloat(a.total_amount) || 0;
          valB = parseFloat(b.total_amount) || 0;
        } else if (sortBy === 'customer_name') {
          valA = (a.customer_name || '').toLowerCase();
          valB = (b.customer_name || '').toLowerCase();
        } else {
          // created_at or default
          valA = new Date(a.created_at || a.invoice_date || 0).getTime();
          valB = new Date(b.created_at || b.invoice_date || 0).getTime();
        }

        if (sortDir === 'asc') {
          return valA > valB ? 1 : valA < valB ? -1 : 0;
        } else {
          return valA < valB ? 1 : valA > valB ? -1 : 0;
        }
      });

      const total = sales.length;
      const paginated = sales.slice(offset, offset + limit);
      return { sales: paginated, total };
    },
    findById: async (id) => {
      const sale = (localDb.sales || []).find((s) => s.id === id || s.invoice_number === id);
      return sale || null;
    },
    create: async (saleData) => {
      localDb.sales = localDb.sales || [];
      const rawInvNum = saleData.invoice_number ? String(saleData.invoice_number).trim() : '';
      const callerUsedShortFormat = rawInvNum && /^#?\d+$/.test(rawInvNum);
      let resolvedSeq = extractInvoiceSeq(rawInvNum, saleData.invoice_no_seq) || null;
      const shop = await db.shops.getProfile();
      let resolvedInvNum = callerUsedShortFormat && resolvedSeq
        ? formatDocumentNumber(shop, 'invoice', new Date().getFullYear(), resolvedSeq)
        : (callerUsedShortFormat ? '' : rawInvNum);

      const isCollision = (invStr, seqVal) =>
        localDb.sales.some(
          (s) =>
            String(s.invoice_number || '').trim().toLowerCase() === String(invStr || '').trim().toLowerCase() ||
            (seqVal && extractInvoiceSeq(s.invoice_number, s.invoice_no_seq) === seqVal)
        );

      if (!resolvedInvNum || callerUsedShortFormat || /-\d{4}-\d+$/.test(rawInvNum) || isCollision(resolvedInvNum, resolvedSeq)) {
        const nextNo = await generateNextSaleInvoiceNumber({ minimumSequence: callerUsedShortFormat ? (resolvedSeq || 1) : 1 });
        resolvedSeq = nextNo.seqNumber;
        resolvedInvNum = nextNo.fullNumber;
      }

      const newSale = {
        id: uuidv4(),
        ...saleData,
        invoice_number: resolvedInvNum,
        invoice_no_seq: resolvedSeq,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      if (isSupabaseConfigured()) {
        const supabase = getSupabase();
        if (supabase) {
          let insertedRow = null;
          let lastError = null;

          for (let attempt = 0; attempt < 6; attempt++) {
            let payload = { ...sanitizeRecord(newSale) };
            // Strip any unknown columns if needed
            let colAttempt = 0;
            while (colAttempt < 8) {
              const { data: res, error } = await supabase.from('sales').insert(payload).select();
              if (!error && Array.isArray(res) && res.length > 0) {
                insertedRow = res[0];
                lastError = null;
                break;
              }
              lastError = error;
              const missingColMatch = error?.message?.match(/Could not find the '([^']+)' column/i);
              if (missingColMatch && missingColMatch[1]) {
                delete payload[missingColMatch[1]];
                colAttempt++;
                continue;
              }
              break;
            }

            if (insertedRow) break;

            // If duplicate invoice_number constraint error, bump invoice number and retry
            const isDuplicateErr =
              lastError &&
              (lastError.code === '23505' ||
                /duplicate key|sales_invoice_number_key|unique constraint/i.test(lastError.message || ''));

            if (isDuplicateErr) {
              const nextNo = await generateNextSaleInvoiceNumber();
              const bumpSeq = Math.max(nextNo.seqNumber, (newSale.invoice_no_seq || 0) + 1);
              const currentYear = new Date().getFullYear();
              newSale.invoice_no_seq = bumpSeq;
              newSale.invoice_number = formatDocumentNumber(shop, 'invoice', currentYear, bumpSeq);
              continue;
            }
            break;
          }

          if (!insertedRow && lastError && lastError.code !== 'PGRST205') {
            console.error("❌ Supabase [sales] insert failed:", safeErrorDetails(lastError));
            throw new Error(`Failed to save sale bill to database: ${lastError.message}`);
          }
        }
      }

      localDb.sales.push(newSale);
      saveLocalDb();
      return newSale;
    },
    delete: async (id, deletedBy = 'Staff') => {
      localDb.sales = localDb.sales || [];
      let idx = localDb.sales.findIndex((s) => s.id === id);
      if (idx === -1 && isSupabaseConfigured()) {
        try {
          const supabase = getSupabase();
          if (supabase) {
            const { data: sData } = await supabase.from('sales').select('*').eq('id', id).maybeSingle();
            if (sData) {
              localDb.sales.push(sData);
              idx = localDb.sales.length - 1;
            }
          }
        } catch (_) {}
      }
      if (idx !== -1) {
        const sale = localDb.sales[idx];
        try {
          if (db?.recycle_bin) {
            await db.recycle_bin.add({
              entity_type: 'sale',
              original_id: id,
              title: `Invoice #${sale.invoice_no_seq || sale.invoice_number || 'Sale'} — ${sale.customer_name || 'Walk-in Customer'}`,
              subtitle: `Amount: ₹${sale.grand_total || sale.final_amount || 0} • Items: ${sale.items?.length || 0} • Date: ${sale.invoice_date?.slice(0, 10) || 'N/A'}`,
              data: { sale: { ...sale } },
              deleted_by: deletedBy,
            });
          }
        } catch (err) {
          console.warn("Recycle bin archive sale warning:", safeErrorDetails(err));
        }

        localDb.sales.splice(idx, 1);
        saveLocalDb();
        await safeSupabaseDelete('sale_items', id, 'sale_id');
        await safeSupabaseDelete('sales', id);
        return true;
      }
      return false;
    },
    bulkDelete: async (ids = [], deletedBy = 'Staff') => {
      if (!Array.isArray(ids) || ids.length === 0) return 0;
      let count = 0;
      for (const id of ids) {
        const deleted = await db.sales.delete(id, deletedBy);
        if (deleted) count++;
      }
      return count;
    },
  },

  // NOTIFICATION LOGS
  notifications: {
    log: async ({ jobId, customerId, channel, messageType, recipient, status, provider, providerResponse, errorMessage }) => {
      const logEntry = {
        id: uuidv4(),
        notification_id: null,
        job_id: jobId || null,
        customer_id: customerId || null,
        channel, // EMAIL, SMS, WHATSAPP
        message_type: messageType,
        recipient,
        status, // SENT, FAILED, PENDING
        provider, // BREVO, MSG91, OPENWA
        provider_response: providerResponse || null,
        error_message: errorMessage || null,
        retry_count: 0,
        sent_at: status === 'SENT' ? new Date().toISOString() : null,
        created_at: new Date().toISOString()
      };
      if (!localDb.notification_logs) localDb.notification_logs = [];
      localDb.notification_logs.push(logEntry);
      saveLocalDb();
      const supabaseLog = { ...logEntry };
      if (supabaseLog.job_id && !(localDb.repair_jobs || []).some(j => j.id === supabaseLog.job_id)) {
        supabaseLog.job_id = null;
      }
      await safeSupabaseInsert('notification_logs', supabaseLog);
      return logEntry;
    },
    getLogs: async ({ jobId, channel, search, startDate = '', endDate = '', limit = 50, offset = 0 } = {}) => {
      let logs = [...(localDb.notification_logs || [])];

      if (startDate) {
        const startObj = startDate.length === 10 ? new Date(`${startDate}T00:00:00`) : new Date(startDate);
        const startTime = startObj.getTime();
        if (!isNaN(startTime)) {
          logs = logs.filter(l => {
            if (!l.created_at) return false;
            const t = new Date(l.created_at).getTime();
            return !isNaN(t) && t >= startTime;
          });
        }
      }
      if (endDate) {
        const endObj = endDate.length === 10 ? new Date(`${endDate}T23:59:59.999`) : new Date(endDate);
        const endTime = endObj.getTime();
        if (!isNaN(endTime)) {
          logs = logs.filter(l => {
            if (!l.created_at) return false;
            const t = new Date(l.created_at).getTime();
            return !isNaN(t) && t <= endTime;
          });
        }
      }

      if (jobId) {
        logs = logs.filter(l => l.job_id === jobId);
      }
      if (channel && channel !== 'ALL') {
        logs = logs.filter(l => l.channel === channel);
      }
      if (search) {
        const q = search.toLowerCase();
        logs = logs.filter(l =>
          (l.recipient && l.recipient.toLowerCase().includes(q)) ||
          (l.message_type && l.message_type.toLowerCase().includes(q)) ||
          (l.provider && l.provider.toLowerCase().includes(q))
        );
      }
      // Enrich each log with its repair job number (for the reference column)
      logs = logs.map((l) => {
        const job = (localDb.repair_jobs || []).find((j) => j.id === l.job_id);
        return { ...l, job_number: job?.job_number || '' };
      });
      logs.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      const total = logs.length;
      const sliced = limit ? logs.slice(offset, offset + limit) : logs;
      return { logs: sliced, total };
    },
    delete: async (id) => {
      const idx = (localDb.notification_logs || []).findIndex(l => l.id === id);
      if (idx === -1) return false;
      localDb.notification_logs.splice(idx, 1);
      saveLocalDb();
      await safeSupabaseDelete('notification_logs', id);
      return true;
    },
    bulkDelete: async (ids = []) => {
      if (!Array.isArray(ids) || ids.length === 0) return 0;
      let count = 0;
      for (const id of ids) {
        const idx = (localDb.notification_logs || []).findIndex(l => l.id === id);
        if (idx !== -1) {
          localDb.notification_logs.splice(idx, 1);
          count++;
        }
      }
      saveLocalDb();
      if (isSupabaseConfigured() && ids.length > 0) {
        try {
          await getSupabase().from('notification_logs').delete().in('id', ids);
        } catch (_) {}
      }
      return count;
    }
  },

  // ATTACHMENTS
  attachments: {
    create: async ({ jobId, fileType, fileName, filePath, fileUrl, mimeType, sizeBytes, userId }) => {
      const att = {
        id: uuidv4(),
        job_id: jobId,
        file_type: fileType,
        file_name: fileName,
        file_path: filePath,
        file_url: fileUrl,
        file_size_bytes: sizeBytes,
        mime_type: mimeType,
        uploaded_by_user_id: userId,
        created_at: new Date().toISOString()
      };
      if (!localDb.attachments) localDb.attachments = [];
      localDb.attachments.push(att);
      await safeSupabaseInsert('attachments', att);
      return att;
    },
    listByJobId: async (jobId) => {
      return (localDb.attachments || []).filter(a => a.job_id === jobId);
    }
  },

  // SETTINGS
  settings: {
    get: async (key) => {
      const setting = (localDb.settings || []).find(s => s.key === key);
      return setting ? setting.value : null;
    },
    set: async (key, value, description) => {
      // Branding must not replace cached settings on a rejected write.
      if (key === 'shop_profile_extra') {
        const existing = (localDb.settings || []).find(setting => setting.key === key);
        const setting = { ...existing, key, value, description: description || existing?.description || '', updated_at: new Date().toISOString() };
        if (isSupabaseConfigured()) {
          const { data, error } = await getSupabase().from('settings')
            .upsert(setting, { onConflict: 'key' }).select().single();
          if (error) throw error;
          if (!data) throw new AppError('Shop details could not be saved. Refresh and retry.', 503, 'DATABASE_WRITE_UNCONFIRMED');
        }
        if (existing) Object.assign(existing, setting);
        else (localDb.settings ||= []).push(setting);
        return setting;
      }
      let setting = (localDb.settings || []).find(s => s.key === key);
      if (setting) {
        setting.value = value;
        setting.updated_at = new Date().toISOString();
      } else {
        setting = {
          key,
          value,
          description: description || '',
          updated_at: new Date().toISOString()
        };
        localDb.settings.push(setting);
      }
      saveLocalDb();
      await safeSupabaseUpsert('settings', setting, 'key');
      return setting;
    }
  },


  // BACKUP LOGS
  backup_logs: {
    create: async ({ backup_type = 'MANUAL', status = 'RUNNING', created_by_user_id = null, filename = null }) => {
      const log = {
        id: uuidv4(),
        backup_type,
        status,
        filename,
        drive_file_id: null,
        drive_folder_id: null,
        drive_file_id_2: null,
        drive_folder_id_2: null,
        file_size_bytes: null,
        checksum_md5: null,
        duration_ms: null,
        error_message: null,
        created_by_user_id,
        started_at: new Date().toISOString(),
        completed_at: null,
      };

      if (!localDb.backup_logs) localDb.backup_logs = [];
      localDb.backup_logs.unshift(log);
      saveLocalDb();

      if (isSupabaseConfigured()) {
        try {
          let insertPayload = { ...log };
          let { data, error } = await getSupabase().from('backup_logs').insert(insertPayload).select().single();
          if (error && error.message?.includes('drive_file_id_2')) {
            delete insertPayload.drive_file_id_2;
            delete insertPayload.drive_folder_id_2;
            const retry = await getSupabase().from('backup_logs').insert(insertPayload).select().single();
            data = retry.data;
            error = retry.error;
          }
          if (!error && data) return data;
        } catch (err) {
          console.warn("⚠️ Supabase backup_logs insert fallback to local:", safeErrorDetails(err));
        }
      }

      return log;
    },

    update: async (id, updates) => {
      if (!localDb.backup_logs) localDb.backup_logs = [];
      const idx = localDb.backup_logs.findIndex(b => b.id === id);
      if (idx !== -1) {
        localDb.backup_logs[idx] = { ...localDb.backup_logs[idx], ...updates };
        saveLocalDb();
      }

      if (isSupabaseConfigured()) {
        try {
          let payload = { ...updates };
          let { data, error } = await getSupabase()
            .from('backup_logs')
            .update(payload)
            .eq('id', id)
            .select()
            .single();

          if (error && error.message?.includes('drive_file_id_2')) {
            delete payload.drive_file_id_2;
            delete payload.drive_folder_id_2;
            const retryRes = await getSupabase()
              .from('backup_logs')
              .update(payload)
              .eq('id', id)
              .select()
              .single();
            data = retryRes.data;
            error = retryRes.error;
          }

          if (!error && data) return data;
        } catch (err) {
          console.warn("⚠️ Supabase backup_logs update fallback to local:", safeErrorDetails(err));
        }
      }

      return idx !== -1 ? localDb.backup_logs[idx] : null;
    },

    findById: async (id) => {
      if (isSupabaseConfigured()) {
        try {
          const { data, error } = await getSupabase().from('backup_logs').select('*').eq('id', id).single();
          if (!error && data) return data;
        } catch (err) {
          // fallback
        }
      }
      return (localDb.backup_logs || []).find(b => b.id === id) || null;
    },

    list: async ({ limit = 30, offset = 0 } = {}) => {
      if (isSupabaseConfigured()) {
        try {
          const { data, count, error } = await getSupabase()
            .from('backup_logs')
            .select('*', { count: 'exact' })
            .order('started_at', { ascending: false })
            .range(offset, offset + limit - 1);
          if (!error && data) {
            return { backups: data, total: count || data.length };
          }
        } catch (err) {
          console.warn("⚠️ Supabase backup_logs list fallback to local:", safeErrorDetails(err));
        }
      }

      const all = [...(localDb.backup_logs || [])].sort(
        (a, b) => new Date(b.started_at) - new Date(a.started_at)
      );
      return {
        backups: all.slice(offset, offset + limit),
        total: all.length,
      };
    },

    getLatest: async () => {
      if (isSupabaseConfigured()) {
        try {
          const { data, error } = await getSupabase()
            .from('backup_logs')
            .select('*')
            .order('started_at', { ascending: false })
            .limit(1)
            .single();
          if (!error && data) return data;
        } catch (err) {
          // fallback
        }
      }

      const all = (localDb.backup_logs || []).sort(
        (a, b) => new Date(b.started_at) - new Date(a.started_at)
      );
      return all[0] || null;
    },

    delete: async (id) => {
      if (localDb.backup_logs) {
        localDb.backup_logs = localDb.backup_logs.filter(b => b.id !== id);
        saveLocalDb();
      }
      if (isSupabaseConfigured()) {
        try {
          await getSupabase().from('backup_logs').delete().eq('id', id);
        } catch (err) {
          console.warn("⚠️ Supabase backup_logs delete error:", safeErrorDetails(err));
        }
      }
      return true;
    },

    deleteMany: async (ids) => {
      if (!Array.isArray(ids) || ids.length === 0) return true;
      const idSet = new Set(ids);
      if (localDb.backup_logs) {
        localDb.backup_logs = localDb.backup_logs.filter(b => !idSet.has(b.id));
        saveLocalDb();
      }
      if (isSupabaseConfigured()) {
        try {
          await getSupabase().from('backup_logs').delete().in('id', ids);
        } catch (err) {
          console.warn("⚠️ Supabase backup_logs deleteMany error:", safeErrorDetails(err));
        }
      }
      return true;
    },

    clearStaleJobs: async (maxAgeMinutes = 10) => {
      const staleThreshold = new Date(Date.now() - maxAgeMinutes * 60 * 1000).toISOString();
      const nowIso = new Date().toISOString();

      if (localDb.backup_logs) {
        localDb.backup_logs.forEach(b => {
          if (['RUNNING', 'QUEUED'].includes(b.status) && b.started_at < staleThreshold) {
            b.status = 'FAILED';
            b.error_message = b.error_message || 'Backup job was interrupted or timed out.';
            b.completed_at = b.completed_at || nowIso;
          }
        });
        saveLocalDb();
      }

      if (isSupabaseConfigured()) {
        try {
          await getSupabase()
            .from('backup_logs')
            .update({
              status: 'FAILED',
              error_message: 'Backup job was interrupted or timed out.',
              completed_at: nowIso,
            })
            .in('status', ['RUNNING', 'QUEUED'])
            .lt('started_at', staleThreshold);
        } catch (err) {
          console.warn("⚠️ Supabase backup_logs clearStaleJobs error:", safeErrorDetails(err));
        }
      }
    },

    getRunningJob: async () => {
      // 10 minute stale threshold
      const staleThreshold = new Date(Date.now() - 10 * 60 * 1000).toISOString();

      if (isSupabaseConfigured()) {
        try {
          const { data, error } = await getSupabase()
            .from('backup_logs')
            .select('*')
            .in('status', ['RUNNING', 'QUEUED'])
            .gt('started_at', staleThreshold)
            .order('started_at', { ascending: false })
            .limit(1);
          if (!error && data && data.length > 0) return data[0];
        } catch (err) {
          // fallback
        }
      }

      const running = (localDb.backup_logs || []).find(
        b => ['RUNNING', 'QUEUED'].includes(b.status) && b.started_at > staleThreshold
      );
      return running || null;
    }
  },

  // -------------------------------------------------------------
  // RECYCLE BIN (SOFT DELETE WITH 30-DAY RETENTION)
  // -------------------------------------------------------------
  recycle_bin: {
    add: async ({ entity_type, original_id, title, subtitle, data, deleted_by }) => {
      const now = new Date();
      const purgeAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
      const record = {
        id: uuidv4(),
        entity_type, // 'job' | 'sale' | 'vendor' | 'vendor_mobile' | 'customer' | 'part'
        original_id: String(original_id || ''),
        title: title || 'Deleted Record',
        subtitle: subtitle || '',
        data: data || {},
        deleted_by: deleted_by || 'Staff',
        deleted_at: now.toISOString(),
        purge_at: purgeAt.toISOString(),
      };
      if (localDb) {
        localDb.recycle_bin = localDb.recycle_bin || [];
        localDb.recycle_bin.unshift(record);
      }
      if (isSupabaseConfigured()) {
        try {
          await safeSupabaseInsert('recycle_bin', record);
        } catch (err) {
          console.warn("⚠️ Supabase recycle_bin insert warning:", safeErrorDetails(err));
        }
      }
      return record;
    },

    purgeExpired: async () => {
      const now = Date.now();
      const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
      const cutoff = new Date(now - THIRTY_DAYS_MS).toISOString();
      let purged = 0;
      if (localDb && Array.isArray(localDb.recycle_bin)) {
        const initial = localDb.recycle_bin.length;
        localDb.recycle_bin = localDb.recycle_bin.filter((item) => {
          const deletedTime = new Date(item.deleted_at).getTime();
          return (now - deletedTime) < THIRTY_DAYS_MS;
        });
        purged = initial - localDb.recycle_bin.length;
      }
      if (isSupabaseConfigured()) {
        try {
          const supabase = getSupabase();
          if (supabase) {
            await supabase.from('recycle_bin').delete().lt('deleted_at', cutoff);
          }
        } catch (_) {}
      }
      return purged;
    },

    list: async ({ type = 'ALL', search = '' } = {}) => {
      await ensureFreshSync(3000);
      let all = [];
      if (isSupabaseConfigured()) {
        try {
          const supabase = getSupabase();
          if (supabase) {
            const { data, error } = await supabase
              .from('recycle_bin')
              .select('*')
              .order('deleted_at', { ascending: false });
            if (!error && Array.isArray(data)) {
              all = data;
              if (localDb) localDb.recycle_bin = data;
            }
          }
        } catch (err) {
          console.warn("⚠️ Supabase recycle_bin list fallback to local:", safeErrorDetails(err));
        }
      }

      if (all.length === 0 && localDb?.recycle_bin) {
        all = localDb.recycle_bin;
      }

      const now = Date.now();
      const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

      // Filter out records older than 30 days
      all = all.filter((item) => {
        const deletedTime = new Date(item.deleted_at).getTime();
        return (now - deletedTime) < THIRTY_DAYS_MS;
      });

      const counts = {
        total: all.length,
        jobs: all.filter((i) => i.entity_type === 'job').length,
        sales: all.filter((i) => i.entity_type === 'sale').length,
        vendors: all.filter((i) => i.entity_type === 'vendor' || i.entity_type === 'vendor_mobile').length,
        customers: all.filter((i) => i.entity_type === 'customer').length,
        parts: all.filter((i) => i.entity_type === 'part').length,
      };

      let filtered = [...all];

      if (type && type !== 'ALL') {
        if (type === 'vendor') {
          filtered = filtered.filter((i) => i.entity_type === 'vendor' || i.entity_type === 'vendor_mobile');
        } else {
          filtered = filtered.filter((i) => i.entity_type === type);
        }
      }

      if (search && search.trim()) {
        const q = search.toLowerCase().trim();
        filtered = filtered.filter(
          (i) =>
            (i.title && i.title.toLowerCase().includes(q)) ||
            (i.subtitle && i.subtitle.toLowerCase().includes(q)) ||
            (i.deleted_by && i.deleted_by.toLowerCase().includes(q))
        );
      }

      const items = filtered.map((item) => {
        const deletedTime = new Date(item.deleted_at).getTime();
        const expireTime = deletedTime + THIRTY_DAYS_MS;
        const msLeft = Math.max(0, expireTime - now);
        const daysRemaining = Math.max(0, Math.ceil(msLeft / (24 * 60 * 60 * 1000)));
        return {
          ...item,
          days_remaining: daysRemaining,
        };
      });

      return {
        items,
        total: items.length,
        counts,
      };
    },

    restore: async (id) => {
      let item = null;
      if (localDb?.recycle_bin) {
        item = localDb.recycle_bin.find((i) => i.id === id);
      }
      if (!item && isSupabaseConfigured()) {
        try {
          const supabase = getSupabase();
          if (supabase) {
            const { data, error } = await supabase.from('recycle_bin').select('*').eq('id', id).maybeSingle();
            if (!error && data) item = data;
          }
        } catch (_) {}
      }
      if (!item) throw new Error('Recycle bin record not found or already permanently deleted.');

      const { entity_type, data } = item;

      if (entity_type === 'job' && data.job) {
        localDb.repair_jobs = localDb.repair_jobs || [];
        const exists = localDb.repair_jobs.some((j) => j.id === data.job.id);
        if (!exists) localDb.repair_jobs.unshift(data.job);
        if (data.device) {
          localDb.devices = localDb.devices || [];
          if (!localDb.devices.some(d => d.id === data.device.id)) localDb.devices.push(data.device);
        }
        if (Array.isArray(data.tests)) {
          localDb.repair_tests = localDb.repair_tests || [];
          data.tests.forEach((t) => {
            if (!localDb.repair_tests.some((x) => x.id === t.id)) localDb.repair_tests.push(t);
          });
        }
        if (Array.isArray(data.diagnoses)) {
          localDb.diagnoses = localDb.diagnoses || [];
          data.diagnoses.forEach((d) => {
            if (!localDb.diagnoses.some((x) => x.id === d.id)) localDb.diagnoses.push(d);
          });
        }
        if (Array.isArray(data.statusHistory)) {
          localDb.job_status_history = localDb.job_status_history || [];
          data.statusHistory.forEach((h) => {
            if (!localDb.job_status_history.some((x) => x.id === h.id)) localDb.job_status_history.push(h);
          });
        }
        if (Array.isArray(data.estimates)) {
          localDb.repair_estimates = localDb.repair_estimates || [];
          data.estimates.forEach((e) => {
            if (!localDb.repair_estimates.some((x) => x.id === e.id)) localDb.repair_estimates.push(e);
          });
        }
        if (Array.isArray(data.estimateItems)) {
          localDb.repair_estimate_items = localDb.repair_estimate_items || [];
          data.estimateItems.forEach((ei) => {
            if (!localDb.repair_estimate_items.some((x) => x.id === ei.id)) localDb.repair_estimate_items.push(ei);
          });
        }
        if (Array.isArray(data.invoices)) {
          localDb.invoices = localDb.invoices || [];
          data.invoices.forEach((inv) => {
            if (!localDb.invoices.some((x) => x.id === inv.id)) localDb.invoices.push(inv);
          });
        }
        if (Array.isArray(data.invoiceItems)) {
          localDb.invoice_items = localDb.invoice_items || [];
          data.invoiceItems.forEach((ii) => {
            if (!localDb.invoice_items.some((x) => x.id === ii.id)) localDb.invoice_items.push(ii);
          });
        }
        if (Array.isArray(data.payments)) {
          localDb.payments = localDb.payments || [];
          data.payments.forEach((p) => {
            if (!localDb.payments.some((x) => x.id === p.id)) localDb.payments.push(p);
          });
        }
      } else if (entity_type === 'sale' && data.sale) {
        localDb.sales = localDb.sales || [];
        const exists = localDb.sales.some((s) => s.id === data.sale.id);
        if (!exists) localDb.sales.unshift(data.sale);
      } else if (entity_type === 'vendor' && data.vendor) {
        localDb.vendors = localDb.vendors || [];
        const exists = localDb.vendors.some((v) => v.id === data.vendor.id);
        if (!exists) localDb.vendors.unshift(data.vendor);
        if (Array.isArray(data.mobiles)) {
          localDb.vendor_mobiles = localDb.vendor_mobiles || [];
          data.mobiles.forEach((m) => {
            if (!localDb.vendor_mobiles.some((x) => x.id === m.id)) localDb.vendor_mobiles.push(m);
          });
        }
      } else if (entity_type === 'vendor_mobile' && data.mobile) {
        localDb.vendor_mobiles = localDb.vendor_mobiles || [];
        const exists = localDb.vendor_mobiles.some((m) => m.id === data.mobile.id);
        if (!exists) localDb.vendor_mobiles.unshift(data.mobile);
        if (Array.isArray(data.history)) {
          localDb.vendor_status_history = localDb.vendor_status_history || [];
          data.history.forEach((h) => {
            if (!localDb.vendor_status_history.some((x) => x.id === h.id)) localDb.vendor_status_history.push(h);
          });
        }
      } else if (entity_type === 'customer' && data.customer) {
        localDb.customers = localDb.customers || [];
        const exists = localDb.customers.some((c) => c.id === data.customer.id);
        if (!exists) localDb.customers.unshift(data.customer);
      } else if (entity_type === 'part' && data.part) {
        localDb.parts = localDb.parts || [];
        const exists = localDb.parts.some((p) => p.id === data.part.id);
        if (!exists) localDb.parts.unshift(data.part);
      }

      if (localDb?.recycle_bin) {
        localDb.recycle_bin = localDb.recycle_bin.filter((i) => i.id !== id);
      }

      if (isSupabaseConfigured()) {
        try {
          if (entity_type === 'job' && data.job) {
            if (data.device) await safeSupabaseUpsert('devices', data.device);
            await safeSupabaseUpsert('repair_jobs', data.job);
            if (Array.isArray(data.tests) && data.tests.length > 0) {
              await safeSupabaseUpsert('repair_tests', data.tests);
            }
            if (Array.isArray(data.diagnoses) && data.diagnoses.length > 0) {
              await safeSupabaseUpsert('diagnoses', data.diagnoses);
            }
            if (Array.isArray(data.statusHistory) && data.statusHistory.length > 0) {
              await safeSupabaseUpsert('job_status_history', data.statusHistory);
            }
            if (Array.isArray(data.estimates) && data.estimates.length > 0) {
              await safeSupabaseUpsert('repair_estimates', data.estimates);
            }
            if (Array.isArray(data.estimateItems) && data.estimateItems.length > 0) {
              await safeSupabaseUpsert('repair_estimate_items', data.estimateItems);
            }
            if (Array.isArray(data.invoices) && data.invoices.length > 0) {
              await safeSupabaseUpsert('invoices', data.invoices);
            }
            if (Array.isArray(data.invoiceItems) && data.invoiceItems.length > 0) {
              await safeSupabaseUpsert('invoice_items', data.invoiceItems);
            }
            if (Array.isArray(data.payments) && data.payments.length > 0) {
              await safeSupabaseUpsert('payments', data.payments);
            }
          } else if (entity_type === 'sale' && data.sale) {
            await safeSupabaseUpsert('sales', data.sale);
          } else if (entity_type === 'vendor' && data.vendor) {
            await safeSupabaseUpsert('vendors', data.vendor);
            if (Array.isArray(data.mobiles) && data.mobiles.length > 0) {
              await safeSupabaseUpsert('vendor_mobiles', data.mobiles);
            }
          } else if (entity_type === 'vendor_mobile' && data.mobile) {
            await safeSupabaseUpsert('vendor_mobiles', data.mobile);
            if (Array.isArray(data.history) && data.history.length > 0) {
              await safeSupabaseUpsert('vendor_status_history', data.history);
            }
          } else if (entity_type === 'customer' && data.customer) {
            await safeSupabaseUpsert('customers', data.customer);
          } else if (entity_type === 'part' && data.part) {
            await safeSupabaseUpsert('parts', data.part);
          }

          await safeSupabaseDelete('recycle_bin', id);
        } catch (sbErr) {
          console.warn("⚠️ Supabase restore error:", safeErrorDetails(sbErr));
        }
      }

      return item;
    },

    bulkRestore: async (ids = []) => {
      if (!Array.isArray(ids) || ids.length === 0) return 0;
      let count = 0;
      for (const id of ids) {
        try {
          await db.recycle_bin.restore(id);
          count++;
        } catch (_) {}
      }
      return count;
    },

    delete: async (id) => {
      if (localDb?.recycle_bin) {
        localDb.recycle_bin = localDb.recycle_bin.filter((i) => i.id !== id);
      }
      if (isSupabaseConfigured()) {
        try {
          await safeSupabaseDelete('recycle_bin', id);
        } catch (err) {
          console.warn("⚠️ Supabase recycle_bin delete error:", safeErrorDetails(err));
        }
      }
      return true;
    },

    bulkDelete: async (ids = []) => {
      if (!Array.isArray(ids) || ids.length === 0) return 0;
      const idSet = new Set(ids);
      if (localDb?.recycle_bin) {
        localDb.recycle_bin = localDb.recycle_bin.filter((i) => !idSet.has(i.id));
      }
      if (isSupabaseConfigured()) {
        try {
          const supabase = getSupabase();
          if (supabase) {
            await supabase.from('recycle_bin').delete().in('id', ids);
          }
        } catch (err) {
          console.warn("⚠️ Supabase recycle_bin bulkDelete error:", safeErrorDetails(err));
        }
      }
      return ids.length;
    },

    empty: async (type = 'ALL') => {
      let count = 0;
      if (isSupabaseConfigured()) {
        try {
          const supabase = getSupabase();
          if (supabase) {
            let query = supabase.from('recycle_bin').delete();
            if (type === 'vendor') {
              query = query.in('entity_type', ['vendor', 'vendor_mobile']);
            } else if (type !== 'ALL') {
              query = query.eq('entity_type', type);
            } else {
              query = query.neq('id', '00000000-0000-0000-0000-000000000000');
            }
            const { error, count: deletedCount } = await query;
            if (!error) count = deletedCount || 0;
          }
        } catch (err) {
          console.warn("⚠️ Supabase recycle_bin empty error:", safeErrorDetails(err));
        }
      }
      if (localDb?.recycle_bin) {
        if (type === 'ALL') {
          count = count || localDb.recycle_bin.length;
          localDb.recycle_bin = [];
        } else {
          const before = localDb.recycle_bin.length;
          localDb.recycle_bin = localDb.recycle_bin.filter((i) => {
            if (type === 'vendor') return i.entity_type !== 'vendor' && i.entity_type !== 'vendor_mobile';
            return i.entity_type !== type;
          });
          count = count || (before - localDb.recycle_bin.length);
        }
      }
      return count;
    },
  },

  // GOOGLE REVIEW ASSISTANT SETTINGS
  reviewSettings: {
    get: async () => {
      const extras = (await db.settings.get('shop_profile_extra')) || {};
      const profileLink = Object.hasOwn(extras, 'google_review_url') ? { google_review_url: extras.google_review_url } : {};
      await ensureFreshSync(5000);
      const defaultSettings = {
        id: 'e0000000-0000-0000-0000-000000000001',
        google_review_url: '',
        review_dialog_url: '',
        is_enabled: true,
        invitation_channel: 'WHATSAPP',
        invitation_message: 'Thank you for choosing {shop_name}! We hope your repair experience was good. We would appreciate your honest feedback. Please share your experience here:\n{review_link}',
        ai_enabled: true,
        updated_at: new Date().toISOString(),
      };

      if (isSupabaseConfigured()) {
        try {
          const { data, error } = await getSupabase()
            .from('review_settings')
            .select('*')
            .limit(1)
            .maybeSingle();
          if (!error && data) {
            return { ...defaultSettings, ...data, ...profileLink };
          }
        } catch (_) {}
      }

      // Check fallback key in settings table
      try {
        const custom = await db.settings.get('google_review_settings');
        if (custom && typeof custom === 'object') {
          return { ...defaultSettings, ...custom, ...profileLink };
        }
      } catch (_) {}

      if (localDb.review_settings && localDb.review_settings.length > 0) {
        return { ...defaultSettings, ...localDb.review_settings[0], ...profileLink };
      }

      return { ...defaultSettings, ...profileLink };
    },

    update: async (updates) => {
      const current = await db.reviewSettings.get();
      const updated = {
        ...current,
        ...sanitizeRecord(updates),
        id: (current?.id && current.id.length === 36 && !current.id.includes('default')) ? current.id : 'e0000000-0000-0000-0000-000000000001',
        updated_at: new Date().toISOString(),
      };

      localDb.review_settings = [updated];
      saveLocalDb();

      // Mirror to settings key for permanent persistence
      await db.settings.set('google_review_settings', updated, 'Google Review Assistant Configuration');
      if (updates.google_review_url !== undefined) {
        const extras = (await db.settings.get('shop_profile_extra')) || {};
        await db.settings.set('shop_profile_extra', { ...extras, google_review_url: updates.google_review_url }, 'Shop logos, links and bank details');
      }

      if (isSupabaseConfigured()) {
        try {
          await safeSupabaseUpsert('review_settings', updated, 'id');
        } catch (err) {
          console.warn("⚠️ Supabase review_settings upsert fallback to settings:", safeErrorDetails(err));
        }
      }

      return updated;
    },
  },

  // GOOGLE REVIEW REQUESTS (IDEMPOTENT & SECURE)
  reviewRequests: {
    create: async (data) => {
      localDb.review_requests = localDb.review_requests || [];

      // Idempotency check: 1 invitation per job
      const existing = localDb.review_requests.find(r => r.job_id === data.job_id);
      if (existing) {
        return existing;
      }

      const id = data.id || uuidv4();
      const newRequest = {
        id,
        shop_id: data.shop_id || null,
        job_id: data.job_id,
        invoice_id: data.invoice_id || null,
        customer_id: data.customer_id,
        unique_token: data.unique_token,
        unique_token_hash: data.unique_token_hash,
        rating: data.rating || null,
        customer_feedback: data.customer_feedback || null,
        generated_review: data.generated_review || null,
        edited_review: data.edited_review || null,
        ai_provider: data.ai_provider || null,
        invitation_status: data.invitation_status || 'PENDING',
        invitation_sent_at: data.invitation_sent_at || null,
        review_page_opened_at: null,
        google_redirected_at: null,
        error_message: data.error_message || null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      localDb.review_requests.unshift(newRequest);
      saveLocalDb();

      if (isSupabaseConfigured()) {
        try {
          await safeSupabaseInsert('review_requests', newRequest);
        } catch (err) {
          console.warn("⚠️ Supabase review_requests insert fallback to local:", safeErrorDetails(err));
        }
      }

      // Keep recent cached requests in settings table as durable backup
      try {
        await db.settings.set('cached_review_requests', localDb.review_requests.slice(0, 500));
      } catch (_) {}

      return newRequest;
    },

    findByToken: async (token) => {
      if (!token) return null;
      await ensureFreshSync(3000);
      localDb.review_requests = localDb.review_requests || [];

      let found = localDb.review_requests.find(
        r => r.unique_token === token || r.unique_token_hash === token
      );

      if (!found && isSupabaseConfigured()) {
        try {
          const { data } = await getSupabase()
            .from('review_requests')
            .select('*')
            .or(`unique_token.eq.${token},unique_token_hash.eq.${token}`)
            .maybeSingle();
          if (data) {
            found = data;
            if (!localDb.review_requests.some(r => r.id === data.id)) {
              localDb.review_requests.unshift(data);
            }
          }
        } catch (_) {}
      }

      if (!found) {
        try {
          const cached = await db.settings.get('cached_review_requests');
          if (Array.isArray(cached)) {
            const match = cached.find(r => r.unique_token === token || r.unique_token_hash === token);
            if (match) {
              found = match;
              if (!localDb.review_requests.some(r => r.id === match.id)) {
                localDb.review_requests.unshift(match);
              }
            }
          }
        } catch (_) {}
      }

      if (!found) return null;

      // Populate related job and customer details safely
      const job = (localDb.repair_jobs || []).find(j => j.id === found.job_id) || null;
      const customer = (localDb.customers || []).find(c => c.id === found.customer_id) || null;
      const shop = await db.shops.getProfile();

      return {
        ...found,
        job,
        customer,
        shop,
      };
    },

    findByJobId: async (jobId) => {
      localDb.review_requests = localDb.review_requests || [];
      return localDb.review_requests.find(r => r.job_id === jobId) || null;
    },

    findById: async (id) => {
      localDb.review_requests = localDb.review_requests || [];
      let found = localDb.review_requests.find(r => r.id === id);
      if (!found) {
        try {
          const cached = await db.settings.get('cached_review_requests');
          if (Array.isArray(cached)) {
            const match = cached.find(r => r.id === id);
            if (match) {
              found = match;
              if (!localDb.review_requests.some(r => r.id === match.id)) {
                localDb.review_requests.unshift(match);
              }
            }
          }
        } catch (_) {}
      }
      return found || null;
    },

    update: async (id, updates) => {
      localDb.review_requests = localDb.review_requests || [];
      const idx = localDb.review_requests.findIndex(r => r.id === id);
      if (idx === -1) return null;

      const updated = {
        ...localDb.review_requests[idx],
        ...sanitizeRecord(updates),
        updated_at: new Date().toISOString(),
      };

      localDb.review_requests[idx] = updated;
      saveLocalDb();

      if (isSupabaseConfigured()) {
        try {
          await safeSupabaseUpdate('review_requests', id, updates);
        } catch (_) {}
      }

      try {
        await db.settings.set('cached_review_requests', localDb.review_requests.slice(0, 500));
      } catch (_) {}

      return updated;
    },

    list: async ({ page = 1, limit = 20, status = 'ALL', search = '', rating = 'ALL' } = {}) => {
      await ensureFreshSync(5000);
      localDb.review_requests = localDb.review_requests || [];

      // If local list is empty, try restoring from cached settings
      if (localDb.review_requests.length === 0) {
        try {
          const cached = await db.settings.get('cached_review_requests');
          if (Array.isArray(cached) && cached.length > 0) {
            localDb.review_requests = cached;
          }
        } catch (_) {}
      }

      let all = [...localDb.review_requests];

      // Enrich with customer and job details
      const enriched = all.map(r => {
        const job = (localDb.repair_jobs || []).find(j => j.id === r.job_id);
        const customer = (localDb.customers || []).find(c => c.id === r.customer_id);
        return {
          ...r,
          customer_name: customer?.full_name || 'Customer',
          customer_phone: customer?.phone || customer?.whatsapp_number || 'N/A',
          job_number: job?.job_number || 'N/A',
          device_brand: job?.device?.brand || '',
          device_model: job?.device?.model || 'Device',
          problem: job?.customer_complaint || '',
        };
      });

      let filtered = enriched;

      if (status && status !== 'ALL') {
        filtered = filtered.filter(r => r.invitation_status === status);
      }

      if (rating && rating !== 'ALL') {
        const star = parseInt(rating, 10);
        filtered = filtered.filter(r => r.rating === star);
      }

      if (search && search.trim()) {
        const q = search.toLowerCase().trim();
        filtered = filtered.filter(r =>
          (r.customer_name || '').toLowerCase().includes(q) ||
          (r.customer_phone || '').includes(q) ||
          (r.job_number || '').toLowerCase().includes(q) ||
          (r.device_brand || '').toLowerCase().includes(q) ||
          (r.device_model || '').toLowerCase().includes(q)
        );
      }

      filtered.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

      const total = filtered.length;
      const startIndex = (page - 1) * limit;
      const paginated = filtered.slice(startIndex, startIndex + limit);

      // Compute statistics
      const stats = {
        total: all.length,
        sent: all.filter(r => r.invitation_status === 'SENT').length,
        pending: all.filter(r => r.invitation_status === 'PENDING').length,
        failed: all.filter(r => r.invitation_status === 'FAILED').length,
        awaiting_rating: all.filter(r => !r.rating).length,
        opened: all.filter(r => Boolean(r.review_page_opened_at)).length,
        redirected: all.filter(r => Boolean(r.google_redirected_at)).length,
      };

      return {
        requests: paginated,
        total,
        page,
        limit,
        stats,
      };
    },

    getStats: async () => {
      localDb.review_requests = localDb.review_requests || [];
      const all = localDb.review_requests;
      return {
        total: all.length,
        sent: all.filter(r => r.invitation_status === 'SENT').length,
        pending: all.filter(r => r.invitation_status === 'PENDING').length,
        failed: all.filter(r => r.invitation_status === 'FAILED').length,
        awaiting_rating: all.filter(r => !r.rating).length,
        opened: all.filter(r => Boolean(r.review_page_opened_at)).length,
        redirected: all.filter(r => Boolean(r.google_redirected_at)).length,
      };
    },
  },

  /**
   * Safely wipes all transactional business records (repair jobs, invoices, customers, inventory, etc.)
   * while strictly preserving the Admin login accounts, shop branding, logos, and settings.
   */
  wipeTransactionalData: async () => {
    developmentLog("🚨 [DB] Initiating transactional data wipe...");

    const tablesToWipe = [
      'invoice_items',
      'invoices',
      'sales',
      'payments',
      'repair_estimate_items',
      'repair_estimates',
      'repair_job_parts',
      'repair_job_labor',
      'diagnoses',
      'repair_tests',
      'job_status_history',
      'attachments',
      'repair_jobs',
      'devices',
      'customers',
      'part_stock_movements',
      'parts',
      'vendor_payments',
      'vendor_ledger',
      'vendor_status_history',
      'vendor_mobiles',
      'vendor_transactions',
      'vendors',
      'notifications',
      'notification_logs',
      'expense_entries',
      'recycle_bin',
    ];

    // 1. Wipe via Supabase if configured
    if (isSupabaseConfigured()) {
      const supabase = getSupabase();
      for (const table of tablesToWipe) {
        try {
          await supabase.from(table).delete().neq('id', '00000000-0000-0000-0000-000000000000');
        } catch (err) {
          console.warn("[Database] Table wipe warning", safeErrorDetails(err));
        }
      }
    }

    // 2. Clear local memory mirror
    if (localDb) {
      for (const table of tablesToWipe) {
        if (Array.isArray(localDb[table])) {
          localDb[table] = [];
        }
      }
    }

    developmentLog("✅ [DB] Transactional data wiped successfully. Admin user, shop profile, and settings preserved.");
    return { success: true, tablesWiped: tablesToWipe };
  },

  googleBusinessConnections,
  googleBusinessReviews,
  expenseEntries,
  ...vendorDbMethods,
};

// Periodic auto-purge of records older than 30 days every hour
setInterval(() => {
  try {
    if (db?.recycle_bin) {
      const purged = db.recycle_bin.purgeExpired();
      if (purged > 0) {
        developmentLog("[Recycle Bin] Expired records purged");
      }
    }
  } catch (_) {}
}, 60 * 60 * 1000);

// Periodic background sync from Supabase PostgreSQL every 60 seconds
setInterval(() => {
  if (isSupabaseConfigured()) {
    syncFromSupabase().catch(() => {});
  }
}, 60 * 1000);
