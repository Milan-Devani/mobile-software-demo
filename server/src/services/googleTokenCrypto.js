import crypto from 'crypto';
import { env } from '../config/env.js';

const TOKEN_CIPHER_ALGO = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const ENVELOPE_PREFIX = 'gbp_v1';
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes

/**
 * Resolves a 32-byte AES-256 key for OAuth token encryption at rest.
 * Priority: GOOGLE_TOKEN_ENCRYPTION_KEY -> BACKUP_ENCRYPTION_KEY -> derived from JWT_SECRET (dev fallback).
 */
export function resolveTokenEncryptionKey() {
  const rawSecret =
    env.GOOGLE_TOKEN_ENCRYPTION_KEY ||
    process.env.GOOGLE_TOKEN_ENCRYPTION_KEY ||
    env.BACKUP_ENCRYPTION_KEY ||
    process.env.BACKUP_ENCRYPTION_KEY ||
    (env.NODE_ENV !== 'production' ? env.JWT_SECRET : '');

  if (!rawSecret || typeof rawSecret !== 'string' || rawSecret.trim().length < 8) {
    throw new Error(
      'GOOGLE_TOKEN_ENCRYPTION_KEY (or BACKUP_ENCRYPTION_KEY) must be configured to encrypt Google OAuth tokens.'
    );
  }

  const clean = rawSecret.trim();
  if (/^[0-9a-fA-F]{64}$/.test(clean)) {
    return Buffer.from(clean, 'hex');
  }

  return crypto.scryptSync(clean, 'mobotech-gbp-oauth-token-v1-salt', 32);
}

/**
 * Encrypts a plaintext OAuth token using authenticated AES-256-GCM.
 * Output format: gbp_v1:<iv_base64url>:<tag_base64url>:<ciphertext_base64url>
 */
export function encryptOAuthToken(plaintext) {
  if (plaintext === null || plaintext === undefined || plaintext === '') {
    return null;
  }
  const key = resolveTokenEncryptionKey();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(TOKEN_CIPHER_ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    ENVELOPE_PREFIX,
    iv.toString('base64url'),
    authTag.toString('base64url'),
    encrypted.toString('base64url'),
  ].join(':');
}

/**
 * Decrypts an AES-256-GCM encrypted OAuth token envelope.
 * Throws if tampered, malformed, or decrypted with the wrong key.
 */
export function decryptOAuthToken(envelope) {
  if (!envelope || typeof envelope !== 'string') {
    return null;
  }

  const parts = envelope.split(':');
  if (parts.length !== 4 || parts[0] !== ENVELOPE_PREFIX) {
    throw new Error('Invalid encrypted OAuth token envelope format.');
  }

  const [, ivB64, tagB64, cipherB64] = parts;
  const iv = Buffer.from(ivB64, 'base64url');
  const authTag = Buffer.from(tagB64, 'base64url');
  const ciphertext = Buffer.from(cipherB64, 'base64url');

  if (iv.length !== IV_BYTES || authTag.length !== TAG_BYTES) {
    throw new Error('Malformed OAuth token encryption parameters.');
  }

  const key = resolveTokenEncryptionKey();
  const decipher = crypto.createDecipheriv(TOKEN_CIPHER_ALGO, key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

/**
 * Computes a SHA-256 hex digest (used for storing single-use OAuth state nonces).
 */
export function sha256Hex(input) {
  return crypto.createHash('sha256').update(String(input), 'utf8').digest('hex');
}

/**
 * Creates a signed, expiring OAuth 2.0 CSRF `state` token plus its single-use nonce hash.
 */
export function createSignedOAuthState({ shopId, userId }) {
  if (!shopId || !userId) {
    throw new Error('shopId and userId are required to create OAuth state.');
  }
  const nonce = crypto.randomBytes(24).toString('hex');
  const issuedAt = Date.now();
  const expiresAt = issuedAt + OAUTH_STATE_TTL_MS;

  const payloadObj = {
    s: shopId,
    u: userId,
    n: nonce,
    exp: expiresAt,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const signingSecret = `${env.JWT_SECRET}:gbp-oauth-state`;
  const signature = crypto.createHmac('sha256', signingSecret).update(payloadB64).digest('base64url');

  return {
    state: `${payloadB64}.${signature}`,
    nonceHash: sha256Hex(nonce),
    expiresAtIso: new Date(expiresAt).toISOString(),
  };
}

/**
 * Verifies the HMAC signature and expiration of an OAuth `state` parameter.
 * Returns { valid, shopId, userId, nonceHash, error }.
 */
export function verifySignedOAuthState(rawState) {
  if (!rawState || typeof rawState !== 'string' || !rawState.includes('.')) {
    return { valid: false, error: 'Malformed OAuth state parameter.' };
  }

  const [payloadB64, providedSig] = rawState.split('.');
  if (!payloadB64 || !providedSig) {
    return { valid: false, error: 'Incomplete OAuth state parameter.' };
  }

  const signingSecret = `${env.JWT_SECRET}:gbp-oauth-state`;
  const expectedSig = crypto.createHmac('sha256', signingSecret).update(payloadB64).digest('base64url');

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, error: 'Invalid OAuth state signature.' };
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!parsed?.s || !parsed?.n || !parsed?.exp) {
      return { valid: false, error: 'Invalid OAuth state payload.' };
    }
    if (Date.now() > Number(parsed.exp)) {
      return { valid: false, error: 'OAuth authorization session expired. Please initiate connection again.' };
    }

    return {
      valid: true,
      shopId: String(parsed.s),
      userId: parsed.u ? String(parsed.u) : null,
      nonceHash: sha256Hex(parsed.n),
    };
  } catch (_) {
    return { valid: false, error: 'Corrupted OAuth state payload.' };
  }
}

/**
 * Timing-safe string comparison for webhook tokens.
 */
export function timingSafeTokenEqual(provided, expected) {
  if (!provided || !expected) return false;
  const bufA = Buffer.from(String(provided));
  const bufB = Buffer.from(String(expected));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
