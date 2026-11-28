# Partner Finder

Internal tool for Life Terra to find companies that could become donors or partners.
Filters are deterministic: revenue, B Corp, ESRS report and industry (CIIU / ISIC Rev.4).

## Layout

```
web/                 Worker 1: static frontend (public/) + JSON API (src/index.ts)
  wrangler.jsonc     bindings: ASSETS, DB
ingest/              Worker 2: cron → Workflow → Queue → enrich each company
  wrangler.jsonc     bindings: DB, INGEST_WORKFLOW, ENRICH_QUEUE (+ cron, vars)
  src/collectors.ts  data sources (B Corp, ESRS, registry): stubs to implement
  src/enrich.ts      scrapes a company's website for description, email, phone, socials
migrations/          D1 schema, shared by both Workers
seed/                dummy data generator (seed.sql is generated, not committed)
```

## Pages

- `/` overview: total companies, then a bar chart per filter. Clicking a bar opens the search with that filter applied.
- `/search` the filterable company list and company cards. "Hide companies I've approached" removes companies on your outreach list.
- `/me` My outreach: companies you've marked as approached, with a date and an editable note.
- `/login` everything else requires logging in.

## Login

One user, checked against Worker secrets: `ADMIN_USERNAME`, `ADMIN_PASSWORD`, plus `SESSION_SECRET` (random, signs the session cookie; sessions last 7 days).
Locally they live in `web/.dev.vars` (git-ignored). In production:

```bash
npx wrangler secret put ADMIN_USERNAME -c web/wrangler.jsonc
npx wrangler secret put ADMIN_PASSWORD -c web/wrangler.jsonc
openssl rand -hex 32 | npx wrangler secret put SESSION_SECRET -c web/wrangler.jsonc
```

## API (web Worker)

| Endpoint | Purpose |
| --- | --- |
| `GET /api/companies?minRevenue&maxRevenue&includeEstimates&bcorp&esrs&industry&sort&page&pageSize` | Search |
| `GET /api/companies/:id` | Company card: contacts, social links, industries, sources |
| `GET /api/companies.csv?…same filters…` | CSV export (max 5,000 rows) |
| `GET /api/industries` | CIIU sections and divisions with company counts |
| `GET /api/meta` | Company count and last job run |
| `POST /api/login`, `POST /api/logout`, `GET /api/session` | Login session (cookie) |
| `GET /api/approaches` | My outreach list |
| `PUT` / `DELETE /api/companies/:id/approach` | Mark or unmark a company as approached (`{"note": "…"}`) |
| `GET /api/stats` | Overview page: total, and counts by revenue band, B Corp, ESRS and CIIU section |

All endpoints except login require the session cookie. `hideApproached=true` excludes your approached companies from search and CSV.
`bcorp` / `esrs` take `yes` or `no`. `industry` takes a section letter (`C`) or a code (`10`, `1050`);
a section or division includes everything below it.

## Run locally

```bash
npm install
npm run db:migrate:local
npm run db:seed:local          # 400 dummy companies
npm run dev:web                # http://localhost:8787
npm run dev:ingest             # http://localhost:8788, trigger the cron with:
curl "http://localhost:8788/__scheduled?cron=0+3+*+*+1"
```

Both dev servers share the local database in `.wrangler/state`.

## Deploy to Cloudflare

Queues and Workflows require the **Workers Paid** plan.

```bash
npx wrangler login

# 1. Create resources
npx wrangler d1 create partner-finder --jurisdiction eu    # data stays in the EU; copy the database_id it prints
npx wrangler queues create partner-finder-enrich
npx wrangler queues create partner-finder-enrich-dlq
```

2. Paste the `database_id` into **both** `web/wrangler.jsonc` and `ingest/wrangler.jsonc`.

```bash
# 3. Schema, then (optionally) dummy data
npm run db:migrate:remote
npm run db:seed:remote

# 4. Deploy both Workers
npm run deploy
```

The web Worker is served at `https://partner-finder-web.<your-subdomain>.workers.dev`. Add a custom domain in
the dashboard (Workers & Pages → partner-finder-web → Settings → Domains & Routes) if needed.

Run the ingestion manually any time:

```bash
npx wrangler workflows trigger partner-finder-ingest '{"trigger":"manual"}'
npx wrangler workflows instances list partner-finder-ingest
```

### Continuous deployment

Connect the repo in the dashboard (Workers & Pages → the Worker → Settings → Builds) with the deploy command
`npx wrangler deploy -c web/wrangler.jsonc` (and `-c ingest/wrangler.jsonc` for the second Worker),
or run `npm run deploy` from a GitHub Action with a `CLOUDFLARE_API_TOKEN` secret.

### Schema changes

Add a new file in `migrations/` (e.g. `0002_add_x.sql`) and run `npm run db:migrate:remote`. Never edit an
applied migration.

## Before using real data

- Implement the collectors in `ingest/src/collectors.ts` and the sustainability-officer lookup in `ingest/src/enrich.ts`.
- Load the full CIIU / ISIC Rev.4 table into `industries` (the seed has all sections and only some divisions).
- Remove the dummy data: `npm run db:seed:remote` deletes and replaces everything, so stop running it.
- The site has no login yet. Put it behind Cloudflare Access before it holds real personal data (GDPR).
