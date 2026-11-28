-- Partner Finder schema (Cloudflare D1 / SQLite)

CREATE TABLE companies (
  id                            INTEGER PRIMARY KEY,
  name                          TEXT NOT NULL,
  legal_id                      TEXT UNIQUE,            -- VAT or registry number
  country                       TEXT NOT NULL,          -- ISO 3166-1 alpha-2
  website_domain                TEXT UNIQUE,
  description                   TEXT,
  email                         TEXT,
  phone                         TEXT,
  revenue_amount                REAL,                   -- in revenue_currency
  revenue_currency              TEXT,
  revenue_year                  INTEGER,
  revenue_is_estimate           INTEGER NOT NULL DEFAULT 0,
  revenue_eur                   REAL,                   -- normalised, used for filtering
  is_bcorp                      INTEGER NOT NULL DEFAULT 0,
  bcorp_since                   TEXT,
  has_esrs_report               INTEGER NOT NULL DEFAULT 0,
  esrs_report_year              INTEGER,
  esrs_report_url               TEXT,
  sustainability_officer_status TEXT NOT NULL DEFAULT 'not_checked'
    CHECK (sustainability_officer_status IN ('found', 'searched_not_found', 'not_checked')),
  officer_checked_at            TEXT,
  last_refreshed_at             TEXT,
  created_at                    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_companies_revenue ON companies (revenue_eur);
CREATE INDEX idx_companies_bcorp   ON companies (is_bcorp);
CREATE INDEX idx_companies_esrs    ON companies (has_esrs_report);
CREATE INDEX idx_companies_stale   ON companies (last_refreshed_at);

CREATE TABLE company_social (
  company_id INTEGER NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  platform   TEXT NOT NULL,   -- linkedin | instagram | facebook | x | youtube | tiktok
  url        TEXT NOT NULL,
  PRIMARY KEY (company_id, platform)
);

-- Sustainability officer / ESG contacts
CREATE TABLE company_contacts (
  id           INTEGER PRIMARY KEY,
  company_id   INTEGER NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  role         TEXT,
  email        TEXT,
  phone        TEXT,
  linkedin_url TEXT,
  source_url   TEXT,
  collected_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_contacts_company ON company_contacts (company_id);

-- CIIU / ISIC Rev.4 hierarchy: section (A-U) > division (2 digits) > group (3) > class (4)
CREATE TABLE industries (
  code        TEXT PRIMARY KEY,
  level       TEXT NOT NULL CHECK (level IN ('section', 'division', 'group', 'class')),
  parent_code TEXT REFERENCES industries (code),
  section     TEXT NOT NULL,
  name        TEXT NOT NULL
);
CREATE INDEX idx_industries_section ON industries (section);

CREATE TABLE company_industries (
  company_id    INTEGER NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  industry_code TEXT NOT NULL REFERENCES industries (code),
  is_primary    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (company_id, industry_code)
);
CREATE INDEX idx_company_industries_code ON company_industries (industry_code);

-- Where each value came from (data quality + GDPR requests)
CREATE TABLE field_sources (
  company_id INTEGER NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  field      TEXT NOT NULL,
  source     TEXT NOT NULL,
  source_url TEXT,
  fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (company_id, field)
);

CREATE TABLE job_runs (
  id          INTEGER PRIMARY KEY,
  workflow_id TEXT,
  started_at  TEXT NOT NULL,
  finished_at TEXT,
  status      TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
  stats       TEXT,   -- JSON
  errors      TEXT    -- JSON
);
