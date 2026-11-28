-- Companies a user has already reached out to
CREATE TABLE approaches (
  username      TEXT NOT NULL,
  company_id    INTEGER NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  approached_at TEXT NOT NULL DEFAULT (datetime('now')),
  note          TEXT,
  PRIMARY KEY (username, company_id)
);
CREATE INDEX idx_approaches_company ON approaches (company_id);
