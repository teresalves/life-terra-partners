-- Companies can be added by hand from the website, not only by the crawler.
ALTER TABLE companies ADD COLUMN origin TEXT NOT NULL DEFAULT 'crawler' CHECK (origin IN ('crawler', 'manual'));
ALTER TABLE companies ADD COLUMN created_by TEXT;
CREATE INDEX idx_companies_name_country ON companies (lower(name), country);
