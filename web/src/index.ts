import { createCompany, deleteManualCompany } from "./manual";
import { checkCredentials, clearCookie, currentUser, sessionCookie, type AuthEnv } from "./auth";

export interface Env extends AuthEnv {
  DB: D1Database;
  ASSETS: Fetcher;
}

// Reachable without logging in: the login page and what it needs to render
const PUBLIC_PATHS = /^\/(login|login\.html|login\.js|styles\.css|fonts\/[\w.-]+|img\/[\w.-]+)$/;

const PAGE_SIZE_MAX = 100;
const CSV_ROW_LIMIT = 5000;

const SORTS: Record<string, string> = {
  revenue_desc: "c.revenue_eur IS NULL, c.revenue_eur DESC, c.name",
  revenue_asc: "c.revenue_eur IS NULL, c.revenue_eur ASC, c.name",
  name: "c.name COLLATE NOCASE",
};

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;
    const secure = url.protocol === "https:";

    try {
      // Mutating requests must come from this site (CSRF protection on top of SameSite cookies)
      if (method !== "GET" && method !== "HEAD" && req.headers.get("Origin") !== url.origin) {
        return json({ error: "Bad origin" }, 403);
      }

      if (path === "/api/login" && method === "POST") return await login(req, env, secure);
      if (path === "/api/logout" && method === "POST") return json({ ok: true }, 200, { "Set-Cookie": clearCookie(secure) });
      if (PUBLIC_PATHS.test(path)) return env.ASSETS.fetch(req);

      const user = await currentUser(env, req);
      if (!user) {
        if (path.startsWith("/api/")) return json({ error: "Not logged in" }, 401);
        const next = encodeURIComponent(path + url.search);
        return Response.redirect(`${url.origin}/login?next=${next}`, 302);
      }

      if (!path.startsWith("/api/")) return env.ASSETS.fetch(req);

      if (method === "GET") {
        if (path === "/api/session") return json({ user });
        if (path === "/api/industries") return await listIndustries(env);
        if (path === "/api/meta") return await meta(env);
        if (path === "/api/stats") return await stats(env);
        if (path === "/api/companies") return await searchCompanies(url.searchParams, env, user);
        if (path === "/api/companies.csv") return await exportCsv(url.searchParams, env, user);
        if (path === "/api/approaches") return await listApproaches(env, user);
        const m = path.match(/^\/api\/companies\/(\d+)$/);
        if (m) return await getCompany(Number(m[1]), env, user);
      }

      const a = path.match(/^\/api\/companies\/(\d+)\/approach$/);
      if (a && method === "PUT") return await markApproached(req, Number(a[1]), env, user);
      if (a && method === "DELETE") return await unmarkApproached(Number(a[1]), env, user);

      if (path === "/api/companies" && method === "POST") return await createCompany(req, env.DB, user);
      const d = path.match(/^\/api\/companies\/(\d+)$/);
      if (d && method === "DELETE") return await deleteManualCompany(Number(d[1]), env.DB);

      return json({ error: "Not found" }, 404);
    } catch (err) {
      console.error(err);
      return json({ error: "Internal error" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;

// ---------- Auth ----------

async function login(req: Request, env: Env, secure: boolean): Promise<Response> {
  const body = (await req.json().catch(() => null)) as { username?: unknown; password?: unknown } | null;
  const username = typeof body?.username === "string" ? body.username.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!(await checkCredentials(env, username, password))) {
    return json({ error: "Wrong username or password" }, 401);
  }
  return json({ user: username }, 200, { "Set-Cookie": await sessionCookie(env, username, secure) });
}

// ---------- Outreach ("approached" companies, per user) ----------

async function listApproaches(env: Env, user: string): Promise<Response> {
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.name, c.country, c.website_domain, c.email, c.phone, c.revenue_eur, c.revenue_is_estimate,
            c.is_bcorp, c.has_esrs_report, c.sustainability_officer_status,
            ${PRIMARY_INDUSTRY_SQL} AS industry,
            (SELECT k.name || COALESCE(' · ' || k.role, '') FROM company_contacts k WHERE k.company_id = c.id ORDER BY k.id LIMIT 1) AS officer,
            (SELECT k.email FROM company_contacts k WHERE k.company_id = c.id ORDER BY k.id LIMIT 1) AS officer_email,
            a.approached_at, a.note
     FROM approaches a JOIN companies c ON c.id = a.company_id
     WHERE a.username = ?
     ORDER BY a.approached_at DESC`,
  )
    .bind(user)
    .all();
  return json(results);
}

async function markApproached(req: Request, id: number, env: Env, user: string): Promise<Response> {
  const body = (await req.json().catch(() => ({}))) as { note?: unknown };
  const note = typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 1000) : null;
  const row = await env.DB.prepare(
    `INSERT INTO approaches (username, company_id, note)
     SELECT ?, id, ? FROM companies WHERE id = ?
     ON CONFLICT (username, company_id) DO UPDATE SET note = excluded.note
     RETURNING approached_at, note`,
  )
    .bind(user, note, id)
    .first();
  return row ? json(row) : json({ error: "Not found" }, 404);
}

async function unmarkApproached(id: number, env: Env, user: string): Promise<Response> {
  await env.DB.prepare("DELETE FROM approaches WHERE username = ? AND company_id = ?").bind(user, id).run();
  return json({ ok: true });
}

// ---------- Filters (deterministic: every value is bound, never interpolated) ----------

interface Filters {
  where: string;
  args: unknown[];
}

function buildFilters(p: URLSearchParams, user: string): Filters {
  const where: string[] = [];
  const args: unknown[] = [];

  if (p.get("hideApproached") === "true") {
    where.push("c.id NOT IN (SELECT company_id FROM approaches WHERE username = ?)");
    args.push(user);
  }

  const num = (key: string): number | null => {
    const v = p.get(key);
    if (v === null || v.trim() === "") return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };

  const min = num("minRevenue");
  const max = num("maxRevenue");
  if (min !== null) {
    where.push("c.revenue_eur >= ?");
    args.push(min);
  }
  if (max !== null) {
    where.push("c.revenue_eur < ?");
    args.push(max);
  }
  if ((min !== null || max !== null) && p.get("includeEstimates") === "false") {
    where.push("c.revenue_is_estimate = 0");
  }

  const yesNo = (key: string, column: string) => {
    const v = p.get(key);
    if (v === "yes" || v === "no") {
      where.push(`${column} = ?`);
      args.push(v === "yes" ? 1 : 0);
    }
  };
  yesNo("bcorp", "c.is_bcorp");
  yesNo("esrs", "c.has_esrs_report");

  // Sustainability initiatives: any / tree planting specifically / none found
  const initiatives = p.get("initiatives");
  if (initiatives === "any") where.push("EXISTS (SELECT 1 FROM company_initiatives x WHERE x.company_id = c.id)");
  else if (initiatives === "tree") where.push("EXISTS (SELECT 1 FROM company_initiatives x WHERE x.company_id = c.id AND x.category = 'tree_planting')");
  else if (initiatives === "none") where.push("NOT EXISTS (SELECT 1 FROM company_initiatives x WHERE x.company_id = c.id)");

  // Industry: a section letter (A-U) matches every division/class under it;
  // a numeric code matches itself and everything below it (prefix match).
  // Fiscal year end: a month (1-12), "next3" = ends this month or in the next two, or "unknown"
  const fy = p.get("fy");
  if (fy && /^(1[0-2]|[1-9])$/.test(fy)) {
    where.push("c.fiscal_year_end_month = ?");
    args.push(Number(fy));
  } else if (fy === "next3") {
    const now = new Date().getUTCMonth(); // 0-11
    const months = [0, 1, 2].map((k) => ((now + k) % 12) + 1);
    where.push("c.fiscal_year_end_month IN (?, ?, ?)");
    args.push(...months);
  } else if (fy === "unknown") {
    where.push("c.fiscal_year_end_month IS NULL");
  }

  const industry = p.get("industry");
  if (industry && /^[A-U]$/.test(industry)) {
    where.push(
      "c.id IN (SELECT ci.company_id FROM company_industries ci JOIN industries i ON i.code = ci.industry_code WHERE i.section = ?)",
    );
    args.push(industry);
  } else if (industry && /^\d{2,4}$/.test(industry)) {
    where.push("c.id IN (SELECT company_id FROM company_industries WHERE industry_code LIKE ?)");
    args.push(`${industry}%`);
  }

  return { where: where.length ? `WHERE ${where.join(" AND ")}` : "", args };
}

const PRIMARY_INDUSTRY_SQL = `(SELECT i.code || ' · ' || i.name FROM company_industries ci
   JOIN industries i ON i.code = ci.industry_code
   WHERE ci.company_id = c.id ORDER BY ci.is_primary DESC, ci.industry_code LIMIT 1)`;

const INITIATIVE_COUNT_SQL = `(SELECT COUNT(*) FROM company_initiatives x WHERE x.company_id = c.id)`;
const TREE_PLANTING_SQL = `EXISTS (SELECT 1 FROM company_initiatives x WHERE x.company_id = c.id AND x.category = 'tree_planting')`;

// ---------- Handlers ----------

async function searchCompanies(p: URLSearchParams, env: Env, user: string): Promise<Response> {
  const { where, args } = buildFilters(p, user);
  const pageSize = Math.min(PAGE_SIZE_MAX, Math.max(1, Number(p.get("pageSize")) || 25));
  const page = Math.max(0, Math.floor(Number(p.get("page")) || 0));
  const order = SORTS[p.get("sort") ?? ""] ?? SORTS.revenue_desc;

  const [count, rows] = await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(*) AS n FROM companies c ${where}`).bind(...args),
    env.DB.prepare(
      `SELECT c.id, c.name, c.country, c.website_domain, c.revenue_eur, c.revenue_year,
              c.fiscal_year_end_month, c.revenue_is_estimate, c.origin, c.is_bcorp, c.has_esrs_report, c.esrs_report_year,
              c.sustainability_officer_status, ${PRIMARY_INDUSTRY_SQL} AS industry,
              ${INITIATIVE_COUNT_SQL} AS initiative_count,
              ${TREE_PLANTING_SQL} AS has_tree_planting,
              (SELECT a.approached_at FROM approaches a WHERE a.username = ? AND a.company_id = c.id) AS approached_at
       FROM companies c ${where}
       ORDER BY ${order}
       LIMIT ? OFFSET ?`,
    ).bind(user, ...args, pageSize, page * pageSize),
  ]);

  const total = (count.results[0] as { n: number }).n;
  return json({ total, page, pageSize, results: rows.results });
}

async function getCompany(id: number, env: Env, user: string): Promise<Response> {
  const [company, contacts, social, industries, sources, approach, initiatives] = await env.DB.batch([
    env.DB.prepare("SELECT * FROM companies WHERE id = ?").bind(id),
    env.DB.prepare(
      "SELECT name, role, email, phone, linkedin_url, source_url, collected_at FROM company_contacts WHERE company_id = ? ORDER BY id",
    ).bind(id),
    env.DB.prepare("SELECT platform, url FROM company_social WHERE company_id = ? ORDER BY platform").bind(id),
    env.DB.prepare(
      `SELECT i.code, i.level, i.name, s.name AS section_name, i.section, ci.is_primary
       FROM company_industries ci
       JOIN industries i ON i.code = ci.industry_code
       JOIN industries s ON s.code = i.section
       WHERE ci.company_id = ? ORDER BY ci.is_primary DESC, i.code`,
    ).bind(id),
    env.DB.prepare("SELECT field, source, source_url, fetched_at FROM field_sources WHERE company_id = ? ORDER BY field").bind(id),
    env.DB.prepare("SELECT approached_at, note FROM approaches WHERE username = ? AND company_id = ?").bind(user, id),
    env.DB.prepare(
      `SELECT category, title, description, partner, year, source_url, quote FROM company_initiatives
       WHERE company_id = ? ORDER BY category = 'tree_planting' DESC, year DESC, id`,
    ).bind(id),
  ]);

  if (!company.results.length) return json({ error: "Not found" }, 404);
  return json({
    ...(company.results[0] as Record<string, unknown>),
    contacts: contacts.results,
    social: social.results,
    industries: industries.results,
    sources: sources.results,
    approach: approach.results[0] ?? null,
    initiatives: initiatives.results,
  });
}

async function listIndustries(env: Env): Promise<Response> {
  const { results } = await env.DB.prepare(
    `SELECT i.code, i.level, i.parent_code, i.section, i.name,
            (SELECT COUNT(DISTINCT ci.company_id) FROM company_industries ci
               JOIN industries x ON x.code = ci.industry_code
              WHERE (i.level = 'section' AND x.section = i.code)
                 OR (i.level <> 'section' AND ci.industry_code LIKE i.code || '%')) AS company_count
     FROM industries i
     WHERE i.level IN ('section', 'division')
     ORDER BY i.section, CASE i.level WHEN 'section' THEN 0 ELSE 1 END, i.code`,
  ).all();
  return json(results, 200, { "Cache-Control": "public, max-age=300" });
}

async function meta(env: Env): Promise<Response> {
  const [counts, run] = await env.DB.batch([
    env.DB.prepare("SELECT COUNT(*) AS companies, MAX(last_refreshed_at) AS last_refreshed_at FROM companies"),
    env.DB.prepare("SELECT started_at, finished_at, status FROM job_runs ORDER BY id DESC LIMIT 1"),
  ]);
  return json({ ...(counts.results[0] as object), last_job_run: run.results[0] ?? null });
}

// Same bands as the search page's revenue filter (min inclusive, max exclusive)
const REVENUE_BANDS: { key: string; label: string; min: number | null; max: number | null }[] = [
  { key: "lt1", label: "Under €1M", min: null, max: 1e6 },
  { key: "1to2", label: "€1M – €2M", min: 1e6, max: 2e6 },
  { key: "2to10", label: "€2M – €10M", min: 2e6, max: 1e7 },
  { key: "10to50", label: "€10M – €50M", min: 1e7, max: 5e7 },
  { key: "50to400", label: "€50M – €400M", min: 5e7, max: 4e8 },
  { key: "gt400", label: "€400M and more", min: 4e8, max: null },
];

async function stats(env: Env): Promise<Response> {
  const bandSql = REVENUE_BANDS.map((b, i) => {
    const conds = [b.min !== null ? `revenue_eur >= ${b.min}` : null, b.max !== null ? `revenue_eur < ${b.max}` : null].filter(Boolean);
    return `IFNULL(SUM(${conds.join(" AND ")}), 0) AS band_${i}`;
  }).join(",\n");

  const [totals, sections, inits] = await env.DB.batch([
    env.DB.prepare(
      `SELECT COUNT(*) AS total,
              COUNT(DISTINCT country) AS countries,
              ${bandSql},
              IFNULL(SUM(revenue_eur IS NULL), 0) AS band_unknown,
              IFNULL(SUM(is_bcorp = 1), 0) AS bcorp_yes,
              IFNULL(SUM(has_esrs_report = 1), 0) AS esrs_yes,
              IFNULL(SUM(sustainability_officer_status = 'found'), 0) AS officer_found,
              MAX(last_refreshed_at) AS last_refreshed_at
       FROM companies`,
    ),
    // Counted the same way as the industry filter: a company appears under every section it is listed in
    env.DB.prepare(
      `SELECT s.code, s.name, COUNT(DISTINCT ci.company_id) AS count
       FROM industries s
       LEFT JOIN industries i ON i.section = s.code
       LEFT JOIN company_industries ci ON ci.industry_code = i.code
       WHERE s.level = 'section'
       GROUP BY s.code, s.name
       ORDER BY count DESC, s.code`,
    ),
    env.DB.prepare(
      `SELECT COUNT(DISTINCT company_id) AS any_initiative,
              COUNT(DISTINCT CASE WHEN category = 'tree_planting' THEN company_id END) AS tree_planting
       FROM company_initiatives`,
    ),
  ]);

  const t = totals.results[0] as Record<string, number | string | null>;
  const total = Number(t.total);
  return json({
    total,
    countries: Number(t.countries),
    last_refreshed_at: t.last_refreshed_at,
    revenue: [
      ...REVENUE_BANDS.map((b, i) => ({ key: b.key, label: b.label, count: Number(t[`band_${i}`]) })),
      { key: "unknown", label: "Unknown", count: Number(t.band_unknown) },
    ],
    bcorp: { yes: Number(t.bcorp_yes), no: total - Number(t.bcorp_yes) },
    esrs: { yes: Number(t.esrs_yes), no: total - Number(t.esrs_yes) },
    officer_found: Number(t.officer_found),
    industries: sections.results,
    initiatives: (() => {
      const r = inits.results[0] as { any_initiative: number; tree_planting: number };
      return {
        tree_planting: r.tree_planting,
        other_only: r.any_initiative - r.tree_planting,
        none: total - r.any_initiative,
      };
    })(),
  });
}

async function exportCsv(p: URLSearchParams, env: Env, user: string): Promise<Response> {
  const { where, args } = buildFilters(p, user);
  const order = SORTS[p.get("sort") ?? ""] ?? SORTS.revenue_desc;
  const { results } = await env.DB.prepare(
    `SELECT c.name, c.country, c.website_domain AS website, c.email, c.phone, c.description,
            c.revenue_eur, c.revenue_year, c.revenue_is_estimate, c.fiscal_year_end_month, c.is_bcorp, c.has_esrs_report,
            c.esrs_report_year, ${PRIMARY_INDUSTRY_SQL} AS industry,
            c.sustainability_officer_status,
            ${TREE_PLANTING_SQL} AS has_tree_planting,
            (SELECT GROUP_CONCAT(x.title || COALESCE(' (' || x.year || ')', ''), '; ')
               FROM company_initiatives x WHERE x.company_id = c.id) AS sustainability_initiatives,
            (SELECT GROUP_CONCAT(k.name || ' (' || COALESCE(k.role, '') || ') ' || COALESCE(k.email, ''), '; ')
               FROM company_contacts k WHERE k.company_id = c.id) AS sustainability_contacts
     FROM companies c ${where}
     ORDER BY ${order}
     LIMIT ?`,
  )
    .bind(...args, CSV_ROW_LIMIT)
    .all<Record<string, unknown>>();

  const columns = results.length ? Object.keys(results[0]) : ["name"];
  const lines = [columns.join(","), ...results.map((r) => columns.map((k) => csvCell(r[k])).join(","))];
  return new Response(lines.join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="partner-finder.csv"',
    },
  });
}

// ---------- Helpers ----------

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  // Stop spreadsheet apps from treating scraped text as a formula
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers });
}
