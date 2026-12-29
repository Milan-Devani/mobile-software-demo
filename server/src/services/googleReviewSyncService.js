import { db } from '../db/db.js';
import { getShopDetails } from '../utils/shopProfile.js';
import {
  listLocationReviewsFromGoogle,
  getSingleReviewFromGoogle,
  publishReviewReplyToGoogle,
  logGbpEvent,
} from './googleBusinessApiService.js';
import {
  generateBusinessReviewReply,
  validateGeneratedReviewReply,
  assessReviewSafetyAndApproval,
  extractOriginalReviewComment,
  detectReviewLanguage,
} from './aiReview.service.js';

export const MAX_AUTO_REPLY_RETRIES = 5;
const BACKOFF_MINUTES = [5, 15, 60, 180, 720]; // Exponential-style schedule up to 12h
const AUTO_REPLY_MAX_REVIEW_AGE_DAYS = 30;

// Process-local active sync set (paired with DB sync_lock_until for cross-instance safety)
const activeShopSyncs = new Set();

export const computeNextRetryIso = (retryCount) => {
  const idx = Math.min(BACKOFF_MINUTES.length - 1, Math.max(0, Number(retryCount || 1) - 1));
  return new Date(Date.now() + BACKOFF_MINUTES[idx] * 60 * 1000).toISOString();
};

const isPermanentPublishError = (err) => {
  if (!err) return false;
  if (err.isPermanentAuthError || err.code === 'TOKEN_REVOKED_OR_EXPIRED') return true;
  const status = err.response?.status || err.statusCode || err.status;
  return status === 400 || status === 401 || status === 403 || status === 404;
};

const extractSafeErrorMessage = (err) => {
  const apiMsg =
    err?.response?.data?.error?.message ||
    err?.response?.data?.error_description ||
    err?.message ||
    'Unexpected Google Business Profile API error';
  return String(apiMsg).slice(0, 300);
};

/**
 * Safely generates, validates, verifies Google's live state, and publishes an owner reply
 * for a single review record. Guarantees no duplicate or cross-location replies.
 */
export async function attemptAutoPublishReview({ shop, connection, review }) {
  const shopId = shop.id;

  // 1. Strict location ownership check
  if (
    !connection?.location_resource_name ||
    review.location_resource_name !== connection.location_resource_name
  ) {
    return await db.googleBusinessReviews.update(review.id, shopId, {
      reply_status: 'SKIPPED_DISABLED',
      last_error: 'Review location does not match currently selected Business Profile location.',
      last_error_code: 'LOCATION_MISMATCH',
    });
  }

  // 2. Check Google's current live state BEFORE generating/publishing (idempotency & deletion safety)
  const liveState = await getSingleReviewFromGoogle(
    shopId,
    connection.location_resource_name,
    review.google_review_id
  );

  if (liveState.deleted || !liveState.review) {
    return await db.googleBusinessReviews.update(review.id, shopId, {
      reply_status: 'DELETED_ON_GOOGLE',
      next_retry_at: null,
      last_error: 'Review was deleted or is no longer accessible on Google.',
      last_error_code: 'REVIEW_DELETED',
    });
  }

  if (liveState.review.existingReply) {
    // If a prior request succeeded on Google before timing out locally, reconcile cleanly!
    const matchesOurs =
      review.generated_reply &&
      liveState.review.existingReply.trim() === review.generated_reply.trim();

    return await db.googleBusinessReviews.update(review.id, shopId, {
      existing_google_reply: liveState.review.existingReply,
      existing_google_reply_time: liveState.review.existingReplyTime || new Date().toISOString(),
      published_reply: matchesOurs ? liveState.review.existingReply : review.published_reply,
      reply_status: matchesOurs ? 'PUBLISHED' : 'ALREADY_REPLIED',
      published_source: matchesOurs ? 'AUTO' : 'EXISTING_ON_GOOGLE',
      published_at: matchesOurs
        ? (liveState.review.existingReplyTime || new Date().toISOString())
        : review.published_at,
      next_retry_at: null,
      last_error: null,
      last_error_code: null,
    });
  }

  // 3. Safety & Negative Review Gate
  const safety = assessReviewSafetyAndApproval({
    starRating: liveState.review.starRating,
    reviewComment: liveState.review.comment,
    requireNegativeApproval: connection.require_negative_approval !== false,
    negativeRatingThreshold: connection.negative_rating_threshold || 3,
  });

  if (safety.requiresManualApproval) {
    // Best-effort draft generation so the shop owner has a suggested reply ready to review/edit
    let draftText = review.generated_reply || null;
    let draftProvider = review.ai_provider || null;
    let draftModel = review.ai_model || null;
    if (!draftText) {
      const draftRes = await generateBusinessReviewReply({
        shopName: getShopDetails(shop).name,
        businessLocation: shop.address || shop.city || connection.location_address || '',
        starRating: liveState.review.starRating,
        reviewerName: liveState.review.reviewerDisplayName,
        reviewComment: liveState.review.comment,
        replyTone: connection.reply_tone || 'PROFESSIONAL',
        replyLanguage: connection.reply_language || 'AUTO',
        customInstructions: connection.custom_instructions || '',
      });
      if (draftRes.success) {
        draftText = draftRes.replyText;
        draftProvider = draftRes.provider;
        draftModel = draftRes.model;
      }
    }

    return await db.googleBusinessReviews.update(review.id, shopId, {
      reply_status: 'NEEDS_APPROVAL',
      requires_manual_approval: true,
      approval_reason: safety.reasonSummary,
      generated_reply: draftText,
      ai_provider: draftProvider,
      ai_model: draftModel,
      next_retry_at: null,
    });
  }

  // 4. Mark PUBLISHING in-flight
  await db.googleBusinessReviews.update(review.id, shopId, {
    reply_status: 'PUBLISHING',
  });

  // 5. Generate AI reply (or reuse already-validated draft if retrying publish)
  let replyToPublish = review.generated_reply || null;
  let aiProvider = review.ai_provider || null;
  let aiModel = review.ai_model || null;

  if (replyToPublish) {
    const existingValidation = validateGeneratedReviewReply({
      replyText: replyToPublish,
      reviewComment: liveState.review.comment,
    });
    if (!existingValidation.valid) {
      replyToPublish = null;
    }
  }

  if (!replyToPublish) {
    const aiRes = await generateBusinessReviewReply({
      shopName: getShopDetails(shop).name,
      businessLocation: shop.address || shop.city || connection.location_address || '',
      starRating: liveState.review.starRating,
      reviewerName: liveState.review.reviewerDisplayName,
      reviewComment: liveState.review.comment,
      replyTone: connection.reply_tone || 'PROFESSIONAL',
      replyLanguage: connection.reply_language || 'AUTO',
      customInstructions: connection.custom_instructions || '',
    });

    if (!aiRes.success || !aiRes.replyText) {
      const nextCount = Number(review.retry_count || 0) + 1;
      const exhausted = nextCount >= MAX_AUTO_REPLY_RETRIES;
      return await db.googleBusinessReviews.update(review.id, shopId, {
        reply_status: exhausted ? 'FAILED_PERMANENT' : 'FAILED',
        retry_count: nextCount,
        next_retry_at: exhausted ? null : computeNextRetryIso(nextCount),
        last_error: aiRes.error || 'Gemini AI reply generation failed validation.',
        last_error_code: 'AI_GENERATION_FAILED',
      });
    }

    replyToPublish = aiRes.replyText;
    aiProvider = aiRes.provider;
    aiModel = aiRes.model;

    await db.googleBusinessReviews.update(review.id, shopId, {
      generated_reply: replyToPublish,
      ai_provider: aiProvider,
      ai_model: aiModel,
      detected_language: aiRes.detectedLanguage,
    });
  }

  // 6. Final validation gate right before Google publish
  const finalCheck = validateGeneratedReviewReply({
    replyText: replyToPublish,
    reviewComment: liveState.review.comment,
  });
  if (!finalCheck.valid) {
    return await db.googleBusinessReviews.update(review.id, shopId, {
      reply_status: 'FAILED_PERMANENT',
      next_retry_at: null,
      last_error: `Reply blocked by safety validator: ${finalCheck.reason}`,
      last_error_code: 'REPLY_VALIDATION_BLOCKED',
    });
  }

  // 7. Publish reply to official Google Business Profile API
  try {
    const publishRes = await publishReviewReplyToGoogle(
      shopId,
      connection.location_resource_name,
      review.google_review_id,
      finalCheck.cleanedReply
    );

    const publishedAt = publishRes?.updateTime || new Date().toISOString();
    const updatedReview = await db.googleBusinessReviews.update(review.id, shopId, {
      generated_reply: finalCheck.cleanedReply,
      published_reply: finalCheck.cleanedReply,
      ai_provider: aiProvider,
      ai_model: aiModel,
      reply_status: 'PUBLISHED',
      published_source: 'AUTO',
      published_at: publishedAt,
      next_retry_at: null,
      last_error: null,
      last_error_code: null,
    });

    await db.googleBusinessConnections.upsertByShopId(shopId, {
      last_successful_reply_at: publishedAt,
    });

    logGbpEvent('info', 'auto_reply_published', {
      shopId,
      googleReviewId: review.google_review_id,
      provider: aiProvider,
    });

    return updatedReview;
  } catch (pubErr) {
    const permanent = isPermanentPublishError(pubErr);
    const nextCount = Number(review.retry_count || 0) + 1;
    const exhausted = permanent || nextCount >= MAX_AUTO_REPLY_RETRIES;
    const errMsg = extractSafeErrorMessage(pubErr);

    logGbpEvent('warn', 'auto_reply_publish_failed', {
      shopId,
      googleReviewId: review.google_review_id,
      retryCount: nextCount,
      permanent,
      error: errMsg,
    });

    return await db.googleBusinessReviews.update(review.id, shopId, {
      reply_status: exhausted ? 'FAILED_PERMANENT' : 'FAILED',
      retry_count: nextCount,
      next_retry_at: exhausted ? null : computeNextRetryIso(nextCount),
      last_error: errMsg,
      last_error_code: pubErr.code || 'GOOGLE_PUBLISH_FAILED',
    });
  }
}

export async function syncShopGoogleReviews(shopId, { trigger = 'SCHEDULED' } = {}) {
  if (!shopId) throw new Error('shopId is required.');
  if (activeShopSyncs.has(shopId)) {
    return { skipped: true, reason: 'Synchronization already in progress for this shop.' };
  }

  const shop = await db.shops.findById(shopId);
  if (!shop) return { skipped: true, reason: 'Shop not found.' };

  const connection = await db.googleBusinessConnections.getByShopId(shopId);
  if (!connection || connection.connection_status !== 'CONNECTED' || !connection.location_resource_name) {
    return { skipped: true, reason: 'Google Business Profile is not connected or no location is selected.' };
  }

  const lockAcquired = await db.googleBusinessConnections.acquireSyncLock(shopId);
  if (!lockAcquired) {
    return { skipped: true, reason: 'Another sync worker is active for this shop.' };
  }

  activeShopSyncs.add(shopId);
  const summary = {
    skipped: false,
    trigger,
    shopId,
    fetched: 0,
    created: 0,
    published: 0,
    needsApproval: 0,
    alreadyReplied: 0,
    failed: 0,
    retried: 0,
  };

  try {
    const remoteReviews = await listLocationReviewsFromGoogle(shopId, connection.location_resource_name);
    summary.fetched = remoteReviews.length;
    const maxAgeMs = AUTO_REPLY_MAX_REVIEW_AGE_DAYS * 24 * 60 * 60 * 1000;

    for (const remote of remoteReviews) {
      const detectedLang = detectReviewLanguage(extractOriginalReviewComment(remote.comment));
      let local = await db.googleBusinessReviews.findByShopAndGoogleReviewId(shopId, remote.googleReviewId);

      if (!local) {
        local = await db.googleBusinessReviews.create({
          shop_id: shopId,
          connection_id: connection.id,
          location_resource_name: connection.location_resource_name,
          google_review_id: remote.googleReviewId,
          google_review_name: remote.googleReviewName,
          reviewer_display_name: remote.reviewerDisplayName,
          star_rating: remote.starRating,
          comment: remote.comment,
          detected_language: detectedLang,
          review_create_time: remote.createTime,
          review_update_time: remote.updateTime,
          existing_google_reply: remote.existingReply,
          existing_google_reply_time: remote.existingReplyTime,
          reply_status: remote.existingReply ? 'ALREADY_REPLIED' : connection.auto_reply_enabled ? 'NEW' : 'SKIPPED_DISABLED',
          published_source: remote.existingReply ? 'EXISTING_ON_GOOGLE' : null,
        });
        summary.created += 1;
        if (remote.existingReply) {
          summary.alreadyReplied += 1;
          continue;
        }
      } else {
        const sameTimestamp = (a, b) => {
          if (!a && !b) return true;
          if (!a || !b) return false;
          const ta = new Date(a).getTime();
          const tb = new Date(b).getTime();
          return !Number.isNaN(ta) && !Number.isNaN(tb) ? ta === tb : String(a) === String(b);
        };

        const metaUpdates = {
          star_rating: remote.starRating,
          comment: remote.comment,
          detected_language: detectedLang,
          review_update_time: remote.updateTime,
        };

        const hasExistingReplyChange =
          Boolean(remote.existingReply) &&
          local.reply_status !== 'PUBLISHED' &&
          (local.reply_status !== 'ALREADY_REPLIED' ||
            String(local.existing_google_reply || '') !== String(remote.existingReply) ||
            !sameTimestamp(local.existing_google_reply_time, remote.existingReplyTime));

        const hasMetaChange =
          Number(local.star_rating) !== Number(remote.starRating) ||
          String(local.comment || '') !== String(remote.comment || '') ||
          String(local.detected_language || '') !== String(detectedLang || '') ||
          !sameTimestamp(local.review_update_time, remote.updateTime);

        if (hasExistingReplyChange) {
          metaUpdates.existing_google_reply = remote.existingReply;
          metaUpdates.existing_google_reply_time = remote.existingReplyTime;
          metaUpdates.reply_status = 'ALREADY_REPLIED';
          metaUpdates.published_source = 'EXISTING_ON_GOOGLE';
          metaUpdates.next_retry_at = null;
          await db.googleBusinessReviews.update(local.id, shopId, metaUpdates);
          summary.alreadyReplied += 1;
          continue;
        }

        if (remote.existingReply && local.reply_status !== 'PUBLISHED') {
          summary.alreadyReplied += 1;
          continue;
        }

        if (hasMetaChange) {
          local = await db.googleBusinessReviews.update(local.id, shopId, metaUpdates);
        }
      }

      if (['PUBLISHED', 'ALREADY_REPLIED', 'NEEDS_APPROVAL', 'FAILED_PERMANENT', 'PUBLISHING', 'DELETED_ON_GOOGLE'].includes(local.reply_status)) {
        continue;
      }

      if (!connection.auto_reply_enabled) {
        if (local.reply_status !== 'SKIPPED_DISABLED' && local.reply_status !== 'FAILED') {
          await db.googleBusinessReviews.update(local.id, shopId, { reply_status: 'SKIPPED_DISABLED' });
        }
        continue;
      }

      if (local.reply_status === 'NEW' || local.reply_status === 'SKIPPED_DISABLED') {
        const createdTs = new Date(local.review_create_time || local.created_at).getTime();
        if (!Number.isNaN(createdTs) && Date.now() - createdTs > maxAgeMs) {
          if (local.reply_status === 'NEW') {
            await db.googleBusinessReviews.update(local.id, shopId, {
              reply_status: 'SKIPPED_DISABLED',
              approval_reason: `Older than ${AUTO_REPLY_MAX_REVIEW_AGE_DAYS} days (available for manual reply)`,
            });
          }
          continue;
        }

        const freshConn = await db.googleBusinessConnections.getByShopId(shopId);
        if (freshConn.connection_status !== 'CONNECTED' || !freshConn.auto_reply_enabled) break;

        const out = await attemptAutoPublishReview({ shop, connection: freshConn, review: local });
        if (out?.reply_status === 'PUBLISHED') summary.published += 1;
        else if (out?.reply_status === 'NEEDS_APPROVAL') summary.needsApproval += 1;
        else if (out?.reply_status === 'ALREADY_REPLIED') summary.alreadyReplied += 1;
        else if (out?.reply_status === 'FAILED' || out?.reply_status === 'FAILED_PERMANENT') summary.failed += 1;
      }
    }

    const refreshedConn = await db.googleBusinessConnections.getByShopId(shopId);
    if (refreshedConn.connection_status === 'CONNECTED' && refreshedConn.auto_reply_enabled) {
      const dueRetries = await db.googleBusinessReviews.listEligibleForRetry(shopId, MAX_AUTO_REPLY_RETRIES);
      for (const failedReview of dueRetries) {
        summary.retried += 1;
        const retryOutcome = await attemptAutoPublishReview({
          shop,
          connection: refreshedConn,
          review: failedReview,
        });
        if (retryOutcome?.reply_status === 'PUBLISHED') summary.published += 1;
        else if (retryOutcome?.reply_status === 'FAILED' || retryOutcome?.reply_status === 'FAILED_PERMANENT') {
          summary.failed += 1;
        }
      }
    }

    const postConn = await db.googleBusinessConnections.getByShopId(shopId);
    await db.googleBusinessConnections.releaseSyncLock(shopId, {
      sync_status: summary.failed > 0 ? 'PARTIAL_ERROR' : 'SUCCESS',
      last_synced_at: new Date().toISOString(),
      ...(postConn.connection_status === 'CONNECTED'
        ? {
            last_error: summary.failed > 0 ? `${summary.failed} review reply(s) encountered errors.` : null,
            last_error_code: summary.failed > 0 ? 'REPLY_PARTIAL_ERROR' : null,
          }
        : {}),
    });

    return summary;
  } catch (err) {
    const errMsg = extractSafeErrorMessage(err);
    const currentConn = await db.googleBusinessConnections.getByShopId(shopId);
    await db.googleBusinessConnections.releaseSyncLock(shopId, {
      sync_status: 'ERROR',
      last_error: errMsg,
      last_error_code: err.code || 'SYNC_FAILED',
      last_error_at: new Date().toISOString(),
      connection_status: err.isPermanentAuthError ? 'REAUTH_REQUIRED' : currentConn.connection_status,
    });
    logGbpEvent('error', 'shop_sync_failed', { shopId, error: errMsg, code: err.code });
    throw err;
  } finally {
    activeShopSyncs.delete(shopId);
  }
}

export async function regenerateReviewReplyDraft({ shopId, reviewId }) {
  const shop = await db.shops.findById(shopId);
  if (!shop) throw new Error('Shop not found.');
  const connection = await db.googleBusinessConnections.getByShopId(shopId);
  const review = await db.googleBusinessReviews.findById(reviewId, shopId);
  if (!review) {
    const err = new Error('Review not found for this shop.');
    err.statusCode = 404;
    throw err;
  }

  const aiRes = await generateBusinessReviewReply({
    shopName: getShopDetails(shop).name,
    businessLocation: shop.address || shop.city || connection?.location_address || '',
    starRating: review.star_rating,
    reviewerName: review.reviewer_display_name,
    reviewComment: review.comment,
    replyTone: connection?.reply_tone || 'PROFESSIONAL',
    replyLanguage: connection?.reply_language || 'AUTO',
    customInstructions: connection?.custom_instructions || '',
    previousDraft: review.generated_reply || '',
  });

  if (!aiRes.success || !aiRes.replyText) {
    const err = new Error(aiRes.error || 'Failed to generate AI reply draft.');
    err.statusCode = 503;
    throw err;
  }

  return await db.googleBusinessReviews.update(review.id, shopId, {
    generated_reply: aiRes.replyText,
    ai_provider: aiRes.provider,
    ai_model: aiRes.model,
    detected_language: aiRes.detectedLanguage,
  });
}

export async function retryFailedReviewReply({ shopId, reviewId }) {
  const shop = await db.shops.findById(shopId);
  if (!shop) throw new Error('Shop not found.');
  const connection = await db.googleBusinessConnections.getByShopId(shopId);
  if (!connection || connection.connection_status !== 'CONNECTED' || !connection.location_resource_name) {
    const err = new Error('Google Business Profile must be connected with a selected location before retrying.');
    err.statusCode = 400;
    throw err;
  }

  const review = await db.googleBusinessReviews.findById(reviewId, shopId);
  if (!review) {
    const err = new Error('Review not found for this shop.');
    err.statusCode = 404;
    throw err;
  }

  if (review.reply_status === 'PUBLISHED' || review.reply_status === 'ALREADY_REPLIED') {
    return review;
  }

  const resetReview = await db.googleBusinessReviews.update(review.id, shopId, {
    retry_count: Math.min(Number(review.retry_count || 0), MAX_AUTO_REPLY_RETRIES - 1),
    next_retry_at: null,
  });

  return await attemptAutoPublishReview({ shop, connection, review: resetReview });
}

export async function approveAndPublishReview({ shopId, reviewId, replyText, userId }) {
  const shop = await db.shops.findById(shopId);
  if (!shop) throw new Error('Shop not found.');
  const connection = await db.googleBusinessConnections.getByShopId(shopId);
  if (!connection || connection.connection_status !== 'CONNECTED' || !connection.location_resource_name) {
    const err = new Error('Google Business Profile must be connected with an active location to publish replies.');
    err.statusCode = 400;
    throw err;
  }

  const review = await db.googleBusinessReviews.findById(reviewId, shopId);
  if (!review) {
    const err = new Error('Review not found for this shop.');
    err.statusCode = 404;
    throw err;
  }

  if (review.location_resource_name !== connection.location_resource_name) {
    const err = new Error('Cannot publish reply: review belongs to a different Business Profile location.');
    err.statusCode = 403;
    throw err;
  }

  const candidateReply = String(replyText ?? review.generated_reply ?? '').trim();
  if (!candidateReply || candidateReply.length < 5) {
    const err = new Error('Please provide a valid reply message (at least 5 characters) before publishing.');
    err.statusCode = 400;
    throw err;
  }
  if (candidateReply.length > 3500) {
    const err = new Error('Reply text exceeds Google Business Profile maximum character limit.');
    err.statusCode = 400;
    throw err;
  }

  const liveState = await getSingleReviewFromGoogle(
    shopId,
    connection.location_resource_name,
    review.google_review_id
  );
  if (liveState.deleted || !liveState.review) {
    await db.googleBusinessReviews.update(review.id, shopId, {
      reply_status: 'DELETED_ON_GOOGLE',
      last_error: 'Review was deleted on Google and can no longer be replied to.',
    });
    const err = new Error('This review has been deleted on Google and can no longer receive a reply.');
    err.statusCode = 410;
    throw err;
  }

  if (liveState.review.existingReply) {
    await db.googleBusinessReviews.update(review.id, shopId, {
      existing_google_reply: liveState.review.existingReply,
      existing_google_reply_time: liveState.review.existingReplyTime,
      reply_status: 'ALREADY_REPLIED',
      published_source: 'EXISTING_ON_GOOGLE',
    });
    const err = new Error('This review already has an owner reply on Google. Overwriting was prevented.');
    err.statusCode = 409;
    throw err;
  }

  const publishRes = await publishReviewReplyToGoogle(
    shopId,
    connection.location_resource_name,
    review.google_review_id,
    candidateReply
  );

  const nowIso = publishRes?.updateTime || new Date().toISOString();
  const updated = await db.googleBusinessReviews.update(review.id, shopId, {
    generated_reply: candidateReply,
    published_reply: candidateReply,
    reply_status: 'PUBLISHED',
    published_source: 'MANUAL_APPROVAL',
    approved_by_user_id: userId || null,
    approved_at: nowIso,
    published_at: nowIso,
    next_retry_at: null,
    last_error: null,
    last_error_code: null,
  });

  await db.googleBusinessConnections.upsertByShopId(shopId, { last_successful_reply_at: nowIso });
  logGbpEvent('info', 'manual_approved_reply_published', { shopId, googleReviewId: review.google_review_id });
  return updated;
}
