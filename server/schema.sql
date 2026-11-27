-- Popbook PostgreSQL 16 + pgvector Schema (V1.0)
-- Separates Canonical Problems/Scenes from Multi-Edition Textbook Page Mappings
-- and physically isolates short-lived user homework scan sessions.

CREATE EXTENSION IF NOT EXISTS vector;

-- 1. Parameterized Manipulative Engine Registry
CREATE TABLE IF NOT EXISTS scene_engines (
    engine_type VARCHAR(64) PRIMARY KEY,
    display_name VARCHAR(128) NOT NULL,
    bundle_version VARCHAR(32) NOT NULL DEFAULT '1.0.0',
    is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    params_json_schema JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Canonical Verified Problems & Scene Specs (Edition-Independent)
CREATE TABLE IF NOT EXISTS canonical_items (
    id VARCHAR(64) PRIMARY KEY,
    engine_type VARCHAR(64) NOT NULL REFERENCES scene_engines(engine_type),
    status VARCHAR(24) NOT NULL CHECK (status IN ('DRAFT', 'REVIEWED', 'PUBLISHED', 'ROLLED_BACK')),
    version_no INT NOT NULL DEFAULT 1,
    title VARCHAR(256) NOT NULL,
    normalized_stem TEXT NOT NULL,
    problem_params JSONB NOT NULL,
    solved_truth JSONB NOT NULL,
    scene_spec JSONB NOT NULL,
    slice_asset_url TEXT,
    -- DINOv2 / CLIP 768-dim visual fingerprint for <200ms textbook scan exact hit
    image_embedding vector(768),
    license_verified BOOLEAN NOT NULL DEFAULT FALSE,
    reviewer_id VARCHAR(64),
    published_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_canonical_items_embedding
    ON canonical_items USING hnsw (image_embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS idx_canonical_items_fts
    ON canonical_items USING gin (to_tsvector('simple', normalized_stem));

-- 3. Multi-Edition Textbook Directory & Page Anchor Mapping
-- Solves 2022 New Curriculum (2024~2026) vs 2013 Edition cross-grade shifts & multi-publisher reuse
CREATE TABLE IF NOT EXISTS textbook_mappings (
    id BIGSERIAL PRIMARY KEY,
    publisher VARCHAR(64) NOT NULL,          -- e.g. '北师大版', '人教版', '苏教版'
    edition_label VARCHAR(64) NOT NULL,      -- e.g. '2026秋新课标版', '2013审定版'
    grade SMALLINT NOT NULL CHECK (grade BETWEEN 1 AND 6),
    semester VARCHAR(16) NOT NULL CHECK (semester IN ('上册', '下册')),
    unit_no SMALLINT NOT NULL,
    unit_title VARCHAR(128) NOT NULL,
    lesson_title VARCHAR(128) NOT NULL,
    print_page SMALLINT NOT NULL,
    pdf_page SMALLINT,
    item_role VARCHAR(32) NOT NULL,          -- '问题串' | '试一试' | '练一练' | '复习题'
    item_number VARCHAR(32),
    crop_bbox JSONB,                         -- [x, y, w, h] normalized
    canonical_item_id VARCHAR(64) NOT NULL REFERENCES canonical_items(id),
    UNIQUE (publisher, edition_label, grade, semester, print_page, item_role, item_number)
);

-- 4. Short-Lived Homework Scan Sessions (Isolated from Shared Question Bank)
CREATE TABLE IF NOT EXISTS scan_sessions (
    session_id UUID PRIMARY KEY,
    client_seq_id INT NOT NULL,              -- Prevents stale slow responses overwriting newer scans
    temp_crop_object_key TEXT,               -- Auto-expired via OSS lifecycle policy (e.g. 24h)
    matched_canonical_id VARCHAR(64) REFERENCES canonical_items(id),
    route_path VARCHAR(32) NOT NULL,         -- 'EXACT_HIT' | 'VLM_SOLVED' | 'NEED_CONFIRM' | 'OUT_OF_SCOPE'
    vlm_provider VARCHAR(32),                -- 'bailian_qwen_vl' | 'volc_doubao_vision'
    input_tokens INT DEFAULT 0,
    output_tokens INT DEFAULT 0,
    extracted_json JSONB,
    low_confidence_fields JSONB,
    submit_to_first_frame_ms INT,
    three_ready_ms INT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
