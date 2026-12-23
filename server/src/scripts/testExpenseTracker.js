/**
 * Automated Isolated Integration Tests — Simple Expense & Cash Tracker
 * ---------------------------------------------------------------------
 * Verifies:
 * 1. Auth & role access control
 * 2. Quick suggestion categories (Shop Rent, Shop Maintenance, Nasto, Other Transfer)
 * 3. Give Money (Debit) & Got Money (Credit) manual CRUD & net balance math
 * 4. Automatic Got Money (Credit) from Mobile Repair Payments
 * 5. Automatic Got Money (Credit) from Sell / Item Invoices
 * 6. Filters (entryType, sourceType, category, search) & multi-shop isolation
 */
process.env.PORT = '5893';
process.env.API_URL = 'http://localhost:5893';
process.env.SUPABASE_URL = '';
process.env.SUPABASE_SERVICE_ROLE_KEY = '';
process.env.SUPABASE_ANON_KEY = '';

import assert from 'node:assert/strict';

const { env } = await import('../config/env.js');
env.NODE_ENV = 'test';
env.PORT = 5893;
env.API_URL = 'http://localhost:5893';
env.SUPABASE_URL = '';
env.SUPABASE_SERVICE_ROLE_KEY = '';
env.SUPABASE_ANON_KEY = '';

const { default: app } = await import('../index.js');
const { db, initDb } = await import('../db/db.js');

const BASE_URL = 'http://localhost:5893/api';

const apiReq = async (path, { method = 'GET', token = null, body = undefined } = {}) => {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch (_) {}
  return { status: res.status, json };
};

async function runTests() {
  console.log('\n==================================================================');
  console.log('💸 SIMPLE EXPENSE & CASH TRACKER — INTEGRATION TEST SUITE');
  console.log('==================================================================\n');

  await initDb();
  const shop1 = await db.shops.getProfile();
  assert.ok(shop1?.id, 'Default shop must exist');

  // 1. Auth & Role Guards
  const adminLogin = await apiReq('/auth/login', {
    method: 'POST',
    body: { email: 'admin@mobotech.com', password: 'Admin@123456' },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.json.data.token;

  const techLogin = await apiReq('/auth/login', {
    method: 'POST',
    body: { email: 'tech@mobotech.com', password: 'Tech@123456' },
  });
  if (techLogin.status === 200) {
    const techForbidden = await apiReq('/expenses', { token: techLogin.json.data.token });
    assert.equal(techForbidden.status, 403, 'Technician must not access Expense Tracker');
  }
  assert.equal((await apiReq('/expenses')).status, 401);
  console.log('✅ 1. Authentication & role permissions verified.');

  // 2. Suggestions & Manual Give Money / Got Money Entries
  const initList = await apiReq('/expenses', { token: adminToken });
  assert.equal(initList.status, 200);
  const giveSuggestions = initList.json.data.suggestions.give;
  assert.ok(giveSuggestions.includes('Shop Rent'));
  assert.ok(giveSuggestions.includes('Shop Maintenance'));
  assert.ok(giveSuggestions.includes('Nasto'));
  assert.ok(giveSuggestions.includes('Other Transfer'));

  const rentRes = await apiReq('/expenses', {
    method: 'POST',
    token: adminToken,
    body: {
      entry_type: 'GIVE',
      category: 'Shop Rent',
      amount: 12000,
      payment_mode: 'BANK_TRANSFER',
      description: 'Monthly shop rent',
    },
  });
  assert.equal(rentRes.status, 201);

  const nastoRes = await apiReq('/expenses', {
    method: 'POST',
    token: adminToken,
    body: {
      entry_type: 'GIVE',
      category: 'Nasto',
      amount: 150,
      payment_mode: 'CASH',
      description: 'Evening tea & snacks',
    },
  });
  assert.equal(nastoRes.status, 201);
  const nastoId = nastoRes.json.data.entry.id;

  // Edit manual Nasto entry: 150 -> 200
  const editNasto = await apiReq(`/expenses/${nastoId}`, {
    method: 'PUT',
    token: adminToken,
    body: { amount: 200 },
  });
  assert.equal(editNasto.status, 200);
  assert.equal(editNasto.json.data.entry.amount, 200);

  const manualGot = await apiReq('/expenses', {
    method: 'POST',
    token: adminToken,
    body: {
      entry_type: 'GOT',
      category: 'Owner Deposit / Opening Cash',
      amount: 5000,
      payment_mode: 'CASH',
      description: 'Counter cash deposit',
    },
  });
  assert.equal(manualGot.status, 201);
  console.log('✅ 2. Quick suggestions, Give Money & Got Money CRUD verified.');

  // 3. Auto Got Money (Credit) when Mobile Repair Payment is recorded
  const custRes = await apiReq('/customers', {
    method: 'POST',
    token: adminToken,
    body: { full_name: 'Ramesh Bhai', phone: '9898012345', email: 'ramesh@test.com' },
  });
  assert.equal(custRes.status, 201);

  const jobRes = await apiReq('/jobs', {
    method: 'POST',
    token: adminToken,
    body: {
      customer_id: custRes.json.data.customer.id,
      device_data: { brand: 'Samsung', model: 'Galaxy S23', imei: '351234567899001' },
      customer_complaint: 'Charging IC issue',
    },
  });
  assert.equal(jobRes.status, 201);
  const jobId = jobRes.json.data.job.id;

  const estRes = await apiReq(`/jobs/${jobId}/estimate`, {
    method: 'POST',
    token: adminToken,
    body: { labor_charge: 2500, items: [], discount: 0, tax_rate: 0 },
  });
  assert.equal(estRes.status, 200);

  const payRes = await apiReq('/payments', {
    method: 'POST',
    token: adminToken,
    body: { job_id: jobId, amount: 2500, payment_method: 'UPI', notes: 'Paid via GPay' },
  });
  assert.equal(payRes.status, 201);
  console.log('✅ 3. Mobile Repair payment created.');

  // 4. Auto Got Money (Credit) when Item / Phone Sale is created
  const saleRes = await apiReq('/sales', {
    method: 'POST',
    token: adminToken,
    body: {
      customer_name: 'Mahesh Walk-in',
      customer_phone: '9898098765',
      payment_mode: 'CASH',
      gst_enabled: false,
      items: [{ name: '20W Fast Charger', quantity: 2, unit_price: 900 }],
    },
  });
  assert.equal(saleRes.status, 201);
  console.log('✅ 4. Direct Item Sale created.');

  // 5. Verify Unified Expense Table has BOTH manual Give/Got + Auto Repair + Auto Sale
  const unified = await apiReq('/expenses', { token: adminToken });
  assert.equal(unified.status, 200);
  const { entries, stats } = unified.json.data;

  const autoRepairEntry = entries.find((e) => e.source_type === 'AUTO_REPAIR');
  const autoSaleEntry = entries.find((e) => e.source_type === 'AUTO_SALE');
  assert.ok(autoRepairEntry, 'Auto Mobile Repair entry must appear on Got Money side');
  assert.equal(autoRepairEntry.entry_type, 'GOT');
  assert.equal(autoRepairEntry.amount, 2500);

  assert.ok(autoSaleEntry, 'Auto Item Sale entry must appear on Got Money side');
  assert.equal(autoSaleEntry.entry_type, 'GOT');
  assert.equal(autoSaleEntry.amount, 1800);

  // Unique Transaction IDs across EVERY unified row + searchable by Txn ID
  const txnIds = entries.map((e) => e.transaction_id);
  assert.ok(txnIds.every((id) => typeof id === 'string' && id.trim().length > 0), 'Every row must have a transaction_id');
  assert.equal(new Set(txnIds).size, txnIds.length, 'Every row transaction_id must be strictly unique');

  const rentTxnId = rentRes.json.data.entry.transaction_id;
  assert.ok(rentTxnId?.startsWith('TXN-'), 'Manual entry must receive TXN-YYYY-NNNNN ID');
  const txnSearchRes = await apiReq(`/expenses?search=${encodeURIComponent(rentTxnId)}`, { token: adminToken });
  assert.equal(txnSearchRes.json.data.total, 1, 'Search by unique transaction_id must match exact entry');
  assert.equal(txnSearchRes.json.data.entries[0].id, rentRes.json.data.entry.id);

  // Totals: Got = 5000 (manual) + 2500 (repair) + 1800 (sale) = 9300; Give = 12000 + 200 = 12200
  assert.equal(stats.repair_got, 2500);
  assert.equal(stats.sale_got, 1800);
  assert.equal(stats.manual_got, 5000);
  assert.equal(stats.total_got, 9300);
  assert.equal(stats.total_give, 12200);
  assert.equal(stats.net_balance, -2900);

  // Protect auto entries from accidental deletion via expense endpoint
  const protectAutoDel = await apiReq(`/expenses/${autoRepairEntry.id}`, {
    method: 'DELETE',
    token: adminToken,
  });
  assert.equal(protectAutoDel.status, 400);

  // Filter checks
  const nastoFilter = await apiReq('/expenses?category=Nasto', { token: adminToken });
  assert.equal(nastoFilter.json.data.total, 1);
  const gotFilter = await apiReq('/expenses?entryType=GOT&sourceType=AUTO_SALE', { token: adminToken });
  assert.equal(gotFilter.json.data.total, 1);
  console.log('✅ 5. Unified table, auto Got Money credits, readonly guard & filters verified.');

  // 6. Multi-shop Tenant Isolation & Manual Delete
  const shop2 = await db.shops.create({
    id: 'd0000000-0000-0000-0000-000000000004',
    name: 'Branch 2',
    email: 'b2exp@mobotech.com',
  });
  await db.users.create({
    email: 'b2exp@mobotech.com',
    password_hash: (await db.users.findByEmail('admin@mobotech.com')).password_hash,
    full_name: 'Branch 2 Admin',
    role_id: 'admin',
    shop_id: shop2.id,
    is_active: true,
  });
  const shop2Token = (
    await apiReq('/auth/login', {
      method: 'POST',
      body: { email: 'b2exp@mobotech.com', password: 'Admin@123456' },
    })
  ).json.data.token;

  const shop2Entries = await apiReq('/expenses', { token: shop2Token });
  assert.equal(shop2Entries.status, 200);
  assert.equal(shop2Entries.json.data.total, 0, 'Shop 2 must not see Shop 1 expenses, repairs, or sales');

  const delNasto = await apiReq(`/expenses/${nastoId}`, { method: 'DELETE', token: adminToken });
  assert.equal(delNasto.status, 200);
  const afterDel = await apiReq('/expenses', { token: adminToken });
  assert.equal(afterDel.json.data.stats.total_give, 12000);

  // 7. Bulk Delete: guards + multi-shop isolation + batch removal
  const bulkAutoReject = await apiReq('/expenses/bulk-delete', {
    method: 'POST',
    token: adminToken,
    body: { ids: [autoRepairEntry.id] },
  });
  assert.equal(bulkAutoReject.status, 400, 'Pure auto-entry bulk delete must be blocked');

  const rentId = rentRes.json.data.entry.id;
  const manualGotId = manualGot.json.data.entry.id;
  const crossShopBulk = await apiReq('/expenses/bulk-delete', {
    method: 'POST',
    token: shop2Token,
    body: { ids: [rentId] },
  });
  assert.equal(crossShopBulk.status, 404, 'Shop 2 must not bulk-delete Shop 1 entries');

  const bulkDelOk = await apiReq('/expenses/bulk-delete', {
    method: 'POST',
    token: adminToken,
    body: { ids: [rentId, manualGotId] },
  });
  assert.equal(bulkDelOk.status, 200);
  assert.equal(bulkDelOk.json.data.deletedCount, 2);

  const afterBulk = await apiReq('/expenses', { token: adminToken });
  assert.equal(afterBulk.json.data.stats.total_give, 0);
  assert.equal(afterBulk.json.data.stats.manual_got, 0);
  assert.equal(afterBulk.json.data.stats.total_got, 4300); // 2500 repair + 1800 sale remain intact
  console.log('✅ 6 & 7. Multi-shop isolation, unique Txn ID search & bulk delete verified.');

  console.log('\n==================================================================');
  console.log('🎉 ALL 6 SIMPLE EXPENSE TRACKER INTEGRATION TESTS PASSED 100%!');
  console.log('==================================================================\n');
  process.exit(0);
}

runTests().catch((err) => {
  console.error('❌ EXPENSE TRACKER TEST FAILED:', err);
  process.exit(1);
});
