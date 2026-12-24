import dotenv from 'dotenv';
import { randomBytes } from 'node:crypto';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from server directory or root directory with override
dotenv.config({ path: path.resolve(__dirname, '../../.env'), override: true });
dotenv.config({ path: path.resolve(__dirname, '../../../.env'), override: true });

export const env = {
  PORT: process.env.PORT || 5050,
  NODE_ENV: process.env.NODE_ENV || 'development',
  API_URL: process.env.API_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:5050',
  CLIENT_URL: (process.env.CLIENT_URL && process.env.CLIENT_URL !== '*' && process.env.CLIENT_URL.startsWith('http'))
    ? process.env.CLIENT_URL
    : (process.env.APP_URL && process.env.APP_URL !== '*' && process.env.APP_URL.startsWith('http'))
      ? process.env.APP_URL
      : (process.env.NODE_ENV === 'production' ? 'https://mobile-software-v2.vercel.app' : 'http://localhost:5173'),
  APP_URL: (process.env.APP_URL && process.env.APP_URL !== '*' && process.env.APP_URL.startsWith('http'))
    ? process.env.APP_URL
    : (process.env.CLIENT_URL && process.env.CLIENT_URL !== '*' && process.env.CLIENT_URL.startsWith('http'))
      ? process.env.CLIENT_URL
      : (process.env.NODE_ENV === 'production' ? 'https://mobile-software-v2.vercel.app' : 'http://localhost:5173'),
  
  // JWT
  JWT_SECRET: process.env.JWT_SECRET || 'super_secure_jwt_secret_key_fixit_repair_system_2026_xyz987',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
  INTAKE_VERIFICATION_SECRET: process.env.INTAKE_VERIFICATION_SECRET?.trim() || randomBytes(32).toString('base64url'),
  
  // Supabase
  SUPABASE_URL: process.env.SUPABASE_URL || '',
  SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY || '',
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
  SUPABASE_STORAGE_BUCKET: process.env.SUPABASE_STORAGE_BUCKET || 'repair-assets',
  
  // Brevo Email
  BREVO_API_KEY: (process.env.BREVO_API_KEY || '').trim().replace(/^["']|["']$/g, ''),
  BREVO_SENDER_NAME: (process.env.BREVO_SENDER_NAME || '').trim().replace(/^["']|["']$/g, '') || 'MoboTech Mobile Care',
  EMAIL_HOST: (process.env.EMAIL_HOST || 'smtp-relay.brevo.com').trim().replace(/^["']|["']$/g, ''),
  EMAIL_PORT: parseInt((process.env.EMAIL_PORT || '587').toString().trim().replace(/^["']|["']$/g, ''), 10),
  EMAIL_USER: (process.env.EMAIL_USER || '').trim().replace(/^["']|["']$/g, ''),
  EMAIL_PASSWORD: (process.env.EMAIL_PASSWORD || '').trim().replace(/^["']|["']$/g, ''),
  EMAIL_FROM: (process.env.EMAIL_FROM || '').trim().replace(/^["']|["']$/g, '') || 'MoboTech Mobile Care <mobotechmobilecare.support@gmail.com>',
  
  // OpenWA WhatsApp (https://github.com/rmyndharis/OpenWA)
  OPENWA_API_URL: process.env.OPENWA_API_URL || 'http://localhost:8000',
  OPENWA_API_KEY: process.env.OPENWA_API_KEY || '',
  OPENWA_SESSION_ID: process.env.OPENWA_SESSION_ID || 'default',
  
  // MSG91 SMS
  MSG91_AUTH_KEY: process.env.MSG91_AUTH_KEY || '',
  MSG91_FLOW_ID: process.env.MSG91_FLOW_ID || '',
  MSG91_SENDER_ID: process.env.MSG91_SENDER_ID || 'TCHFIX',
  MSG91_TEST_MODE: process.env.MSG91_TEST_MODE === 'true' || !process.env.MSG91_AUTH_KEY,

  // Fast2SMS (WhatsApp & SMS)
  FAST2SMS_API_KEY: process.env.FAST2SMS_API_KEY || '',
  FAST2SMS_PHONE_NUMBER_ID: process.env.FAST2SMS_PHONE_NUMBER_ID || '',

  // Database Connection URL (Direct/Pooler PostgreSQL for pg_dump/psql)
  DATABASE_URL: process.env.DATABASE_URL || '',

  // Google Drive Backup (Account 1 - Primary)
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || '',
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET || '',
  GOOGLE_REFRESH_TOKEN: process.env.GOOGLE_REFRESH_TOKEN || '',
  GOOGLE_DRIVE_FOLDER_ID: process.env.GOOGLE_DRIVE_FOLDER_ID || '',

  // Google Drive Backup (Account 2 - Secondary / Redundant)
  GOOGLE_CLIENT_ID_2: process.env.GOOGLE_CLIENT_ID_2 || process.env.GOOGLE_CLIENT_ID || '',
  GOOGLE_CLIENT_SECRET_2: process.env.GOOGLE_CLIENT_SECRET_2 || process.env.GOOGLE_CLIENT_SECRET || '',
  GOOGLE_REFRESH_TOKEN_2: process.env.GOOGLE_REFRESH_TOKEN_2 || '',
  GOOGLE_DRIVE_FOLDER_ID_2: process.env.GOOGLE_DRIVE_FOLDER_ID_2 || '',

  // Backup Security & Retention
  BACKUP_ENCRYPTION_KEY: process.env.BACKUP_ENCRYPTION_KEY || '',
  SHOPKEEPER_KEY: process.env.SHOPKEEPER_KEY || '',
  DEVELOPER_KEY: process.env.DEVELOPER_KEY || '',
  BACKUP_RETENTION_DAYS: parseInt(process.env.BACKUP_RETENTION_DAYS || '30', 10),
  BACKUP_TEMP_DIR: process.env.BACKUP_TEMP_DIR || '',
  BACKUP_TIMEOUT_MS: parseInt(process.env.BACKUP_TIMEOUT_MS || '300000', 10),
  BACKUP_SCHEDULE: process.env.BACKUP_SCHEDULE || '30 9 * * *',
  AUTO_BACKUP_ENABLED: String(process.env.AUTO_BACKUP_ENABLED || 'true').toLowerCase() !== 'false',
  BACKUP_HOUR_IST: parseInt(process.env.BACKUP_HOUR_IST ?? '15', 10),
  BACKUP_MINUTE_IST: parseInt(process.env.BACKUP_MINUTE_IST ?? '0', 10),

  // AI Review Assistant Providers & Priority
  AI_PRIMARY_PROVIDER: process.env.AI_PRIMARY_PROVIDER || 'gemini',
  AI_FALLBACK_PROVIDERS: (process.env.AI_FALLBACK_PROVIDERS || 'groq,openrouter')
    .split(',')
    .map(p => p.trim().toLowerCase())
    .filter(Boolean),

  // Google Gemini (Primary)
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || '',
  GEMINI_TEXT_MODEL: process.env.GEMINI_TEXT_MODEL || 'gemini-2.5-flash',

  // Groq (First Fallback)
  GROQ_API_KEY: process.env.GROQ_API_KEY || '',
  GROQ_TEXT_MODEL: process.env.GROQ_TEXT_MODEL || 'qwen/qwen3.8-27b',

  // OpenRouter (Second Fallback)
  OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY || '',
  OPENROUTER_TEXT_MODEL: process.env.OPENROUTER_TEXT_MODEL || 'nvidia/nemotron-3.5-lightning:free',

  // AI Review Settings
  AI_REQUEST_TIMEOUT: parseInt(process.env.AI_REQUEST_TIMEOUT || '20000', 10),
  AI_MAX_RETRIES: parseInt(process.env.AI_MAX_RETRIES || '1', 10),
  AI_REVIEW_MAX_WORDS: parseInt(process.env.AI_REVIEW_MAX_WORDS || '55', 10),

  // Google Business Profile (OAuth 2.0 + Auto-Reply Worker)
  GOOGLE_BUSINESS_CLIENT_ID: (process.env.GOOGLE_BUSINESS_CLIENT_ID || process.env.GOOGLE_CLIENT_ID || '').trim(),
  GOOGLE_BUSINESS_CLIENT_SECRET: (process.env.GOOGLE_BUSINESS_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET || '').trim(),
  GOOGLE_BUSINESS_REDIRECT_URI: (process.env.GOOGLE_BUSINESS_REDIRECT_URI || '').trim(),
  GOOGLE_TOKEN_ENCRYPTION_KEY: (process.env.GOOGLE_TOKEN_ENCRYPTION_KEY || process.env.BACKUP_ENCRYPTION_KEY || '').trim(),
  GOOGLE_REVIEWS_SYNC_ENABLED: String(process.env.GOOGLE_REVIEWS_SYNC_ENABLED ?? 'true').toLowerCase() !== 'false',
  GOOGLE_REVIEWS_SYNC_INTERVAL_MINUTES: Math.max(2, parseInt(process.env.GOOGLE_REVIEWS_SYNC_INTERVAL_MINUTES || '10', 10) || 10),
  GOOGLE_PUBSUB_VERIFICATION_TOKEN: (process.env.GOOGLE_PUBSUB_VERIFICATION_TOKEN || '').trim(),
};

// The JWT_SECRET fallback above is public (it's in the source code), so any token signed with
// it can be forged. Warn loudly if production ever starts without a real secret.
if (env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  console.error('🚨 SECURITY: JWT_SECRET is not set in production. Login tokens can be forged. Set JWT_SECRET now.');
}
