-- ============================================================================
-- MIGRATION: Google Business Profile OAuth 2.0 & AI Auto-Reply Integration
-- Date: 2026-11-28 | Idempotent & Non-Destructive
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Optional multi-shop tenant binding on users (NULL uses default shop)
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS shop_id UUID REFERENCES public.shops(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_users_shop_id ON public.users(shop_id);

-- 2. Per-shop Google Business Profile OAuth connection & auto-reply settings
CREATE TABLE IF NOT EXISTS public.google_business_connections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    connection_status VARCHAR(40) NOT NULL DEFAULT 'DISCONNECTED',
    google_account_email VARCHAR(255),
    google_account_id VARCHAR(255),
    google_account_name VARCHAR(255),
    location_id VARCHAR(255),
    location_resource_name VARCHAR(500),
    business_name VARCHAR(255),
    location_address TEXT,
    maps_uri TEXT,
    new_review_uri TEXT,
    available_locations JSONB NOT NULL DEFAULT '[]'::jsonb,
    encrypted_access_token TEXT,
    encrypted_refresh_token TEXT,
    token_expiry_at TIMESTAMPTZ,
    oauth_scopes TEXT,
    oauth_state_hash VARCHAR(128),
    oauth_state_expires_at TIMESTAMPTZ,
    oauth_client_redirect TEXT,
    auto_reply_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    reply_language VARCHAR(30) NOT NULL DEFAULT 'AUTO',
    reply_tone VARCHAR(30) NOT NULL DEFAULT 'PROFESSIONAL',
    custom_instructions TEXT DEFAULT '',
    require_negative_approval BOOLEAN NOT NULL DEFAULT TRUE,
    negative_rating_threshold INT NOT NULL DEFAULT 3 CHECK (negative_rating_threshold >= 1 AND negative_rating_threshold <= 4),
    sync_status VARCHAR(30) NOT NULL DEFAULT 'IDLE',
    sync_lock_until TIMESTAMPTZ,
    last_synced_at TIMESTAMPTZ,
    last_successful_reply_at TIMESTAMPTZ,
    last_error TEXT,
    last_error_code VARCHAR(80),
    last_error_at TIMESTAMPTZ,
    connected_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    connected_at TIMESTAMPTZ,
    disconnected_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT uq_google_business_connections_shop UNIQUE (shop_id)
);

CREATE INDEX IF NOT EXISTS idx_gbp_connections_shop_id ON public.google_business_connections(shop_id);
CREATE INDEX IF NOT EXISTS idx_gbp_connections_status ON public.google_business_connections(connection_status);
CREATE INDEX IF NOT EXISTS idx_gbp_connections_auto_reply ON public.google_business_connections(auto_reply_enabled);

-- 3. Synced Google Business Profile reviews & AI reply publishing state
CREATE TABLE IF NOT EXISTS public.google_business_reviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    connection_id UUID REFERENCES public.google_business_connections(id) ON DELETE SET NULL,
    location_resource_name VARCHAR(500) NOT NULL,
    google_review_id VARCHAR(255) NOT NULL,
    google_review_name VARCHAR(600) NOT NULL,
    reviewer_display_name VARCHAR(255) DEFAULT 'Google User',
    star_rating INT NOT NULL CHECK (star_rating >= 1 AND star_rating <= 5),
    comment TEXT DEFAULT '',
    detected_language VARCHAR(40),
    review_create_time TIMESTAMPTZ,
    review_update_time TIMESTAMPTZ,
    existing_google_reply TEXT,
    existing_google_reply_time TIMESTAMPTZ,
    generated_reply TEXT,
    published_reply TEXT,
    ai_provider VARCHAR(50),
    ai_model VARCHAR(100),
    reply_status VARCHAR(40) NOT NULL DEFAULT 'NEW',
    requires_manual_approval BOOLEAN NOT NULL DEFAULT FALSE,
    approval_reason TEXT,
    approved_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    approved_at TIMESTAMPTZ,
    published_source VARCHAR(30),
    retry_count INT NOT NULL DEFAULT 0,
    next_retry_at TIMESTAMPTZ,
    last_error TEXT,
    last_error_code VARCHAR(80),
    published_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT uq_gbp_reviews_shop_review UNIQUE (shop_id, google_review_id)
);

CREATE INDEX IF NOT EXISTS idx_gbp_reviews_shop_status ON public.google_business_reviews(shop_id, reply_status);
CREATE INDEX IF NOT EXISTS idx_gbp_reviews_shop_retry ON public.google_business_reviews(shop_id, next_retry_at);
CREATE INDEX IF NOT EXISTS idx_gbp_reviews_shop_created ON public.google_business_reviews(shop_id, review_create_time DESC);
CREATE INDEX IF NOT EXISTS idx_gbp_reviews_location ON public.google_business_reviews(location_resource_name);

-- 4. Row Level Security: backend service_role ONLY
ALTER TABLE public.google_business_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.google_business_reviews ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.google_business_connections FROM anon, authenticated;
REVOKE ALL ON public.google_business_reviews FROM anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'google_business_connections'
      AND policyname = 'Service role full access on google_business_connections'
  ) THEN
    CREATE POLICY "Service role full access on google_business_connections"
      ON public.google_business_connections FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'google_business_reviews'
      AND policyname = 'Service role full access on google_business_reviews'
  ) THEN
    CREATE POLICY "Service role full access on google_business_reviews"
      ON public.google_business_reviews FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
