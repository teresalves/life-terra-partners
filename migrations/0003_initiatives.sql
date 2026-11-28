-- Sustainability initiatives a company has publicly done (tree planting, climate targets, partnerships, ...)
CREATE TABLE company_initiatives (
  id          INTEGER PRIMARY KEY,
  company_id  INTEGER NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  category    TEXT NOT NULL CHECK (category IN (
                'tree_planting', 'biodiversity', 'climate_target', 'renewable_energy',
                'circular_economy', 'community', 'other')),
  title       TEXT NOT NULL,
  description TEXT,
  partner     TEXT,          -- nonprofit or organisation involved, if any
  year        INTEGER,
  source_url  TEXT,          -- page showing the initiative ("see example")
  quote       TEXT,          -- sentence the value was extracted from (for AI-extracted rows)
  found_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_initiatives_company ON company_initiatives (company_id);
CREATE INDEX idx_initiatives_category ON company_initiatives (category, company_id);
