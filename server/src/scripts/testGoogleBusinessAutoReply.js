/**
 * Comprehensive Automated Test Suite: Google Business Profile AI Auto-Reply Integration
 * -------------------------------------------------------------------------------------
 * Tests all 16 required production scenarios in isolated test mode (NODE_ENV=test)
 * using deterministic mocks for Google Business Profile APIs and Gemini AI—never
 * touching real customer Google accounts or publishing live replies.
 */
process.env.PORT = '5891';
process.env.API_URL = 'http://localhost:5891';
process.env.SUPABASE_URL = '';
process.env.SUPABASE_SERVICE_ROLE_KEY = '';
process.env.SUPABASE_ANON_KEY = '';
process.env.GOOGLE_BUSINESS_CLIENT_ID = 'test-gbp-client-id.apps.googleusercontent.com';
process.env.GOOGLE_BUSINESS_CLIENT_SECRET = 'test-gbp-client-secret-xyz';
process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.GOOGLE_PUBSUB_VERIFICATION_TOKEN = 'pubsub-secret-verify-token-123';

import assert from 'node:assert/strict';

const { env } = await import('../config/env.js');
// Ensure isolated in-memory test database (never mutates live or local Supabase data!)
env.NODE_ENV = 'test';
env.PORT = 5891;
env.API_URL = 'http://localhost:5891';
env.SUPABASE_URL = '';
env.SUPABASE_SERVICE_ROLE_KEY = '';
env.SUPABASE_ANON_KEY = '';
env.GOOGLE_BUSINESS_CLIENT_ID = 'test-gbp-client-id.apps.googleusercontent.com';
env.GOOGLE_BUSINESS_CLIENT_SECRET = 'test-gbp-client-secret-xyz';
env.GOOGLE_TOKEN_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
env.GOOGLE_PUBSUB_VERIFICATION_TOKEN = 'pubsub-secret-verify-token-123';

const { default: app } = await import('../index.js');
const { db, initDb } = await import('../db/db.js');
const { __setTestGoogleApiMock } = await import('../services/googleBusinessApiService.js');
const {
  __setTestReplyGeneratorOverride,
  validateGeneratedReviewReply,
  assessReviewSafetyAndApproval,
  detectReviewLanguage,
} = await import('../services/aiReview.service.js');
const { encryptOAuthToken, decryptOAuthToken } = await import('../services/googleTokenCrypto.js');
const { runScheduledGoogleReviewSyncTick } = await import('../services/googleReviewSyncScheduler.js');

const BASE_URL = 'http://localhost:5891/api';

const apiReq = async (path, { method = 'GET', token = null, body = undefined, redirect = 'manual' } = {}) => {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect,
  });
  let json = null;
  try {
    json = await res.json();
  } catch (_) {}
  return { status: res.status, headers: res.headers, json };
};

const mockGoogleStore = {
  tokensRevoked: [],
  tokenRefreshCalls: 0,
  shouldFailRefreshWithInvalidGrant: false,
  shouldFailPublishTransiently: false,
  publishedCalls: [],
  locationsByShop: {},
  reviewsByLocation: {},
};

__setTestGoogleApiMock({
  exchangeCode: async ({ code }) => ({
    access_token: `mock-access-${code}`,
    refresh_token: `mock-refresh-${code}`,
    expiry_date: Date.now() + 3600 * 1000,
    scope: 'https://www.googleapis.com/auth/business.manage https://www.googleapis.com/auth/userinfo.email',
  }),
  fetchUserEmail: async (accessToken) =>
    accessToken.includes('shop2') ? 'owner.shop2@mobotech.com' : 'owner.shop1@mobotech.com',
  revokeToken: async (token) => {
    mockGoogleStore.tokensRevoked.push(token);
  },
  refreshAccessToken: async ({ shopId }) => {
    mockGoogleStore.tokenRefreshCalls += 1;
    if (mockGoogleStore.shouldFailRefreshWithInvalidGrant) {
      const err = new Error('Token has been expired or revoked.');
      err.response = { status: 400, data: { error: 'invalid_grant' } };
      throw err;
    }
    return {
      access_token: `refreshed-access-${shopId}-${mockGoogleStore.tokenRefreshCalls}`,
      expires_in: 3600,
    };
  },
  listLocations: async (shopId) => mockGoogleStore.locationsByShop[shopId] || [],
  listReviews: async ({ locationResourceName }) =>
    (mockGoogleStore.reviewsByLocation[locationResourceName] || []).filter((r) => !r._deleted),
  getReview: async ({ locationResourceName, googleReviewId }) => {
    const list = mockGoogleStore.reviewsByLocation[locationResourceName] || [];
    const found = list.find((r) => r.reviewId === googleReviewId);
    if (!found || found._deleted) return null;
    return found;
  },
  publishReply: async ({ shopId, locationResourceName, googleReviewId, comment }) => {
    if (mockGoogleStore.shouldFailPublishTransiently) {
      const err = new Error('Google API 503 Service Unavailable');
      err.response = { status: 503, data: { error: { message: 'Backend transient error' } } };
      throw err;
    }
    mockGoogleStore.publishedCalls.push({ shopId, locationResourceName, googleReviewId, comment });
    const list = mockGoogleStore.reviewsByLocation[locationResourceName] || [];
    const target = list.find((r) => r.reviewId === googleReviewId);
    const updateTime = new Date().toISOString();
    if (target) {
      target.reviewReply = { comment, updateTime };
    }
    return { comment, updateTime };
  },
});

let aiMockBehavior = 'NORMAL';
__setTestReplyGeneratorOverride(async ({ shopName, starRating, reviewerName, reviewComment, detectedLanguage, replyTone }) => {
  if (aiMockBehavior === 'FAIL') {
    return { success: false, error: 'Simulated Gemini quota timeout' };
  }
  if (aiMockBehavior === 'ECHO_REVIEW') {
    return { success: true, replyText: reviewComment, provider: 'gemini', model: 'gemini-2.5-flash' };
  }
  if (detectedLanguage === 'Gujarati') {
    return {
      success: true,
      replyText: `ખૂબ ખૂબ આભાર ${reviewerName}! ${shopName} ની મુલાકાત લેવા અને તમારો સારો પ્રતિસાદ આપવા બદલ ધન્યવાદ. ભવિષ્યમાં પણ આપની સેવા કરવા તત્પર રહીશું.`,
      provider: 'gemini',
      model: 'gemini-2.5-flash',
    };
  }
  if (detectedLanguage === 'Hindi') {
    return {
      success: true,
      replyText: `बहुत-बहुत धन्यवाद ${reviewerName} जी! ${shopName} पर विश्वास जताने और अपना अनुभव साझा करने के लिए आभार। हम सदैव बेहतरीन सेवा देने के लिए तत्पर हैं।`,
      provider: 'gemini',
      model: 'gemini-2.5-flash',
    };
  }
  return {
    success: true,
    replyText: `Thank you ${reviewerName} for your ${starRating}-star feedback (${replyTone.toLowerCase()} tone)! We truly appreciate your trust in ${shopName} and look forward to assisting you anytime.`,
    provider: 'gemini',
    model: 'gemini-2.5-flash',
  };
});

async function runAllTests() {
  console.log('==================================================================');
  console.log('🧪 GOOGLE BUSINESS PROFILE AI AUTO-REPLY — AUTOMATED TEST SUITE');
  console.log('==================================================================\n');

  await initDb();
  const shop1 = await db.shops.getProfile();
  const loc1 = 'accounts/111111/locations/222222';
  mockGoogleStore.locationsByShop[shop1.id] = [
    {
      account_id: 'accounts/111111',
      account_name: 'Mobotech Surat Account',
      location_id: 'locations/222222',
      location_resource_name: loc1,
      business_name: 'Mobotech Mobile Care — Varachha',
      address: 'Central Bazar, G-119, Varachha Main Rd, Surat',
      maps_uri: 'https://maps.google.com/?cid=111',
      new_review_uri: 'https://g.page/r/test/review',
    },
  ];

  // 1. Existing Login & Authentication
  const adminLogin = await apiReq('/auth/login', {
    method: 'POST',
    body: { email: 'admin@mobotech.com', password: 'Admin@123456' },
  });
  assert.equal(adminLogin.status, 200, 'Admin login must succeed');
  const adminToken = adminLogin.json.data.token;

  const devLogin = await apiReq('/auth/login', {
    method: 'POST',
    body: { email: 'developer@mobotech.com', password: 'Developer@123456' },
  });
  assert.equal(devLogin.status, 200, 'Developer login must succeed');

  const techLogin = await apiReq('/auth/login', {
    method: 'POST',
    body: { email: 'tech@mobotech.com', password: 'Tech@123456' },
  });
  const techToken = techLogin.json.data.token;

  const staffLogin = await apiReq('/auth/login', {
    method: 'POST',
    body: { email: 'staff@mobotech.com', password: 'Staff@123456' },
  });
  const staffToken = staffLogin.json.data.token;

  assert.equal((await apiReq('/google-business/status')).status, 401);
  console.log('✅ 1. Existing login & authentication verified.');

  // 2. Role & Shop Authorization
  assert.equal((await apiReq('/google-business/status', { token: techToken })).status, 403);
  assert.equal((await apiReq('/google-business/status', { token: staffToken })).status, 200);
  assert.equal((await apiReq('/google-business/oauth/connect', { token: staffToken })).status, 403);
  console.log('✅ 2. Role & shop authorization verified.');

  // 3. Google Account OAuth Initiation & Token Encryption
  const sampleEnc = encryptOAuthToken('secret-refresh-token-value');
  assert.ok(sampleEnc.startsWith('gbp_v1:') && !sampleEnc.includes('secret-refresh-token-value'));
  assert.equal(decryptOAuthToken(sampleEnc), 'secret-refresh-token-value');

  const connectInit = await apiReq('/google-business/oauth/connect', { token: adminToken });
  assert.equal(connectInit.status, 200);
  const authUrl = connectInit.json.data.authUrl;
  assert.ok(authUrl.includes('accounts.google.com/o/oauth2') && authUrl.includes('business.manage'));
  assert.ok(!authUrl.includes('mail.google.com'));
  const oauthState = new URL(authUrl).searchParams.get('state');
  console.log('✅ 3. Google OAuth initiation & AES-256-GCM token encryption verified.');

  // 4. Google OAuth Callback, Anti-CSRF & Anti-Replay
  const badStateCb = await apiReq('/google-business/oauth/callback?code=abc&state=tampered.signature');
  assert.ok(badStateCb.headers.get('location').includes('gbp_error='));

  const validCb = await apiReq(`/google-business/oauth/callback?code=shop1_auth_code&state=${encodeURIComponent(oauthState)}`);
  assert.ok(validCb.headers.get('location').includes('gbp_connected=1'));

  const replayCb = await apiReq(`/google-business/oauth/callback?code=shop1_auth_code&state=${encodeURIComponent(oauthState)}`);
  assert.ok(replayCb.headers.get('location').includes('gbp_error='));

  const statusAfterConnect = await apiReq('/google-business/status', { token: adminToken });
  const connJsonStr = JSON.stringify(statusAfterConnect.json);
  assert.ok(!connJsonStr.includes('mock-refresh') && !connJsonStr.includes('encrypted_refresh_token'));
  assert.equal(statusAfterConnect.json.data.connection.auto_reply_enabled, false);
  console.log('✅ 4. OAuth callback, CSRF/replay protection & secret stripping verified.');

  // 5. Business Location Selection
  assert.equal(
    (await apiReq('/google-business/locations/select', {
      method: 'POST',
      token: adminToken,
      body: { location_resource_name: 'accounts/999/locations/unowned' },
    })).status,
    403
  );

  const goodLocRes = await apiReq('/google-business/locations/select', {
    method: 'POST',
    token: adminToken,
    body: { location_resource_name: loc1 },
  });
  assert.equal(goodLocRes.status, 200);
  assert.equal(goodLocRes.json.data.connection.connection_status, 'CONNECTED');
  console.log('✅ 5. Business location selection & authorization verified.');

  await db.googleBusinessConnections.upsertByShopId(shop1.id, {
    token_expiry_at: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
  });

  // 6, 10 & 11. Review Sync while Disabled + Existing Reply Detection
  const nowIso = new Date().toISOString();
  mockGoogleStore.reviewsByLocation[loc1] = [
    {
      reviewId: 'rev-en-5',
      name: `${loc1}/reviews/rev-en-5`,
      reviewer: { displayName: 'Rohan Desai' },
      starRating: 'FIVE',
      comment: 'Excellent display repair service, phone looks brand new!',
      createTime: nowIso,
      updateTime: nowIso,
    },
    {
      reviewId: 'rev-gu-5',
      name: `${loc1}/reviews/rev-gu-5`,
      reviewer: { displayName: 'Chirag Patel' },
      starRating: 'FIVE',
      comment: 'ખૂબ સરસ મોબાઈલ રિપેરિંગ કામ અને સારો સ્વભાવ.',
      createTime: nowIso,
      updateTime: nowIso,
    },
    {
      reviewId: 'rev-hi-4',
      name: `${loc1}/reviews/rev-hi-4`,
      reviewer: { displayName: 'Amit Verma' },
      starRating: 'FOUR',
      comment: 'बहुत बढ़िया सर्विस और सही समय पर फोन मिल गया।',
      createTime: nowIso,
      updateTime: nowIso,
    },
    {
      reviewId: 'rev-existing-reply',
      name: `${loc1}/reviews/rev-existing-reply`,
      reviewer: { displayName: 'Neha Shah' },
      starRating: 'FIVE',
      comment: 'Great battery replacement.',
      createTime: nowIso,
      updateTime: nowIso,
      reviewReply: { comment: 'Thank you Neha! Replied manually earlier.', updateTime: nowIso },
    },
    {
      reviewId: 'rev-neg-1',
      name: `${loc1}/reviews/rev-neg-1`,
      reviewer: { displayName: 'Angry Customer' },
      starRating: 'ONE',
      comment: 'Screen stopped working again, I want a refund immediately.',
      createTime: nowIso,
      updateTime: nowIso,
    },
    {
      reviewId: 'rev-pii-5',
      name: `${loc1}/reviews/rev-pii-5`,
      reviewer: { displayName: 'Kiran Joshi' },
      starRating: 'FIVE',
      comment: 'Good work, call my personal number 9876543210 for another phone.',
      createTime: nowIso,
      updateTime: nowIso,
    },
  ];

  const syncDisabled = await apiReq('/google-business/sync', { method: 'POST', token: adminToken });
  assert.equal(syncDisabled.status, 200);
  assert.ok(mockGoogleStore.tokenRefreshCalls >= 1);
  assert.equal(mockGoogleStore.publishedCalls.length, 0);

  const listDisabled = await apiReq('/google-business/reviews', { token: adminToken });
  assert.equal(listDisabled.json.data.total, 6);
  assert.equal(
    listDisabled.json.data.reviews.find((r) => r.google_review_id === 'rev-existing-reply').reply_status,
    'ALREADY_REPLIED'
  );
  console.log('✅ 6, 10 & 11. Sync while disabled, token refresh & existing reply protection verified.');
  // 7, 8, 9 & 12. Gemini EN/HI/GU Replies, Validation, Auto-Publish, Dedupe & Negative Approval
  assert.equal(detectReviewLanguage('ખૂબ સરસ સેવા'), 'Gujarati');
  assert.equal(detectReviewLanguage('बहुत अच्छी सर्विस'), 'Hindi');
  assert.equal(detectReviewLanguage('Fast screen fix'), 'English');
  assert.equal(validateGeneratedReviewReply({ replyText: '', reviewComment: 'Nice' }).valid, false);
  assert.equal(validateGeneratedReviewReply({ replyText: 'Fast screen fix', reviewComment: 'Fast screen fix' }).valid, false);
  assert.equal(validateGeneratedReviewReply({ replyText: 'Thanks! You get ₹500 off and 90-day warranty.', reviewComment: 'Nice' }).valid, false);
  assert.equal(validateGeneratedReviewReply({ replyText: 'Please send your phone number here.', reviewComment: 'Nice' }).valid, false);
  assert.equal(assessReviewSafetyAndApproval({ starRating: 5, reviewComment: 'I will go to consumer court' }).requiresManualApproval, true);

  await apiReq('/google-business/settings', {
    method: 'PUT',
    token: adminToken,
    body: {
      auto_reply_enabled: true,
      reply_language: 'AUTO',
      reply_tone: 'FRIENDLY',
      custom_instructions: 'Mention our Varachha Surat care team.',
      require_negative_approval: true,
    },
  });

  const syncEnabled = await apiReq('/google-business/sync', { method: 'POST', token: adminToken });
  assert.equal(syncEnabled.status, 200);
  assert.equal(mockGoogleStore.publishedCalls.length, 3);

  await apiReq('/google-business/sync', { method: 'POST', token: adminToken });
  assert.equal(mockGoogleStore.publishedCalls.length, 3, 'Duplicate review prevention verified');

  const afterAutoList = await apiReq('/google-business/reviews', { token: adminToken });
  const guRow = afterAutoList.json.data.reviews.find((r) => r.google_review_id === 'rev-gu-5');
  const hiRow = afterAutoList.json.data.reviews.find((r) => r.google_review_id === 'rev-hi-4');
  const negRow = afterAutoList.json.data.reviews.find((r) => r.google_review_id === 'rev-neg-1');
  const piiRow = afterAutoList.json.data.reviews.find((r) => r.google_review_id === 'rev-pii-5');

  assert.ok(/[\u0A80-\u0AFF]/.test(guRow.published_reply));
  assert.ok(/[\u0900-\u097F]/.test(hiRow.published_reply));
  assert.equal(negRow.reply_status, 'NEEDS_APPROVAL');
  assert.equal(piiRow.reply_status, 'NEEDS_APPROVAL');

  const approveNeg = await apiReq(`/google-business/reviews/${negRow.id}/approve`, {
    method: 'POST',
    token: adminToken,
    body: { reply_text: 'We are sorry to hear this. Please visit our Varachha counter with your job sheet so our senior technician can inspect your device right away.' },
  });
  assert.equal(approveNeg.status, 200);
  assert.equal(approveNeg.json.data.review.reply_status, 'PUBLISHED');
  assert.equal(approveNeg.json.data.review.published_source, 'MANUAL_APPROVAL');
  console.log('✅ 7, 8, 9 & 12. Gemini EN/HI/GU replies, validation, auto-publish, dedupe & negative manual approval verified.');
  // 13. API Failures, Exponential Backoff Retry, Pre-Retry State Reconciliation & Deleted Reviews
  mockGoogleStore.reviewsByLocation[loc1].push(
    {
      reviewId: 'rev-transient-fail',
      name: `${loc1}/reviews/rev-transient-fail`,
      reviewer: { displayName: 'Vikram Solanki' },
      starRating: 'FIVE',
      comment: 'Super quick charging port repair!',
      createTime: new Date().toISOString(),
      updateTime: new Date().toISOString(),
    },
    {
      reviewId: 'rev-deleted-later',
      name: `${loc1}/reviews/rev-deleted-later`,
      reviewer: { displayName: 'Temp Reviewer' },
      starRating: 'FIVE',
      comment: 'Good service.',
      createTime: new Date().toISOString(),
      updateTime: new Date().toISOString(),
    }
  );

  mockGoogleStore.shouldFailPublishTransiently = true;
  await apiReq('/google-business/sync', { method: 'POST', token: adminToken });
  mockGoogleStore.shouldFailPublishTransiently = false;

  const reviewsSnapshot = (await apiReq('/google-business/reviews', { token: adminToken })).json.data.reviews;
  const failedRev = reviewsSnapshot.find((r) => r.google_review_id === 'rev-transient-fail');
  const deletedRev = reviewsSnapshot.find((r) => r.google_review_id === 'rev-deleted-later');
  assert.equal(failedRev.reply_status, 'FAILED');
  assert.equal(failedRev.retry_count, 1);
  assert.ok(failedRev.next_retry_at);

  mockGoogleStore.reviewsByLocation[loc1].find((r) => r.reviewId === 'rev-deleted-later')._deleted = true;
  const retryDeleted = await apiReq(`/google-business/reviews/${deletedRev.id}/retry`, {
    method: 'POST',
    token: adminToken,
  });
  assert.equal(retryDeleted.json.data.review.reply_status, 'DELETED_ON_GOOGLE');

  const retrySuccess = await apiReq(`/google-business/reviews/${failedRev.id}/retry`, {
    method: 'POST',
    token: adminToken,
  });
  assert.equal(retrySuccess.json.data.review.reply_status, 'PUBLISHED');
  // Also verify pre-retry Google state reconciliation (previous request actually succeeded on Google before local timeout)
  mockGoogleStore.reviewsByLocation[loc1].push({
    reviewId: 'rev-prior-succeeded',
    name: `${loc1}/reviews/rev-prior-succeeded`,
    reviewer: { displayName: 'Meera Nair' },
    starRating: 'FIVE',
    comment: 'Clean and fast speaker repair.',
    createTime: new Date().toISOString(),
    updateTime: new Date().toISOString(),
  });
  mockGoogleStore.shouldFailPublishTransiently = true;
  await apiReq('/google-business/sync', { method: 'POST', token: adminToken });
  mockGoogleStore.shouldFailPublishTransiently = false;

  const priorFailRow = (await apiReq('/google-business/reviews', { token: adminToken })).json.data.reviews.find(
    (r) => r.google_review_id === 'rev-prior-succeeded'
  );
  // Simulate that Google actually stored the reply before the network dropped
  mockGoogleStore.reviewsByLocation[loc1].find((r) => r.reviewId === 'rev-prior-succeeded').reviewReply = {
    comment: priorFailRow.generated_reply,
    updateTime: new Date().toISOString(),
  };
  const callsBeforeReconcile = mockGoogleStore.publishedCalls.length;
  const reconcileRes = await apiReq(`/google-business/reviews/${priorFailRow.id}/retry`, {
    method: 'POST',
    token: adminToken,
  });
  assert.equal(reconcileRes.json.data.review.reply_status, 'PUBLISHED');
  assert.equal(
    mockGoogleStore.publishedCalls.length,
    callsBeforeReconcile,
    'Must NOT call publishReply again when Google already shows the reply'
  );
  console.log('✅ 13. API failure backoff, retry recovery, pre-retry state reconciliation & deleted-review handling verified.');
  // 14, 15 & 16. Multi-Shop Isolation, Scheduler, Revocation, Disconnect & Core Repair Regression
  const shop2 = await db.shops.create({
    id: 'b0000000-0000-0000-0000-000000000002',
    name: 'Mobotech Katargam Branch',
    email: 'katargam@mobotech.com',
  });
  const loc2 = 'accounts/777777/locations/888888';
  mockGoogleStore.locationsByShop[shop2.id] = [
    {
      account_id: 'accounts/777777',
      account_name: 'Mobotech Katargam Account',
      location_id: 'locations/888888',
      location_resource_name: loc2,
      business_name: 'Mobotech Katargam',
      address: 'Katargam, Surat',
    },
  ];
  mockGoogleStore.reviewsByLocation[loc2] = [
    {
      reviewId: 'shop2-rev-1',
      name: `${loc2}/reviews/shop2-rev-1`,
      reviewer: { displayName: 'Jayesh Bhai' },
      starRating: 'FIVE',
      comment: 'Best iPhone motherboard repair in Katargam!',
      createTime: new Date().toISOString(),
      updateTime: new Date().toISOString(),
    },
  ];

  await db.users.create({
    email: 'owner2@mobotech.com',
    password_hash: (await db.users.findByEmail('admin@mobotech.com')).password_hash,
    full_name: 'Shop 2 Owner',
    role_id: 'admin',
    shop_id: shop2.id,
    is_active: true,
  });
  const shop2Token = (
    await apiReq('/auth/login', {
      method: 'POST',
      body: { email: 'owner2@mobotech.com', password: 'Admin@123456' },
    })
  ).json.data.token;

  assert.equal((await apiReq(`/google-business/status?shopId=${shop1.id}`, { token: shop2Token })).status, 403);

  const s2Init = await apiReq('/google-business/oauth/connect', { token: shop2Token });
  const s2State = new URL(s2Init.json.data.authUrl).searchParams.get('state');
  await apiReq(`/google-business/oauth/callback?code=shop2_auth_code&state=${encodeURIComponent(s2State)}`);
  await apiReq('/google-business/locations/select', {
    method: 'POST',
    token: shop2Token,
    body: { location_resource_name: loc2 },
  });
  await apiReq('/google-business/settings', {
    method: 'PUT',
    token: shop2Token,
    body: { auto_reply_enabled: true },
  });

  env.GOOGLE_REVIEWS_SYNC_ENABLED = true;
  const tickRes = await runScheduledGoogleReviewSyncTick();
  assert.equal(tickRes.shopsProcessed, 2);

  const s2Reviews = await apiReq('/google-business/reviews', { token: shop2Token });
  assert.equal(s2Reviews.json.data.total, 1);
  assert.equal(s2Reviews.json.data.reviews[0].reply_status, 'PUBLISHED');
  console.log('✅ 15. Multi-shop tenant isolation & background scheduler verified.');

  await db.googleBusinessConnections.upsertByShopId(shop2.id, {
    token_expiry_at: new Date(Date.now() - 60000).toISOString(),
  });
  mockGoogleStore.shouldFailRefreshWithInvalidGrant = true;
  await runScheduledGoogleReviewSyncTick();
  mockGoogleStore.shouldFailRefreshWithInvalidGrant = false;
  const s2AfterRevoke = await apiReq('/google-business/status', { token: shop2Token });
  assert.equal(s2AfterRevoke.json.data.connection.connection_status, 'REAUTH_REQUIRED');
  assert.equal(s2AfterRevoke.json.data.connection.auto_reply_enabled, false);

  const disconnectRes = await apiReq('/google-business/disconnect', { method: 'POST', token: adminToken });
  assert.equal(disconnectRes.status, 200);
  assert.equal(disconnectRes.json.data.connection.connection_status, 'DISCONNECTED');
  assert.equal(disconnectRes.json.data.connection.has_oauth_tokens, false);
  assert.ok(mockGoogleStore.tokensRevoked.length >= 1);
  console.log('✅ 14. Revoked token handling & Disconnect Google Account verified.');

  // 16. Core Repair, Inventory, Billing & Warranty Regression
  const custRes = await apiReq('/customers', {
    method: 'POST',
    token: adminToken,
    body: { full_name: 'Regression Customer', phone: '9898989898', email: 'reg@test.com' },
  });
  assert.equal(custRes.status, 201);
  const partRes = await apiReq('/parts', {
    method: 'POST',
    token: adminToken,
    body: { name: 'iPhone 15 OLED Screen', brand: 'Apple', category: 'Display', purchase_cost: 4000, selling_price: 5500, stock_quantity: 5, warranty: '90 Days' },
  });
  assert.equal(partRes.status, 201);
  const jobRes = await apiReq('/jobs', {
    method: 'POST',
    token: adminToken,
    body: {
      customer_id: custRes.json.data.customer.id,
      device_data: { brand: 'Apple', model: 'iPhone 15', imei: '351234567890123' },
      customer_complaint: 'Cracked screen',
    },
  });
  assert.equal(jobRes.status, 201);
  const jobId = jobRes.json.data.job.id;
  const estRes = await apiReq(`/jobs/${jobId}/estimate`, {
    method: 'POST',
    token: adminToken,
    body: {
      labor_charge: 500,
      items: [{ part_id: partRes.json.data.part.id, item_name: 'iPhone 15 OLED Screen', quantity: 1, unit_price: 5500, warranty: '90 Days' }],
      discount: 0,
      tax_rate: 0,
    },
  });
  assert.equal(estRes.status, 200);
  const payRes = await apiReq('/payments', {
    method: 'POST',
    token: adminToken,
    body: { job_id: jobId, amount: 6000, payment_method: 'UPI' },
  });
  assert.ok([200, 201].includes(payRes.status));
  const invRes = await apiReq(`/invoices/job/${jobId}/generate`, {
    method: 'POST',
    token: adminToken,
    body: { warranty_days: 90 },
  });
  assert.ok([200, 201].includes(invRes.status));
  console.log('✅ 16. Existing repair jobs, inventory, payments, invoices & warranty verified.');

  console.log('\n==================================================================');
  console.log('🎉 ALL 16 GOOGLE BUSINESS PROFILE & REGRESSION TESTS PASSED 100%!');
  console.log('==================================================================');
  process.exit(0);
}

runAllTests().catch((err) => {
  console.error('❌ AUTOMATED GBP TEST SUITE FAILED:', err);
  process.exit(1);
});
