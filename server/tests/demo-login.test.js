import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createInitialSeedData } from '../src/db/seedData.js';
import { DEMO_ACCOUNTS } from '../src/utils/demoAccounts.js';

const seed = await createInitialSeedData();
let users;
mock.module('../src/config/env.js', { namedExports: { env: { JWT_SECRET: 'offline-test-only-secret' } } });
mock.module('../src/db/db.js', { namedExports: { db: {
  users: { findByEmail: async email => users.find(user => user.email === email) || null },
} } });
const { login } = await import('../src/controllers/authController.js');
beforeEach(() => { users = structuredClone(seed.users); });

const passwords = { admin: 'Admin@123456', technician: 'Tech@123456', staff: 'Staff@123456', developer: 'Developer@123456' };
async function signIn(email, password) {
  let response;
  let error;
  await login({ body: { email, password } }, { json: value => { response = value; } }, value => { error = value; });
  return { response, error };
}

test('all fresh demo accounts use demo.com and authenticate with their existing passwords', async () => {
  for (const account of DEMO_ACCOUNTS) {
    const user = users.find(row => row.id === account.id);
    assert.equal(user.email, account.email);
    const { response, error } = await signIn(account.email, passwords[account.role_id]);
    assert.equal(error, undefined);
    assert.equal(response.data.user.id, account.id);
    assert.equal(response.data.user.password_hash, undefined);
    assert.ok(response.data.token);
  }
});

test('existing seeded accounts accept demo addresses without modifying IDs or saved passwords', async () => {
  for (const account of DEMO_ACCOUNTS) users.find(row => row.id === account.id).email = account.legacyEmail;
  const before = structuredClone(users);
  for (const account of DEMO_ACCOUNTS) {
    const { response, error } = await signIn(account.email, passwords[account.role_id]);
    assert.equal(error, undefined);
    assert.equal(response.data.user.id, account.id);
  }
  assert.deepEqual(users, before);
});

test('legacy seeded login addresses remain compatible with fresh demo accounts', async () => {
  const account = DEMO_ACCOUNTS[0];
  assert.equal((await signIn(account.legacyEmail, passwords.admin)).response.data.user.id, account.id);
});

test('aliases still require the correct saved password and an active account', async () => {
  const account = DEMO_ACCOUNTS[0];
  assert.equal((await signIn(account.legacyEmail, 'WrongPassword')).error.code, 'AUTH_INVALID_CREDENTIALS');
  users.find(row => row.id === account.id).is_active = false;
  assert.equal((await signIn(account.legacyEmail, passwords.admin)).error.code, 'AUTH_ACCOUNT_DISABLED');
  assert.equal((await signIn(account.email, passwords.admin)).error.code, 'AUTH_ACCOUNT_DISABLED');
});

test('legacy aliases never select an unrelated account or a changed role', async () => {
  const account = DEMO_ACCOUNTS[0];
  const user = users.find(row => row.id === account.id);
  user.email = account.legacyEmail;
  user.id = 'unrelated-account';
  assert.equal((await signIn(account.email, passwords.admin)).error.code, 'AUTH_INVALID_CREDENTIALS');
  user.id = account.id;
  user.role_id = 'staff';
  assert.equal((await signIn(account.email, passwords.admin)).error.code, 'AUTH_INVALID_CREDENTIALS');
});
