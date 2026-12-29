import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

let reviewUrl;
let updates;
const shop = { name: 'Current Workshop', phone: '1234567890', logo_url_dark: '/dark.png', instagram_url: '@current_shop' };
const request = { id: 'review-1', review_page_opened_at: '2026-01-01', shop: { name: 'Old Shop' }, customer: { full_name: 'Customer' }, job: {} };
mock.module('../src/config/env.js', { namedExports: { env: {} } });
mock.module('../src/db/db.js', { namedExports: { db: {
  shops: { getProfile: async () => shop },
  reviewSettings: { get: async () => ({ google_review_url: reviewUrl }) },
  reviewRequests: { findByToken: async () => request, update: async (_id, value) => { updates.push(value); return value; } },
} } });
mock.module('../src/services/reviewInvitationService.js', { namedExports: { retryReviewInvitation: async () => {} } });
mock.module('../src/services/aiReview.service.js', { namedExports: { generateReviewText: async () => ({ success: true }) } });
const { getPublicReviewPage, continuePublicGoogleReview } = await import('../src/controllers/reviewController.js');
beforeEach(() => { reviewUrl = ''; updates = []; });
async function invoke(controller) {
  let response;
  let error;
  await controller({ params: { token: 'valid-token-123456' }, body: {} }, { json: value => { response = value; } }, value => { error = value; });
  return { response, error };
}

test('review pages use the current shop logos and social details without a business-specific URL fallback', async () => {
  const { response, error } = await invoke(getPublicReviewPage);
  assert.equal(error, undefined);
  assert.equal(response.data.shop.name, shop.name);
  assert.equal(response.data.shop.logo_url_dark, shop.logo_url_dark);
  assert.equal(response.data.shop.instagram_url, shop.instagram_url);
  assert.equal(response.data.shop.google_review_url, '');
});

test('an unconfigured review link cannot redirect customers to a different business', async () => {
  const { response, error } = await invoke(continuePublicGoogleReview);
  assert.equal(response, undefined);
  assert.equal(error.code, 'REVIEW_URL_NOT_CONFIGURED');
  assert.equal(updates.length, 0);
});

test('configured Google review links remain usable and record the redirect', async () => {
  reviewUrl = 'https://g.page/r/my-workshop/review';
  const { response, error } = await invoke(continuePublicGoogleReview);
  assert.equal(error, undefined);
  assert.equal(response.data.google_review_url, reviewUrl);
  assert.ok(updates[0].google_redirected_at);
});
