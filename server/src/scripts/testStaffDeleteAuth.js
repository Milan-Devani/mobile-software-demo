/**
 * Automated Isolated Integration Tests — Staff Delete & Bulk Delete Auth Lockout
 * ----------------------------------------------------------------------------
 * Verifies:
 * 1. Creating staff users and logging in with their email + password
 * 2. Single delete removes staff from /auth/users and blocks subsequent login + old JWT
 * 3. Bulk delete removes selected staff accounts while protecting self-account
 * 4. Bulk deleting only self-account is rejected cleanly (400 CANNOT_DELETE_SELF)
 * 5. Non-developer admins cannot bulk-delete developer accounts
 * 6. Soft-disabled / scrubbed fallback users cannot appear in list, log in, or use old JWT
 */
process.env.PORT = '5894';
process.env.API_URL = 'http://localhost:5894';
process.env.SUPABASE_URL = '';
process.env.SUPABASE_SERVICE_ROLE_KEY = '';
process.env.SUPABASE_ANON_KEY = '';

import assert from 'node:assert/strict';

const { env } = await import('../config/env.js');
env.NODE_ENV = 'test';
env.PORT = 5894;
env.API_URL = 'http://localhost:5894';
env.SUPABASE_URL = '';
env.SUPABASE_SERVICE_ROLE_KEY = '';
env.SUPABASE_ANON_KEY = '';

await import('../index.js');
const { db, initDb } = await import('../db/db.js');

const BASE_URL = 'http://localhost:5894/api';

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
  console.log('🔐 STAFF DELETE, BULK DELETE & AUTH LOCKOUT — INTEGRATION SUITE');
  console.log('==================================================================\n');

  await initDb();

  // 1. Admin login
  const adminLogin = await apiReq('/auth/login', {
    method: 'POST',
    body: { email: 'admin@mobotech.com', password: 'Admin@123456' },
  });
  assert.equal(adminLogin.status, 200, 'Admin login must succeed');
  const adminToken = adminLogin.json.data.token;
  const adminUser = adminLogin.json.data.user;

  // 2. Create 3 test staff accounts
  const makeStaff = async (tag, role_id = 'staff') => {
    const email = `${tag}@mobotech.com`;
    const password = 'StaffPass@123';
    const created = await apiReq('/auth/users', {
      method: 'POST',
      token: adminToken,
      body: { full_name: `Test ${tag}`, email, password, role_id, phone: '9876500099' },
    });
    assert.equal(created.status, 201, `Create ${email} must succeed`);

    const login = await apiReq('/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    assert.equal(login.status, 200, `Initial login for ${email} must succeed`);
    return {
      id: created.json.data.user.id,
      email,
      password,
      token: login.json.data.token,
    };
  };

  const staffSingle = await makeStaff('single_del_user', 'technician');
  const staffBulk1 = await makeStaff('bulk_del_user1', 'staff');
  const staffBulk2 = await makeStaff('bulk_del_user2', 'technician');
  console.log('✅ 1-2. Created 3 test staff users and verified initial logins succeed.');

  // 3. Single delete blocks subsequent login AND invalidates prior JWT
  const singleDelRes = await apiReq(`/auth/users/${staffSingle.id}`, {
    method: 'DELETE',
    token: adminToken,
  });
  assert.equal(singleDelRes.status, 200);

  const singleRelogin = await apiReq('/auth/login', {
    method: 'POST',
    body: { email: staffSingle.email, password: staffSingle.password },
  });
  assert.equal(singleRelogin.status, 401, 'Deleted single user must not log in with email/password');

  const singleMixedCaseRelogin = await apiReq('/auth/login', {
    method: 'POST',
    body: { email: `  ${staffSingle.email.toUpperCase()}  `, password: staffSingle.password },
  });
  assert.equal(singleMixedCaseRelogin.status, 401, 'Case/whitespace variation must not bypass delete lockout');

  const singleJwtCheck = await apiReq('/auth/me', { token: staffSingle.token });
  assert.equal(singleJwtCheck.status, 401, 'Deleted user existing JWT must fail immediately');
  console.log('✅ 3. Single delete blocks login (exact/uppercase email) and old JWT.');

  // 4. Bulk delete removes staffBulk1 & staffBulk2 while protecting admin self-account
  const bulkDelRes = await apiReq('/auth/users/bulk-delete', {
    method: 'POST',
    token: adminToken,
    body: { ids: [staffBulk1.id, staffBulk2.id, adminUser.id] },
  });
  assert.equal(bulkDelRes.status, 200);
  assert.equal(bulkDelRes.json.data.count, 2, 'Bulk delete must delete 2 targets and ignore self ID');

  for (const deleted of [staffBulk1, staffBulk2]) {
    const loginAttempt = await apiReq('/auth/login', {
      method: 'POST',
      body: { email: deleted.email, password: deleted.password },
    });
    assert.equal(loginAttempt.status, 401, `Deleted user ${deleted.email} must not log in`);

    const meCheck = await apiReq('/auth/me', { token: deleted.token });
    assert.equal(meCheck.status, 401, `Deleted user ${deleted.email} JWT must be rejected`);
  }

  const usersAfterBulk = await apiReq('/auth/users', { token: adminToken });
  assert.equal(usersAfterBulk.status, 200);
  const remainingIds = new Set(usersAfterBulk.json.data.users.map((u) => u.id));
  assert.ok(!remainingIds.has(staffSingle.id), 'Single-deleted user must be absent from list');
  assert.ok(!remainingIds.has(staffBulk1.id), 'Bulk-deleted user 1 must be absent from list');
  assert.ok(!remainingIds.has(staffBulk2.id), 'Bulk-deleted user 2 must be absent from list');
  assert.ok(remainingIds.has(adminUser.id), 'Admin self-account must remain active');
  console.log('✅ 4. Bulk delete removes multiple staff, protects admin self, and blocks logins/JWTs.');

  // 5. Reject bulk deleting self-only ID & protect developer accounts from admin bulk delete
  const selfOnlyRes = await apiReq('/auth/users/bulk-delete', {
    method: 'POST',
    token: adminToken,
    body: { ids: [adminUser.id] },
  });
  assert.equal(selfOnlyRes.status, 400);
  assert.equal(selfOnlyRes.json.code, 'CANNOT_DELETE_SELF');

  const devUser = await db.users.findByEmail('developer@mobotech.com');
  assert.ok(devUser?.id, 'Seeded developer user must exist');
  const adminAttemptDevDelete = await apiReq('/auth/users/bulk-delete', {
    method: 'POST',
    token: adminToken,
    body: { ids: [devUser.id] },
  });
  assert.equal(adminAttemptDevDelete.status, 404, 'Admin must not delete developer accounts');
  console.log('✅ 5. Self-delete guard and developer account protection verified.');

  // 6. Soft-disabled / scrubbed fallback account also blocked from list, login, and existing JWT
  const fallbackStaff = await makeStaff('fallback_scrub_user', 'staff');
  const rawUser = await db.users.findById(fallbackStaff.id);
  rawUser.is_active = false;
  rawUser.password_hash = '!ACCOUNT_DELETED!';

  const disabledLogin = await apiReq('/auth/login', {
    method: 'POST',
    body: { email: fallbackStaff.email, password: fallbackStaff.password },
  });
  assert.equal(disabledLogin.status, 403);
  assert.equal(disabledLogin.json.code, 'AUTH_ACCOUNT_DISABLED');

  const disabledMe = await apiReq('/auth/me', { token: fallbackStaff.token });
  assert.equal(disabledMe.status, 403);
  assert.equal(disabledMe.json.code, 'AUTH_ACCOUNT_DISABLED');

  const listWithoutDisabled = await apiReq('/auth/users', { token: adminToken });
  assert.ok(
    !listWithoutDisabled.json.data.users.some((u) => u.id === fallbackStaff.id),
    'Deactivated/scrubbed user must stay hidden from Staff & Users list'
  );
  console.log('✅ 6. Soft-disabled/scrubbed fallback lockout and list filtering verified.');

  console.log('\n==================================================================');
  console.log('🎉 ALL 6 STAFF DELETE & AUTH LOCKOUT TESTS PASSED 100%!');
  console.log('==================================================================\n');
  process.exit(0);
}

runTests().catch((err) => {
  console.error('❌ STAFF DELETE AUTH TEST FAILED:', err);
  process.exit(1);
});
