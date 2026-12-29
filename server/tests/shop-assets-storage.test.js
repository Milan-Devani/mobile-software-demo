import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const initial = { id: 'shop-1', name: 'Existing Shop', logo_url: '/light.png' };
let remote;
let extra;
let configured = false;
let failWrite = false;
let failExtras = false;
let extraWrites;
const client = { from: table => {
  assert.equal(table, 'shops');
  let updates;
  const query = {
    select: () => query, limit: () => query, eq: () => query,
    update: value => { updates = value; return query; },
    single: async () => {
      if (updates && failWrite) return { data: null, error: new Error('Storage unavailable') };
      if (updates) remote = { ...remote, ...updates };
      return { data: { ...remote }, error: null };
    },
  };
  return query;
} };
mock.module('../src/config/supabase.js', { namedExports: {
  isSupabaseConfigured: () => configured, getSupabase: () => client,
} });
mock.module('../src/db/seedData.js', { namedExports: {
  createInitialSeedData: async () => ({ shops: [{ ...initial }], users: [], settings: [], roles: [] }),
} });
const interval = globalThis.setInterval;
const intervalMock = mock.method(globalThis, 'setInterval', (...args) => interval(...args).unref());
const { db, initDb, getRawLocalDb } = await import('../src/db/db.js');
intervalMock.mock.restore();
mock.method(db.settings, 'get', async key => key === 'shop_profile_extra' ? structuredClone(extra) : null);
mock.method(db.settings, 'set', async (key, value) => {
  assert.equal(key, 'shop_profile_extra');
  extraWrites++;
  if (failExtras) throw new Error('Extra storage unavailable');
  extra = structuredClone(value);
  return extra;
});

beforeEach(async () => {
  configured = false;
  remote = { ...initial };
  extra = { logo_url_dark: '/dark.png', instagram_qr_url: '/qr.png' };
  failWrite = false;
  failExtras = false;
  extraWrites = 0;
  await initDb();
  configured = true;
});

test('remote profile saves return dark logos and social extras omitted by the shops table', async () => {
  const saved = await db.shops.updateProfile({ name: 'Renamed Shop', instagram_url: '@new_shop', facebook_url: 'facebook.com/newshop' });
  assert.equal(saved.logo_url_dark, '/dark.png');
  assert.equal(saved.instagram_qr_url, '/qr.png');
  assert.equal(saved.instagram_url, '@new_shop');
  assert.equal(saved.facebook_url, 'facebook.com/newshop');
  assert.equal(remote.instagram_url, undefined);
  assert.equal((await db.shops.getProfile()).instagram_url, '@new_shop');
});

test('cleared logos and links remain cleared after a remote read', async () => {
  await db.shops.updateProfile({ logo_url_dark: '', instagram_qr_url: '', instagram_url: '', facebook_url: '' });
  const profile = await db.shops.getProfile();
  assert.equal(profile.logo_url_dark, '');
  assert.equal(profile.instagram_qr_url, '');
  assert.equal(profile.instagram_url, '');
  assert.equal(profile.logo_url, '/light.png');
});

test('a rejected profile save preserves the previously cached logos, links and shop identity', async () => {
  const previous = structuredClone(await db.shops.getProfile());
  failWrite = true;
  await assert.rejects(db.shops.updateProfile({ name: 'Unsaved Shop', logo_url: '/unsaved.png', logo_url_dark: '/unsaved-dark.png' }), /Storage unavailable/);
  assert.deepEqual(getRawLocalDb().shops[0], previous);
  assert.equal(extra.logo_url_dark, '/dark.png');
  assert.equal(extraWrites, 0);
});

test('a failed extra-settings write rolls back the shop fields and preserves cached data', async () => {
  const previous = structuredClone(await db.shops.getProfile());
  failExtras = true;
  await assert.rejects(db.shops.updateProfile({ name: 'Unsaved Shop', logo_url_dark: '/unsaved.png' }), /Extra storage unavailable/);
  assert.equal(remote.name, initial.name);
  assert.equal(extra.logo_url_dark, '/dark.png');
  assert.deepEqual(getRawLocalDb().shops[0], previous);
});
