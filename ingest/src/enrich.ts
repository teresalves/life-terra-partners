import type { Env } from "./index";

const SOCIAL_HOSTS: Record<string, string> = {
  "linkedin.com": "linkedin",
  "instagram.com": "instagram",
  "facebook.com": "facebook",
  "x.com": "x",
  "twitter.com": "x",
  "youtube.com": "youtube",
  "tiktok.com": "tiktok",
};

interface PageFacts {
  description?: string;
  email?: string;
  phone?: string;
  social: Record<string, string>;
}

/**
 * Enrich one company from its own website: description, email, phone and social links.
 * Values already in the database are kept (scraped values only fill gaps).
 */
export async function enrichCompany(env: Env, companyId: number): Promise<void> {
  const company = await env.DB.prepare("SELECT id, website_domain FROM companies WHERE id = ?")
    .bind(companyId)
    .first<{ id: number; website_domain: string | null }>();
  if (!company) return;

  const domain = company.website_domain;
  // `.example` is reserved for dummy data: never fetch it
  if (!domain || domain.endsWith(".example") || !(await allowedByRobots(domain, env.USER_AGENT))) {
    await touch(env.DB, companyId);
    return;
  }

  const homeUrl = `https://${domain}/`;
  const res = await fetch(homeUrl, {
    headers: { "User-Agent": env.USER_AGENT, Accept: "text/html" },
    redirect: "follow",
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok || !(res.headers.get("Content-Type") ?? "").includes("text/html")) {
    await touch(env.DB, companyId);
    return;
  }

  const facts = await extractFacts(res);
  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `UPDATE companies SET
         description = COALESCE(description, ?),
         email = COALESCE(email, ?),
         phone = COALESCE(phone, ?),
         last_refreshed_at = datetime('now')
       WHERE id = ?`,
    ).bind(facts.description ?? null, facts.email ?? null, facts.phone ?? null, companyId),
  ];

  for (const [platform, url] of Object.entries(facts.social)) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO company_social (company_id, platform, url) VALUES (?, ?, ?)
         ON CONFLICT (company_id, platform) DO UPDATE SET url = excluded.url`,
      ).bind(companyId, platform, url),
    );
  }

  for (const field of ["description", "email", "phone"] as const) {
    if (!facts[field]) continue;
    statements.push(
      env.DB.prepare(
        `INSERT INTO field_sources (company_id, field, source, source_url, fetched_at)
         VALUES (?, ?, 'company website', ?, datetime('now'))
         ON CONFLICT (company_id, field) DO NOTHING`,
      ).bind(companyId, field, homeUrl),
    );
  }

  await env.DB.batch(statements);

  // TODO: sustainability officer lookup (company website team/sustainability pages, the
  // sustainability report, or a contact-data provider). Set sustainability_officer_status to
  // 'found' or 'searched_not_found' and officer_checked_at once a real search has run.
}

async function extractFacts(res: Response): Promise<PageFacts> {
  const facts: PageFacts = { social: {} };

  const rewriter = new HTMLRewriter()
    .on('meta[name="description"], meta[property="og:description"]', {
      element(el) {
        const content = el.getAttribute("content")?.trim();
        if (content && !facts.description) facts.description = content.slice(0, 500);
      },
    })
    .on("a[href]", {
      element(el) {
        const href = el.getAttribute("href")?.trim() ?? "";
        if (href.startsWith("mailto:") && !facts.email) {
          const email = decodeURIComponent(href.slice(7).split("?")[0]).trim();
          if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) facts.email = email;
        } else if (href.startsWith("tel:") && !facts.phone) {
          const phone = href.slice(4).replace(/[^\d+\s()-]/g, "").trim();
          if (phone.replace(/\D/g, "").length >= 7) facts.phone = phone;
        } else if (/^https?:\/\//.test(href)) {
          try {
            const host = new URL(href).hostname.replace(/^www\./, "");
            const platform = SOCIAL_HOSTS[host];
            if (platform && !facts.social[platform]) facts.social[platform] = href;
          } catch {
            /* ignore malformed links */
          }
        }
      },
    });

  // Drive the rewriter; the body itself is discarded
  await rewriter.transform(res).arrayBuffer();
  return facts;
}

/** Minimal robots.txt check: skips sites that disallow everything for all user agents. */
async function allowedByRobots(domain: string, userAgent: string): Promise<boolean> {
  try {
    const res = await fetch(`https://${domain}/robots.txt`, {
      headers: { "User-Agent": userAgent },
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return true;
    let appliesToUs = false;
    for (const raw of (await res.text()).split("\n")) {
      const line = raw.split("#")[0].trim();
      const idx = line.indexOf(":");
      if (idx < 0) continue;
      const key = line.slice(0, idx).trim().toLowerCase();
      const value = line.slice(idx + 1).trim();
      if (key === "user-agent") appliesToUs = value === "*";
      else if (appliesToUs && key === "disallow" && value === "/") return false;
    }
    return true;
  } catch {
    return true;
  }
}

async function touch(db: D1Database, companyId: number) {
  await db.prepare("UPDATE companies SET last_refreshed_at = datetime('now') WHERE id = ?").bind(companyId).run();
}
