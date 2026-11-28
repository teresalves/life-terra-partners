// Companies added by hand from the website.

interface ManualCompany {
  name: string;
  country: string;
  website: string | null;
  email: string | null;
  phone: string | null;
  description: string | null;
  legal_id: string | null;
  revenue_eur: number | null;
  revenue_year: number | null;
  revenue_is_estimate: 0 | 1;
  fiscal_year_end_month: number | null;
  is_bcorp: 0 | 1;
  bcorp_since: string | null;
  has_esrs_report: 0 | 1;
  esrs_report_year: number | null;
  esrs_report_url: string | null;
  industry: string | null;
  social: Record<string, string>;
  officer: { name: string; role: string | null; email: string | null; phone: string | null; linkedin_url: string | null } | null;
  officer_status: "found" | "searched_not_found" | "not_checked";
}

const COUNTRIES = new Set(
  "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE GB NO CH IS".split(" "),
);
const SOCIAL_PLATFORMS = ["linkedin", "instagram", "facebook", "x", "youtube", "tiktok"];
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

class Invalid extends Error {}

function str(v: unknown, field: string, max: number, required = false): string | null {
  if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) {
    if (required) throw new Invalid(`${field} is required`);
    return null;
  }
  if (typeof v !== "string") throw new Invalid(`${field} must be text`);
  const s = v.trim();
  if (s.length > max) throw new Invalid(`${field} is too long (max ${max} characters)`);
  return s;
}

function num(v: unknown, field: string, min: number, max: number): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new Invalid(`${field} must be between ${min} and ${max}`);
  return n;
}

function url(v: unknown, field: string): string | null {
  const s = str(v, field, 500);
  if (!s) return null;
  const withScheme = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withScheme);
    if (!u.hostname.includes(".")) throw new Error();
    return u.toString();
  } catch {
    throw new Invalid(`${field} is not a valid web address`);
  }
}

function email(v: unknown, field: string): string | null {
  const s = str(v, field, 254);
  if (s && !EMAIL.test(s)) throw new Invalid(`${field} is not a valid email address`);
  return s;
}

/** "https://www.example.com/about" -> "example.com" */
export function domainOf(website: string | null): string | null {
  if (!website) return null;
  return new URL(website).hostname.toLowerCase().replace(/^www\./, "");
}

function parse(body: Record<string, unknown>): ManualCompany {
  const country = str(body.country, "Country", 2, true)!.toUpperCase();
  if (!COUNTRIES.has(country)) throw new Invalid("Country is not in the list");

  const revenueM = num(body.revenue_m, "Revenue", 0, 10_000_000);
  const isBcorp = body.is_bcorp === true || body.is_bcorp === "yes" ? 1 : 0;
  const hasEsrs = body.has_esrs_report === true || body.has_esrs_report === "yes" ? 1 : 0;
  const bcorpSince = str(body.bcorp_since, "B Corp since", 10);
  if (bcorpSince && !DATE.test(bcorpSince)) throw new Invalid("B Corp since must be a date");

  const social: Record<string, string> = {};
  const rawSocial = (body.social ?? {}) as Record<string, unknown>;
  for (const p of SOCIAL_PLATFORMS) {
    const u = url(rawSocial[p], `${p} link`);
    if (u) social[p] = u;
  }

  const o = (body.officer ?? {}) as Record<string, unknown>;
  const officerName = str(o.name, "Officer name", 200);
  const officer = officerName
    ? {
        name: officerName,
        role: str(o.role, "Officer role", 200),
        email: email(o.email, "Officer email"),
        phone: str(o.phone, "Officer phone", 50),
        linkedin_url: url(o.linkedin_url, "Officer LinkedIn"),
      }
    : null;
  const requestedStatus = body.officer_status === "searched_not_found" ? "searched_not_found" : "not_checked";

  const industry = str(body.industry, "Industry", 4);
  if (industry && !/^([A-U]|\d{2,4})$/.test(industry)) throw new Invalid("Industry code is not valid");

  return {
    name: str(body.name, "Name", 200, true)!,
    country,
    website: url(body.website, "Website"),
    email: email(body.email, "Email"),
    phone: str(body.phone, "Phone", 50),
    description: str(body.description, "Description", 1000),
    legal_id: str(body.legal_id, "Legal ID", 64),
    revenue_eur: revenueM === null ? null : Math.round(revenueM * 1e6),
    revenue_year: num(body.revenue_year, "Revenue year", 1990, 2100),
    revenue_is_estimate: body.revenue_is_estimate === true ? 1 : 0,
    fiscal_year_end_month: num(body.fiscal_year_end_month, "Fiscal year end month", 1, 12),
    is_bcorp: isBcorp,
    bcorp_since: isBcorp ? bcorpSince : null,
    has_esrs_report: hasEsrs,
    esrs_report_year: hasEsrs ? num(body.esrs_report_year, "ESRS report year", 2020, 2100) : null,
    esrs_report_url: hasEsrs ? url(body.esrs_report_url, "ESRS report link") : null,
    industry,
    social,
    officer,
    officer_status: officer ? "found" : requestedStatus,
  };
}

export async function createCompany(req: Request, db: D1Database, user: string): Promise<Response> {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ error: "Invalid request" }, { status: 400 });

  let c: ManualCompany;
  try {
    c = parse(body);
  } catch (e) {
    if (e instanceof Invalid) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }

  // Already in the database? Match on website domain, legal ID, or name + country.
  const domain = domainOf(c.website);
  const existing = await db
    .prepare(
      `SELECT id, name FROM companies
       WHERE (? IS NOT NULL AND website_domain = ?)
          OR (? IS NOT NULL AND legal_id = ?)
          OR (lower(name) = lower(?) AND country = ?)
       LIMIT 1`,
    )
    .bind(domain, domain, c.legal_id, c.legal_id, c.name, c.country)
    .first<{ id: number; name: string }>();
  if (existing) {
    return Response.json({ error: `${existing.name} is already in the database`, existing_id: existing.id }, { status: 409 });
  }

  if (c.industry && !(await db.prepare("SELECT 1 FROM industries WHERE code = ?").bind(c.industry).first())) {
    return Response.json({ error: "Industry code is not in the list" }, { status: 400 });
  }

  const row = await db
    .prepare(
      `INSERT INTO companies (name, legal_id, country, website_domain, description, email, phone,
         revenue_amount, revenue_currency, revenue_year, revenue_is_estimate, revenue_eur, fiscal_year_end_month,
         is_bcorp, bcorp_since, has_esrs_report, esrs_report_year, esrs_report_url,
         sustainability_officer_status, officer_checked_at, last_refreshed_at, origin, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), 'manual', ?)
       RETURNING id`,
    )
    .bind(
      c.name, c.legal_id, c.country, domain, c.description, c.email, c.phone,
      c.revenue_eur, c.revenue_eur === null ? null : "EUR", c.revenue_year, c.revenue_is_estimate, c.revenue_eur, c.fiscal_year_end_month,
      c.is_bcorp, c.bcorp_since, c.has_esrs_report, c.esrs_report_year, c.esrs_report_url,
      c.officer_status, c.officer_status === "not_checked" ? null : new Date().toISOString().slice(0, 19).replace("T", " "),
      user,
    )
    .first<{ id: number }>();
  const id = row!.id;

  const source = `Added manually by ${user}`;
  const stmts: D1PreparedStatement[] = [];
  if (c.industry) {
    stmts.push(db.prepare("INSERT INTO company_industries (company_id, industry_code, is_primary) VALUES (?, ?, 1)").bind(id, c.industry));
  }
  for (const [platform, link] of Object.entries(c.social)) {
    stmts.push(db.prepare("INSERT INTO company_social (company_id, platform, url) VALUES (?, ?, ?)").bind(id, platform, link));
  }
  if (c.officer) {
    stmts.push(
      db
        .prepare("INSERT INTO company_contacts (company_id, name, role, email, phone, linkedin_url) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(id, c.officer.name, c.officer.role, c.officer.email, c.officer.phone, c.officer.linkedin_url),
    );
  }
  const filled = [
    ["revenue", c.revenue_eur],
    ["is_bcorp", c.is_bcorp || null],
    ["has_esrs_report", c.has_esrs_report || null],
    ["sustainability_officer", c.officer],
    ["contact", c.email ?? c.phone],
  ] as const;
  for (const [field, value] of filled) {
    if (value !== null && value !== undefined) {
      stmts.push(db.prepare("INSERT INTO field_sources (company_id, field, source) VALUES (?, ?, ?)").bind(id, field, source));
    }
  }
  if (stmts.length) await db.batch(stmts);

  return Response.json({ id }, { status: 201 });
}

/** Only companies added by hand can be deleted from the website. */
export async function deleteManualCompany(id: number, db: D1Database): Promise<Response> {
  const row = await db.prepare("SELECT origin FROM companies WHERE id = ?").bind(id).first<{ origin: string }>();
  if (!row) return Response.json({ error: "Not found" }, { status: 404 });
  if (row.origin !== "manual") return Response.json({ error: "Only companies added manually can be deleted" }, { status: 403 });
  const children = ["approaches", "company_initiatives", "field_sources", "company_contacts", "company_social", "company_industries"];
  await db.batch([
    ...children.map((t) => db.prepare(`DELETE FROM ${t} WHERE company_id = ?`).bind(id)),
    db.prepare("DELETE FROM companies WHERE id = ? AND origin = 'manual'").bind(id),
  ]);
  return Response.json({ ok: true });
}
