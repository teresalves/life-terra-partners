import type { Env } from "./index";

/** A company as a source reports it. Only the fields a source provides are set. */
export interface SourceCompany {
  legal_id: string; // required: the key used to match existing companies
  name: string;
  country: string;
  website_domain?: string;
  revenue_amount?: number;
  revenue_currency?: string;
  revenue_year?: number;
  revenue_is_estimate?: 0 | 1;
  revenue_eur?: number;
  fiscal_year_end_month?: number; // 1-12
  is_bcorp?: 0 | 1;
  bcorp_since?: string;
  has_esrs_report?: 0 | 1;
  esrs_report_year?: number;
  esrs_report_url?: string;
  /** CIIU / ISIC Rev.4 division or class codes (map NACE to CIIU before returning) */
  industry_codes?: string[];
  source_name?: string;
  source_url?: string;
}

export interface Collector {
  name: string;
  collect(env: Env): Promise<SourceCompany[]>;
}

/**
 * B Lab's public B Corp directory / dataset.
 * TODO: download the latest dataset, filter to target countries, map industry to CIIU,
 * and return { legal_id, name, country, website_domain, is_bcorp: 1, bcorp_since }.
 */
const bcorpCollector: Collector = {
  name: "bcorp",
  async collect() {
    return [];
  },
};

/**
 * ESRS sustainability statements from ESEF/XBRL filings (e.g. filings.xbrl.org).
 * TODO: query filings for the latest reporting year, keep those containing ESRS-tagged
 * sustainability statements, and return { legal_id (LEI), name, country, has_esrs_report: 1,
 * esrs_report_year, esrs_report_url }.
 */
const esrsCollector: Collector = {
  name: "esrs",
  async collect() {
    return [];
  },
};

/**
 * Business registries / data provider: company list, revenue and NACE codes.
 * TODO: depends on the countries in scope and the provider chosen.
 */
const registryCollector: Collector = {
  name: "registry",
  async collect() {
    return [];
  },
};

export const COLLECTORS: Collector[] = [registryCollector, bcorpCollector, esrsCollector];

const UPSERT_COLUMNS = [
  "name",
  "country",
  "website_domain",
  "revenue_amount",
  "revenue_currency",
  "revenue_year",
  "revenue_is_estimate",
  "revenue_eur",
  "fiscal_year_end_month",
  "is_bcorp",
  "bcorp_since",
  "has_esrs_report",
  "esrs_report_year",
  "esrs_report_url",
] as const;

/**
 * Insert new companies or update existing ones (matched on legal_id).
 * Companies added manually on the website are never overwritten.
 * Only the columns a source actually provided are written, so the B Corp source
 * never wipes revenue that the registry source set, and vice versa.
 */
export async function upsertCompanies(db: D1Database, rows: SourceCompany[]): Promise<number> {
  const statements: D1PreparedStatement[] = [];

  for (const row of rows) {
    const cols = UPSERT_COLUMNS.filter((c) => row[c] !== undefined);
    const all = ["legal_id", ...cols];
    statements.push(
      db
        .prepare(
          `INSERT INTO companies (${all.join(", ")}) VALUES (${all.map(() => "?").join(", ")})
           ON CONFLICT (legal_id) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(", ")}
           WHERE companies.origin = 'crawler'`, // never overwrite companies added by hand
        )
        .bind(row.legal_id, ...cols.map((c) => row[c])),
    );

    // The first code is the company's primary industry
    (row.industry_codes ?? []).forEach((code, i) => {
      statements.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO company_industries (company_id, industry_code, is_primary)
             SELECT id, ?, ? FROM companies WHERE legal_id = ? AND EXISTS (SELECT 1 FROM industries WHERE code = ?)`,
          )
          .bind(code, i === 0 ? 1 : 0, row.legal_id, code),
      );
    });

    if (row.source_name) {
      for (const field of cols) {
        statements.push(
          db
            .prepare(
              `INSERT INTO field_sources (company_id, field, source, source_url, fetched_at)
               SELECT id, ?, ?, ?, datetime('now') FROM companies WHERE legal_id = ?
               ON CONFLICT (company_id, field) DO UPDATE SET source = excluded.source,
                 source_url = excluded.source_url, fetched_at = excluded.fetched_at`,
            )
            .bind(field, row.source_name, row.source_url ?? null, row.legal_id),
        );
      }
    }
  }

  // D1 batches run as one transaction; keep them a reasonable size
  for (let i = 0; i < statements.length; i += 200) {
    await db.batch(statements.slice(i, i + 200));
  }
  return rows.length;
}
