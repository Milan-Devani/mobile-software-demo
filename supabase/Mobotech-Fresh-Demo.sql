-- Mobotech | Fresh shop with one developer account
-- Run this entire file once in a NEW Supabase project's SQL Editor.
-- Use the configured developer email and the password chosen for this setup.
-- Sign in as this developer to create the owner's admin and employee accounts.
-- The server needs this project's SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
-- Login uses public.users. No Supabase Auth account or previous data is imported.
-- CREATE TABLE intentionally fails on existing app tables. The transaction
-- rolls back on error so rerunning cannot replace accounts or reset passwords.

BEGIN;

-- The fourth value must be a bcrypt hash. Never paste a plaintext password here.
CREATE TEMP TABLE mobotech_initial_login (
    shop_name TEXT NOT NULL CHECK (btrim(shop_name) <> ''),
    developer_name TEXT NOT NULL CHECK (btrim(developer_name) <> ''),
    email TEXT NOT NULL CHECK (email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
    password_hash TEXT NOT NULL
) ON COMMIT DROP;

INSERT INTO pg_temp.mobotech_initial_login (shop_name, developer_name, email, password_hash)
VALUES ('Demo Shop', 'demo', 'developer@gmail.com',
        '$2b$12$hSxN.E/DGBD1GDq5BOnmBeVpXmAQD0Zc.RqLCXebfGH9Yv49SM0IS');

CREATE EXTENSION IF NOT EXISTS pgcrypto;
SET LOCAL search_path = pg_catalog, extensions, public;

-- App tables in foreign key order

-- 1. shops
CREATE TABLE public.shops (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL DEFAULT 'Demo Shop',
    tagline VARCHAR(255) DEFAULT 'Professional Smartphone & Tablet Repair Services',
    logo_url TEXT DEFAULT '',
    phone VARCHAR(50) NOT NULL DEFAULT '',
    email VARCHAR(255) NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    city VARCHAR(100) DEFAULT '',
    state VARCHAR(100) DEFAULT '',
    postal_code VARCHAR(20) DEFAULT '',
    country VARCHAR(100) DEFAULT 'India',
    tax_number VARCHAR(100) DEFAULT '',
    website VARCHAR(255) DEFAULT '',
    currency VARCHAR(10) DEFAULT 'INR',
    currency_symbol VARCHAR(10) DEFAULT '₹',
    warranty_terms TEXT DEFAULT 'All repairs are covered by our standard 90-day warranty against manufacturer defects on installed components. Physical or liquid damage after repair voids warranty.',
    terms_conditions TEXT DEFAULT 'Devices left unclaimed for more than 45 days after Ready for Pickup notification may be disposed of according to state salvage regulations.',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. roles
CREATE TABLE public.roles (
    id VARCHAR(50) PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    description TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. settings
CREATE TABLE public.settings (
    key VARCHAR(100) PRIMARY KEY,
    value JSONB NOT NULL DEFAULT '{}'::jsonb,
    description TEXT,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. recycle_bin
CREATE TABLE public.recycle_bin (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_type VARCHAR(50) NOT NULL,
    original_id VARCHAR(100) NOT NULL,
    title VARCHAR(255) NOT NULL,
    subtitle TEXT,
    data JSONB NOT NULL DEFAULT '{}'::jsonb,
    deleted_by VARCHAR(100) DEFAULT 'Staff',
    deleted_at TIMESTAMPTZ DEFAULT NOW(),
    purge_at TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '30 days')
);

-- 5. _app_backup_assets
CREATE TABLE public._app_backup_assets (
    file_name TEXT PRIMARY KEY,
    mime_type TEXT,
    asset_type TEXT,
    public_url TEXT,
    size_bytes BIGINT,
    data_base64 TEXT,
    created_at TEXT
);

-- 6. users
CREATE TABLE public.users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID REFERENCES public.shops(id) ON DELETE SET NULL,
    role_id VARCHAR(50) NOT NULL REFERENCES public.roles(id) ON DELETE RESTRICT,
    full_name VARCHAR(255) NOT NULL,
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    phone VARCHAR(50),
    is_active BOOLEAN DEFAULT TRUE,
    avatar_url TEXT DEFAULT '',
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 7. customers
CREATE TABLE public.customers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID REFERENCES public.shops(id) ON DELETE SET NULL,
    customer_code VARCHAR(50) UNIQUE,
    full_name VARCHAR(255) NOT NULL,
    email VARCHAR(255),
    phone VARCHAR(50) NOT NULL,
    whatsapp_number VARCHAR(50),
    alternate_phone VARCHAR(50),
    alternate_whatsapp VARCHAR(50),
    gender VARCHAR(20) DEFAULT 'male',
    user_type VARCHAR(50) DEFAULT 'End User',
    address TEXT,
    city VARCHAR(100),
    state VARCHAR(100),
    postal_code VARCHAR(20),
    notes TEXT,
    date_of_birth DATE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 8. parts
CREATE TABLE public.parts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID REFERENCES public.shops(id) ON DELETE SET NULL,
    part_code VARCHAR(50) UNIQUE,
    name VARCHAR(200) NOT NULL,
    part_number VARCHAR(100),
    brand VARCHAR(100),
    category VARCHAR(100) DEFAULT 'Display',
    compatible_models TEXT,
    variant_color TEXT,
    variant_quality TEXT,
    purchase_cost NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    selling_price NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    stock_quantity INT NOT NULL DEFAULT 0,
    minimum_stock INT NOT NULL DEFAULT 3,
    supplier VARCHAR(150),
    status VARCHAR(50) DEFAULT 'ACTIVE',
    warranty TEXT DEFAULT '90 Days',
    serial_number TEXT DEFAULT '',
    imei TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 9. vendors
CREATE TABLE public.vendors (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    vendor_code VARCHAR(50) UNIQUE NOT NULL,
    name VARCHAR(255) NOT NULL,
    shop_name VARCHAR(255),
    mobile VARCHAR(50) NOT NULL,
    whatsapp VARCHAR(50),
    email VARCHAR(255),
    specialization TEXT,
    specialty VARCHAR(120),
    address TEXT,
    gst_number VARCHAR(50),
    opening_balance NUMERIC(12, 2) DEFAULT 0.00,
    current_balance NUMERIC(12, 2) DEFAULT 0.00,
    notes TEXT,
    status VARCHAR(50) DEFAULT 'ACTIVE',
    shop_id UUID REFERENCES public.shops(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 10. review_settings
CREATE TABLE public.review_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID REFERENCES public.shops(id) ON DELETE CASCADE,
    google_review_url TEXT DEFAULT '',
    review_dialog_url TEXT DEFAULT '',
    is_enabled BOOLEAN DEFAULT FALSE,
    invitation_channel VARCHAR(20) DEFAULT 'WHATSAPP',
    invitation_message TEXT DEFAULT 'Thank you for choosing {shop_name}! We hope your repair experience was good. We would appreciate your honest feedback. Please share your experience here: {review_link}',
    ai_enabled BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 11. devices
CREATE TABLE public.devices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
    brand VARCHAR(100) NOT NULL,
    model VARCHAR(150) NOT NULL,
    color VARCHAR(50),
    storage_capacity VARCHAR(50),
    imei VARCHAR(50),
    serial_number VARCHAR(100),
    passcode VARCHAR(50),
    operating_system VARCHAR(50) DEFAULT 'iOS',
    invoice_date DATE,
    invoice_number VARCHAR(100),
    expiry_date DATE,
    cosmetic_condition VARCHAR(100),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 12. backup_logs
CREATE TABLE public.backup_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    backup_type VARCHAR(20) NOT NULL DEFAULT 'MANUAL',
    status VARCHAR(30) NOT NULL DEFAULT 'RUNNING',
    filename VARCHAR(255),
    drive_file_id VARCHAR(255),
    drive_folder_id VARCHAR(255),
    drive_file_id_2 VARCHAR(255),
    drive_folder_id_2 VARCHAR(255),
    file_size_bytes BIGINT,
    checksum_md5 VARCHAR(64),
    duration_ms INT,
    error_message TEXT,
    created_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    started_at TIMESTAMPTZ DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);

-- 13. sales
CREATE TABLE public.sales (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_number VARCHAR(100) UNIQUE NOT NULL,
    invoice_no_seq INT,
    invoice_date DATE NOT NULL DEFAULT CURRENT_DATE,
    customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
    customer_name VARCHAR(255) NOT NULL,
    customer_phone VARCHAR(50),
    customer_email VARCHAR(255),
    customer_address TEXT,
    place_of_supply VARCHAR(100) DEFAULT 'Gujarat ( 24 )',
    customer_gstin VARCHAR(50),
    items JSONB NOT NULL DEFAULT '[]'::jsonb,
    subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    discount_type VARCHAR(20) DEFAULT 'amount',
    discount_value NUMERIC(12, 2) DEFAULT 0.00,
    discount_amount NUMERIC(12, 2) DEFAULT 0.00,
    taxable_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    gst_enabled BOOLEAN DEFAULT FALSE,
    gst_type VARCHAR(20) DEFAULT 'cgst_sgst',
    gst_rate NUMERIC(5, 2) DEFAULT 18.00,
    igst_rate NUMERIC(5, 2) DEFAULT 0.00,
    igst_amount NUMERIC(12, 2) DEFAULT 0.00,
    cgst_rate NUMERIC(5, 2) DEFAULT 9.00,
    cgst_amount NUMERIC(12, 2) DEFAULT 0.00,
    sgst_rate NUMERIC(5, 2) DEFAULT 9.00,
    sgst_amount NUMERIC(12, 2) DEFAULT 0.00,
    total_tax NUMERIC(12, 2) DEFAULT 0.00,
    total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    payment_mode VARCHAR(50) DEFAULT 'CASH',
    payment_status VARCHAR(50) DEFAULT 'PAID',
    bank_details JSONB DEFAULT '{}'::jsonb,
    terms_conditions JSONB DEFAULT '[]'::jsonb,
    notes TEXT,
    issued_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    issued_by_name VARCHAR(100),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 14. vendor_transactions
CREATE TABLE public.vendor_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    txn_number VARCHAR(100) UNIQUE NOT NULL,
    parent_txn_id UUID REFERENCES public.vendor_transactions(id) ON DELETE SET NULL,
    txn_type VARCHAR(50) NOT NULL,
    vendor_id UUID NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
    txn_date DATE NOT NULL DEFAULT CURRENT_DATE,
    notes TEXT,
    total_mobiles INT DEFAULT 0,
    total_estimated_cost NUMERIC(12, 2) DEFAULT 0.00,
    total_actual_cost NUMERIC(12, 2) DEFAULT 0.00,
    total_cost NUMERIC(12, 2) DEFAULT 0.00,
    paid_amount NUMERIC(12, 2) DEFAULT 0.00,
    payment_mode VARCHAR(50),
    payment_ref VARCHAR(100),
    status VARCHAR(50) DEFAULT 'PENDING',
    created_by VARCHAR(100),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 15. vendor_payments
CREATE TABLE public.vendor_payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    voucher_no VARCHAR(100) UNIQUE NOT NULL,
    vendor_id UUID NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
    payment_type VARCHAR(50) NOT NULL,
    amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    payment_mode VARCHAR(50) NOT NULL DEFAULT 'CASH',
    reference_no VARCHAR(100),
    notes TEXT,
    date DATE NOT NULL DEFAULT CURRENT_DATE,
    created_by VARCHAR(100),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 16. repair_jobs
CREATE TABLE public.repair_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_number VARCHAR(50) UNIQUE NOT NULL,
    shop_id UUID REFERENCES public.shops(id) ON DELETE SET NULL,
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    device_id UUID NOT NULL REFERENCES public.devices(id) ON DELETE RESTRICT,
    assigned_technician_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    status VARCHAR(50) NOT NULL DEFAULT 'RECEIVED',
    priority VARCHAR(20) DEFAULT 'NORMAL',
    service_type VARCHAR(50) DEFAULT 'Pending',
    customer_complaint TEXT NOT NULL,
    device_condition JSONB DEFAULT '{"screen":"INTACT","body":"GOOD","camera_glass":"INTACT","charging_port":"FUNCTIONAL","speaker":"FUNCTIONAL","microphone":"FUNCTIONAL","buttons":"FUNCTIONAL","water_damage":false,"scratches":"MINOR","cracks":"NONE","notes":""}'::jsonb,
    accessories_received JSONB DEFAULT '[]'::jsonb,
    subtotal NUMERIC(12, 2) DEFAULT 0.00,
    discount NUMERIC(12, 2) DEFAULT 0.00,
    discount_type VARCHAR(20) DEFAULT 'amount',
    discount_value NUMERIC(12, 2) DEFAULT 0.00,
    tax_rate NUMERIC(5, 2) DEFAULT 8.25,
    tax_amount NUMERIC(12, 2) DEFAULT 0.00,
    total_amount NUMERIC(12, 2) DEFAULT 0.00,
    paid_amount NUMERIC(12, 2) DEFAULT 0.00,
    balance_due NUMERIC(12, 2) DEFAULT 0.00,
    payment_status VARCHAR(50) DEFAULT 'UNPAID',
    is_warranty_claim BOOLEAN DEFAULT FALSE,
    reopen_count INT DEFAULT 0,
    warranty_same_issue BOOLEAN DEFAULT FALSE,
    reopened_at TIMESTAMPTZ,
    reopened_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    warranty_claim_type VARCHAR(50),
    warranty_free_rework BOOLEAN DEFAULT FALSE,
    last_warranty_issue TEXT,
    warranty_rework_reason TEXT,
    warranty_history JSONB DEFAULT '[]'::jsonb,
    warranty_parts JSONB DEFAULT '[]'::jsonb,
    advance_amount NUMERIC(12, 2) DEFAULT 0.00,
    remaining_authorized_balance NUMERIC(12, 2) DEFAULT 0.00,
    reopen_notes TEXT,
    previous_delivered_at TIMESTAMPTZ,
    approval_notes TEXT,
    previous_total_amount NUMERIC(12, 2) DEFAULT 0.00,
    previous_balance_due NUMERIC(12, 2) DEFAULT 0.00,
    customer_tested_device BOOLEAN DEFAULT FALSE,
    customer_acceptance_confirmed BOOLEAN DEFAULT FALSE,
    customer_signature TEXT,
    delivery_notes TEXT,
    delivered_at TIMESTAMPTZ,
    delivered_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    payment_remaining_authorized BOOLEAN DEFAULT FALSE,
    approval_token VARCHAR(100) UNIQUE,
    approval_status VARCHAR(50) DEFAULT 'PENDING',
    approval_decision_at TIMESTAMPTZ,
    rejection_reason TEXT,
    warranty_days INT DEFAULT 90,
    vendor_sent_at TIMESTAMPTZ,
    vendor_expected_back_date DATE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 17. job_status_history
CREATE TABLE public.job_status_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id UUID NOT NULL REFERENCES public.repair_jobs(id) ON DELETE CASCADE,
    from_status VARCHAR(50),
    to_status VARCHAR(50) NOT NULL,
    action_title VARCHAR(150) NOT NULL,
    notes TEXT,
    performed_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 18. diagnoses
CREATE TABLE public.diagnoses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id UUID NOT NULL REFERENCES public.repair_jobs(id) ON DELETE CASCADE,
    diagnosed_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    reported_issue TEXT NOT NULL,
    technician_findings TEXT DEFAULT '',
    root_cause TEXT,
    recommended_solution TEXT NOT NULL,
    internal_technician_notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 19. part_stock_movements
CREATE TABLE public.part_stock_movements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    part_id UUID NOT NULL REFERENCES public.parts(id) ON DELETE CASCADE,
    job_id UUID REFERENCES public.repair_jobs(id) ON DELETE SET NULL,
    movement_type VARCHAR(50) NOT NULL,
    quantity INT NOT NULL,
    previous_stock INT NOT NULL,
    new_stock INT NOT NULL,
    reference_number VARCHAR(100),
    notes TEXT,
    created_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 20. repair_estimates
CREATE TABLE public.repair_estimates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id UUID NOT NULL REFERENCES public.repair_jobs(id) ON DELETE CASCADE,
    labor_charge NUMERIC(12, 2) DEFAULT 0.00,
    parts_subtotal NUMERIC(12, 2) DEFAULT 0.00,
    discount NUMERIC(12, 2) DEFAULT 0.00,
    discount_type VARCHAR(20) DEFAULT 'amount',
    discount_value NUMERIC(12, 2) DEFAULT 0.00,
    tax_rate NUMERIC(5, 2) DEFAULT 8.25,
    tax_amount NUMERIC(12, 2) DEFAULT 0.00,
    total_amount NUMERIC(12, 2) DEFAULT 0.00,
    notes TEXT,
    valid_until DATE,
    status VARCHAR(50) DEFAULT 'SENT',
    created_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 21. repair_job_parts
CREATE TABLE public.repair_job_parts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id UUID NOT NULL REFERENCES public.repair_jobs(id) ON DELETE CASCADE,
    part_id UUID REFERENCES public.parts(id) ON DELETE SET NULL,
    part_name VARCHAR(200) NOT NULL,
    quantity INT NOT NULL DEFAULT 1,
    unit_price NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    total_price NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    installed_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 22. repair_job_labor
CREATE TABLE public.repair_job_labor (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id UUID NOT NULL REFERENCES public.repair_jobs(id) ON DELETE CASCADE,
    description VARCHAR(255) NOT NULL,
    labor_rate NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    hours_or_units NUMERIC(6, 2) DEFAULT 1.00,
    total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    technician_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 23. repair_tests
CREATE TABLE public.repair_tests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id UUID NOT NULL REFERENCES public.repair_jobs(id) ON DELETE CASCADE,
    test_key VARCHAR(100) NOT NULL,
    test_label VARCHAR(150) NOT NULL,
    result VARCHAR(30) NOT NULL DEFAULT 'NOT_TESTED',
    notes TEXT,
    tested_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    tested_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 24. payments
CREATE TABLE public.payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_number VARCHAR(50) UNIQUE NOT NULL,
    job_id UUID NOT NULL REFERENCES public.repair_jobs(id) ON DELETE CASCADE,
    customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
    amount NUMERIC(12, 2) NOT NULL,
    payment_method VARCHAR(50) NOT NULL DEFAULT 'CASH',
    payment_status VARCHAR(50) NOT NULL DEFAULT 'COMPLETED',
    transaction_reference VARCHAR(150),
    received_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    notes TEXT,
    paid_at TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 25. invoices
CREATE TABLE public.invoices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_number VARCHAR(50) UNIQUE NOT NULL,
    job_id UUID NOT NULL REFERENCES public.repair_jobs(id) ON DELETE RESTRICT,
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    shop_id UUID REFERENCES public.shops(id) ON DELETE SET NULL,
    subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    labor_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    parts_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    discount NUMERIC(12, 2) DEFAULT 0.00,
    discount_type VARCHAR(20) DEFAULT 'amount',
    discount_value NUMERIC(12, 2) DEFAULT 0.00,
    tax_rate NUMERIC(5, 2) DEFAULT 8.25,
    tax_amount NUMERIC(12, 2) DEFAULT 0.00,
    total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    paid_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    balance_due NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    payment_status VARCHAR(50) DEFAULT 'PAID',
    warranty_period VARCHAR(100) DEFAULT '90 Days Limited Hardware Warranty',
    notes TEXT,
    pdf_url TEXT,
    issued_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    issued_at TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 26. attachments
CREATE TABLE public.attachments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id UUID REFERENCES public.repair_jobs(id) ON DELETE CASCADE,
    file_type VARCHAR(50) NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    file_path TEXT NOT NULL,
    file_url TEXT NOT NULL,
    file_size_bytes BIGINT,
    mime_type VARCHAR(100),
    uploaded_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 27. notifications
CREATE TABLE public.notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id UUID REFERENCES public.repair_jobs(id) ON DELETE CASCADE,
    customer_id UUID REFERENCES public.customers(id) ON DELETE CASCADE,
    notification_type VARCHAR(80) NOT NULL,
    title VARCHAR(200) NOT NULL,
    content TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 28. vendor_mobiles
CREATE TABLE public.vendor_mobiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    vendor_id UUID NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
    transaction_id UUID REFERENCES public.vendor_transactions(id) ON DELETE CASCADE,
    send_txn_id UUID REFERENCES public.vendor_transactions(id) ON DELETE SET NULL,
    return_txn_id UUID REFERENCES public.vendor_transactions(id) ON DELETE SET NULL,
    job_id UUID REFERENCES public.repair_jobs(id) ON DELETE SET NULL,
    repair_job_id UUID REFERENCES public.repair_jobs(id) ON DELETE SET NULL,
    direction VARCHAR(50) DEFAULT 'OUTWARD',
    flow_type VARCHAR(50) NOT NULL DEFAULT 'OUTWARD',
    brand VARCHAR(100) NOT NULL,
    model VARCHAR(150) NOT NULL,
    imei VARCHAR(50),
    customer_name VARCHAR(255),
    repair_problem TEXT NOT NULL,
    why_send TEXT,
    condition TEXT,
    accessories TEXT,
    expected_return_date DATE,
    estimated_cost NUMERIC(12, 2) DEFAULT 0.00,
    actual_cost NUMERIC(12, 2) DEFAULT 0.00,
    advance_paid NUMERIC(12, 2) DEFAULT 0.00,
    remaining_balance NUMERIC(12, 2) DEFAULT 0.00,
    repair_result VARCHAR(50) DEFAULT 'PENDING',
    payment_status VARCHAR(50) DEFAULT 'PENDING',
    current_status VARCHAR(50) NOT NULL DEFAULT 'AT_VENDOR',
    sent_date DATE,
    received_date DATE,
    returned_date DATE,
    completed_date DATE,
    warranty VARCHAR(100),
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 29. repair_estimate_items
CREATE TABLE public.repair_estimate_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    estimate_id UUID NOT NULL REFERENCES public.repair_estimates(id) ON DELETE CASCADE,
    part_id UUID REFERENCES public.parts(id) ON DELETE SET NULL,
    item_name VARCHAR(200) NOT NULL,
    warranty VARCHAR(100) DEFAULT '90 Days',
    quantity INT NOT NULL DEFAULT 1,
    unit_price NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    discount NUMERIC(12, 2) DEFAULT 0.00,
    total_price NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 30. invoice_items
CREATE TABLE public.invoice_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_id UUID NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
    item_type VARCHAR(50) NOT NULL,
    item_name VARCHAR(200) NOT NULL,
    warranty VARCHAR(100) DEFAULT '90 Days',
    quantity INT NOT NULL DEFAULT 1,
    unit_price NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    total_price NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 31. notification_logs
CREATE TABLE public.notification_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    notification_id UUID REFERENCES public.notifications(id) ON DELETE SET NULL,
    job_id UUID REFERENCES public.repair_jobs(id) ON DELETE SET NULL,
    customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
    channel VARCHAR(30) NOT NULL,
    message_type VARCHAR(80) NOT NULL,
    recipient VARCHAR(150) NOT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    provider VARCHAR(50),
    provider_response JSONB,
    error_message TEXT,
    retry_count INT DEFAULT 0,
    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 32. review_requests
CREATE TABLE public.review_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID REFERENCES public.shops(id) ON DELETE SET NULL,
    job_id UUID REFERENCES public.repair_jobs(id) ON DELETE CASCADE,
    invoice_id UUID REFERENCES public.invoices(id) ON DELETE SET NULL,
    customer_id UUID REFERENCES public.customers(id) ON DELETE CASCADE,
    unique_token VARCHAR(128) NOT NULL UNIQUE,
    unique_token_hash VARCHAR(128) NOT NULL UNIQUE,
    rating INT CHECK (rating >= 1 AND rating <= 5),
    customer_feedback TEXT,
    generated_review TEXT,
    edited_review TEXT,
    ai_provider VARCHAR(50),
    invitation_status VARCHAR(30) DEFAULT 'PENDING',
    invitation_sent_at TIMESTAMPTZ,
    review_page_opened_at TIMESTAMPTZ,
    google_redirected_at TIMESTAMPTZ,
    error_message TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT uq_review_requests_job_id UNIQUE (job_id)
);

-- 33. vendor_status_history
CREATE TABLE public.vendor_status_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    vendor_mobile_id UUID NOT NULL REFERENCES public.vendor_mobiles(id) ON DELETE CASCADE,
    previous_status VARCHAR(50),
    new_status VARCHAR(50) NOT NULL,
    changed_by VARCHAR(100),
    remarks TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 34. vendor_ledger
CREATE TABLE public.vendor_ledger (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    vendor_id UUID NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
    date DATE NOT NULL DEFAULT CURRENT_DATE,
    entry_type VARCHAR(50) NOT NULL,
    txn_id UUID REFERENCES public.vendor_transactions(id) ON DELETE SET NULL,
    vendor_mobile_id UUID REFERENCES public.vendor_mobiles(id) ON DELETE SET NULL,
    debit NUMERIC(12, 2) DEFAULT 0.00,
    credit NUMERIC(12, 2) DEFAULT 0.00,
    amount NUMERIC(12, 2) DEFAULT 0.00,
    running_balance NUMERIC(12, 2) DEFAULT 0.00,
    payment_mode VARCHAR(50),
    reference_no VARCHAR(100),
    description TEXT,
    created_by VARCHAR(100),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 35. google_business_connections
CREATE TABLE public.google_business_connections (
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

-- 36. google_business_reviews
CREATE TABLE public.google_business_reviews (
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

-- 37. expense_entries
CREATE TABLE public.expense_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    transaction_id VARCHAR(60),
    entry_type VARCHAR(10) NOT NULL CHECK (entry_type IN ('GOT', 'GIVE')),
    category VARCHAR(120) NOT NULL DEFAULT 'Other',
    amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
    payment_mode VARCHAR(30) NOT NULL DEFAULT 'CASH',
    description TEXT DEFAULT '',
    reference_no VARCHAR(100) DEFAULT '',
    entry_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_by_name VARCHAR(120) DEFAULT 'Staff',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Lookup indexes
CREATE INDEX idx_recycle_bin_entity_type ON public.recycle_bin(entity_type);
CREATE INDEX idx_recycle_bin_deleted_at ON public.recycle_bin(deleted_at DESC);
CREATE INDEX idx_recycle_bin_purge_at ON public.recycle_bin(purge_at ASC);
CREATE INDEX idx_users_email ON public.users(email);
CREATE INDEX idx_users_role_id ON public.users(role_id);
CREATE INDEX idx_customers_phone ON public.customers(phone);
CREATE INDEX idx_customers_email ON public.customers(email);
CREATE INDEX idx_customers_name ON public.customers(full_name);
CREATE INDEX idx_customers_code ON public.customers(customer_code);
CREATE INDEX idx_customers_dob ON public.customers(date_of_birth);
CREATE INDEX idx_parts_category ON public.parts(category);
CREATE INDEX idx_parts_name ON public.parts(name);
CREATE INDEX idx_parts_status ON public.parts(status);
CREATE INDEX idx_vendors_code ON public.vendors(vendor_code);
CREATE INDEX idx_vendors_mobile ON public.vendors(mobile);
CREATE INDEX idx_vendors_status ON public.vendors(status);
CREATE INDEX idx_devices_imei ON public.devices(imei);
CREATE INDEX idx_devices_customer_id ON public.devices(customer_id);
CREATE INDEX idx_backup_logs_started_at ON public.backup_logs(started_at DESC);
CREATE INDEX idx_sales_invoice_number ON public.sales(invoice_number);
CREATE INDEX idx_sales_customer_phone ON public.sales(customer_phone);
CREATE INDEX idx_sales_invoice_date ON public.sales(invoice_date DESC);
CREATE INDEX idx_vendor_txns_vendor_id ON public.vendor_transactions(vendor_id);
CREATE INDEX idx_vendor_txns_type ON public.vendor_transactions(txn_type);
CREATE INDEX idx_vendor_txns_date ON public.vendor_transactions(txn_date DESC);
CREATE INDEX idx_vendor_payments_vendor_id ON public.vendor_payments(vendor_id);
CREATE INDEX idx_vendor_payments_voucher ON public.vendor_payments(voucher_no);
CREATE INDEX idx_repair_jobs_job_number ON public.repair_jobs(job_number);
CREATE INDEX idx_repair_jobs_status ON public.repair_jobs(status);
CREATE INDEX idx_repair_jobs_customer_id ON public.repair_jobs(customer_id);
CREATE INDEX idx_repair_jobs_technician_id ON public.repair_jobs(assigned_technician_id);
CREATE INDEX idx_repair_jobs_created_at ON public.repair_jobs(created_at DESC);
CREATE INDEX idx_job_status_history_job_id ON public.job_status_history(job_id);
CREATE INDEX idx_diagnoses_job_id ON public.diagnoses(job_id);
CREATE INDEX idx_part_movements_part_id ON public.part_stock_movements(part_id);
CREATE INDEX idx_repair_estimates_job_id ON public.repair_estimates(job_id);
CREATE INDEX idx_repair_job_parts_job_id ON public.repair_job_parts(job_id);
CREATE INDEX idx_repair_job_labor_job_id ON public.repair_job_labor(job_id);
CREATE INDEX idx_repair_tests_job_id ON public.repair_tests(job_id);
CREATE INDEX idx_payments_job_id ON public.payments(job_id);
CREATE INDEX idx_invoices_job_id ON public.invoices(job_id);
CREATE INDEX idx_invoices_number ON public.invoices(invoice_number);
CREATE INDEX idx_attachments_job_id ON public.attachments(job_id);
CREATE INDEX idx_notifications_job_id ON public.notifications(job_id);
CREATE INDEX idx_vendor_mobiles_vendor_id ON public.vendor_mobiles(vendor_id);
CREATE INDEX idx_vendor_mobiles_status ON public.vendor_mobiles(current_status);
CREATE INDEX idx_vendor_mobiles_flow_type ON public.vendor_mobiles(flow_type);
CREATE INDEX idx_vendor_mobiles_imei ON public.vendor_mobiles(imei);
CREATE INDEX idx_vendor_mobiles_repair_job_id ON public.vendor_mobiles(repair_job_id) WHERE repair_job_id IS NOT NULL;
CREATE INDEX idx_estimate_items_est_id ON public.repair_estimate_items(estimate_id);
CREATE INDEX idx_invoice_items_inv_id ON public.invoice_items(invoice_id);
CREATE INDEX idx_notification_logs_job_id ON public.notification_logs(job_id);
CREATE INDEX idx_review_requests_token_hash ON public.review_requests(unique_token_hash);
CREATE INDEX idx_review_requests_job_id ON public.review_requests(job_id);
CREATE INDEX idx_review_requests_customer_id ON public.review_requests(customer_id);
CREATE INDEX idx_vsh_mobile_id ON public.vendor_status_history(vendor_mobile_id);
CREATE INDEX idx_vendor_ledger_vendor_id ON public.vendor_ledger(vendor_id);
CREATE INDEX idx_vendor_ledger_date ON public.vendor_ledger(date DESC);
CREATE INDEX idx_users_shop_id ON public.users(shop_id);
CREATE INDEX idx_gbp_connections_shop_id ON public.google_business_connections(shop_id);
CREATE INDEX idx_gbp_connections_status ON public.google_business_connections(connection_status);
CREATE INDEX idx_gbp_connections_auto_reply ON public.google_business_connections(auto_reply_enabled);
CREATE INDEX idx_gbp_reviews_shop_status ON public.google_business_reviews(shop_id, reply_status);
CREATE INDEX idx_gbp_reviews_shop_retry ON public.google_business_reviews(shop_id, next_retry_at);
CREATE INDEX idx_gbp_reviews_shop_created ON public.google_business_reviews(shop_id, review_create_time DESC);
CREATE INDEX idx_gbp_reviews_location ON public.google_business_reviews(location_resource_name);
CREATE INDEX idx_expense_entries_shop_date ON public.expense_entries(shop_id, entry_date DESC);
CREATE INDEX idx_expense_entries_shop_type ON public.expense_entries(shop_id, entry_type);
CREATE INDEX idx_expense_entries_category ON public.expense_entries(shop_id, category);
CREATE INDEX idx_expense_entries_txn_id ON public.expense_entries(shop_id, transaction_id);
CREATE INDEX idx_review_settings_shop ON public.review_settings(shop_id);
CREATE INDEX idx_review_requests_status ON public.review_requests(invitation_status);
CREATE INDEX idx_repair_jobs_vendor_sent_at ON public.repair_jobs(vendor_sent_at);

-- Only the backend accesses app data. Limit changes to these 37 new tables.
DO $access$
DECLARE
    app_table text;
    client_role text;
BEGIN
    FOREACH app_table IN ARRAY ARRAY[
        'shops',
        'roles',
        'settings',
        'recycle_bin',
        '_app_backup_assets',
        'users',
        'customers',
        'parts',
        'vendors',
        'review_settings',
        'devices',
        'backup_logs',
        'sales',
        'vendor_transactions',
        'vendor_payments',
        'repair_jobs',
        'job_status_history',
        'diagnoses',
        'part_stock_movements',
        'repair_estimates',
        'repair_job_parts',
        'repair_job_labor',
        'repair_tests',
        'payments',
        'invoices',
        'attachments',
        'notifications',
        'vendor_mobiles',
        'repair_estimate_items',
        'invoice_items',
        'notification_logs',
        'review_requests',
        'vendor_status_history',
        'vendor_ledger',
        'google_business_connections',
        'google_business_reviews',
        'expense_entries'
    ] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', app_table);
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', app_table);
        FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
            IF EXISTS (SELECT FROM pg_roles WHERE rolname = client_role) THEN
                EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', app_table, client_role);
            END IF;
        END LOOP;
        IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN
            EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', app_table);
            EXECUTE format('CREATE POLICY backend_access ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)', app_table);
        END IF;
    END LOOP;
END
$access$;

-- These are role definitions. Only the developer role receives an account.
INSERT INTO public.roles (id, name, description) VALUES
('admin', 'Admin / Shop Owner', 'Full administrative access to shop management, financials, parts, and user accounts'),
('developer', 'Developer', 'Full system access for software development, debugging, and maintenance'),
('technician', 'Technician', 'Diagnose devices, request parts, execute repairs, and complete quality testing'),
('staff', 'Shop Staff / Receptionist', 'Customer check-in, create job sheets, process payments, and manage pickups');

-- The repair app uses this default shop ID when recording payments.
INSERT INTO public.shops (id, name, email)
SELECT 'a0000000-0000-0000-0000-000000000001', btrim(shop_name), lower(btrim(email))
FROM pg_temp.mobotech_initial_login;

-- Leave invitations disabled until the new owner supplies a review link.
INSERT INTO public.review_settings (id, shop_id, is_enabled, ai_enabled)
SELECT 'e0000000-0000-0000-0000-000000000001', id, false, false FROM public.shops;

INSERT INTO public.users (shop_id, role_id, full_name, email, password_hash, is_active)
SELECT s.id, 'developer', btrim(cfg.developer_name), s.email, cfg.password_hash, true
FROM public.shops AS s CROSS JOIN pg_temp.mobotech_initial_login AS cfg;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- Confirm the account without displaying its password or hash.
SELECT s.name AS shop_name, u.full_name AS developer_name, u.email AS login_email, u.role_id
FROM public.users AS u JOIN public.shops AS s ON s.id = u.shop_id
WHERE u.role_id = 'developer' AND u.is_active;
