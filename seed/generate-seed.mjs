// Generates seed/seed.sql with deterministic DUMMY data.
// Every domain uses the reserved `.example` TLD, legal IDs start with DEMO-, and phone
// numbers have a leading 0 after the country code, so nothing points at a real company or person.
//
// Usage: node seed/generate-seed.mjs [companyCount=400]

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "seed.sql");
const COUNT = Number(process.argv[2] ?? 400);

// ---------- deterministic randomness ----------
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261128);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const chance = (p) => rand() < p;
const int = (a, b) => a + Math.floor(rand() * (b - a + 1));
const pad = (n, w = 2) => String(n).padStart(w, "0");
const daysAgo = (d) => {
  const t = new Date(Date.UTC(2026, 10, 28) - d * 86400000);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())} ${pad(int(0, 23))}:${pad(int(0, 59))}:00`;
};

// ---------- CIIU / ISIC Rev.4 ----------
const SECTIONS = [
  ["A", "Agriculture, forestry and fishing"],
  ["B", "Mining and quarrying"],
  ["C", "Manufacturing"],
  ["D", "Electricity, gas, steam and air conditioning supply"],
  ["E", "Water supply; sewerage, waste management and remediation activities"],
  ["F", "Construction"],
  ["G", "Wholesale and retail trade; repair of motor vehicles and motorcycles"],
  ["H", "Transportation and storage"],
  ["I", "Accommodation and food service activities"],
  ["J", "Information and communication"],
  ["K", "Financial and insurance activities"],
  ["L", "Real estate activities"],
  ["M", "Professional, scientific and technical activities"],
  ["N", "Administrative and support service activities"],
  ["O", "Public administration and defence; compulsory social security"],
  ["P", "Education"],
  ["Q", "Human health and social work activities"],
  ["R", "Arts, entertainment and recreation"],
  ["S", "Other service activities"],
  ["T", "Activities of households as employers"],
  ["U", "Activities of extraterritorial organizations and bodies"],
];

// [code, section, name, name nouns, description templates]
const DIVISIONS = [
  ["01", "A", "Crop and animal production, hunting and related service activities", ["Farms", "Harvest", "Agro"], ["Grower of organic fruit and vegetables supplying supermarkets across {country}.", "Livestock and dairy cooperative focused on regenerative grazing."]],
  ["02", "A", "Forestry and logging", ["Forestry", "Timber"], ["Certified sustainable forestry and timber supplier based in {country}."]],
  ["10", "C", "Manufacture of food products", ["Foods", "Kitchen", "Bakery"], ["Food manufacturer producing plant-based ready meals and snacks.", "Family-owned producer of olive oil and preserved foods from {country}."]],
  ["11", "C", "Manufacture of beverages", ["Beverages", "Brewery", "Wines"], ["Independent brewery and soft-drinks maker with distribution in {country} and abroad.", "Winery running vineyards and a bottling plant in {country}."]],
  ["13", "C", "Manufacture of textiles", ["Textiles", "Weaving"], ["Textile mill specialising in recycled and organic cotton fabrics."]],
  ["17", "C", "Manufacture of paper and paper products", ["Paper", "Packaging"], ["Producer of recycled paper packaging for e-commerce and food brands."]],
  ["20", "C", "Manufacture of chemicals and chemical products", ["Chemicals", "Coatings"], ["Speciality chemicals company making bio-based coatings and adhesives."]],
  ["21", "C", "Manufacture of basic pharmaceutical products and pharmaceutical preparations", ["Pharma", "Biologics"], ["Pharmaceutical company developing generic and over-the-counter medicines."]],
  ["26", "C", "Manufacture of computer, electronic and optical products", ["Electronics", "Optics"], ["Designs and manufactures sensors and optical components for industry."]],
  ["29", "C", "Manufacture of motor vehicles, trailers and semi-trailers", ["Mobility", "Motors"], ["Supplier of electric drivetrain components to European carmakers."]],
  ["35", "D", "Electricity, gas, steam and air conditioning supply", ["Energy", "Power", "Solar"], ["Renewable energy producer operating solar and wind parks in {country}.", "Utility supplying electricity and gas to households and businesses."]],
  ["38", "E", "Waste collection, treatment and disposal activities; materials recovery", ["Recycling", "Circular"], ["Waste management and materials recovery company serving municipalities in {country}."]],
  ["41", "F", "Construction of buildings", ["Build", "Construction", "Homes"], ["Construction company building energy-efficient homes and offices."]],
  ["42", "F", "Civil engineering", ["Infrastructure", "Works"], ["Civil engineering contractor for roads, rail and water infrastructure."]],
  ["46", "G", "Wholesale trade, except of motor vehicles and motorcycles", ["Trading", "Distribution"], ["Wholesale distributor of food and household goods across {country}."]],
  ["47", "G", "Retail trade, except of motor vehicles and motorcycles", ["Retail", "Stores", "Market"], ["Retail chain selling outdoor clothing and equipment online and in stores.", "Grocery retailer with stores across {country}."]],
  ["49", "H", "Land transport and transport via pipelines", ["Logistics", "Transport", "Freight"], ["Road freight and logistics operator moving goods across Europe."]],
  ["52", "H", "Warehousing and support activities for transportation", ["Warehousing", "Hub"], ["Warehousing and fulfilment provider for online retailers."]],
  ["55", "I", "Accommodation", ["Hotels", "Resorts", "Stays"], ["Hotel group running boutique and eco-certified hotels in {country}."]],
  ["56", "I", "Food and beverage service activities", ["Restaurants", "Kitchens"], ["Restaurant group with a focus on seasonal, locally sourced menus."]],
  ["58", "J", "Publishing activities", ["Media", "Publishing"], ["Publisher of magazines and books on travel, food and the outdoors."]],
  ["62", "J", "Computer programming, consultancy and related activities", ["Software", "Systems", "Digital"], ["Software company building cloud tools for small and medium businesses.", "IT consultancy delivering custom software for retail and logistics clients."]],
  ["63", "J", "Information service activities", ["Data", "Analytics"], ["Data and analytics platform used by marketing teams in {country}."]],
  ["64", "K", "Financial service activities, except insurance and pension funding", ["Capital", "Bank", "Finance"], ["Regional bank offering business and personal banking in {country}.", "Investment firm focused on impact and climate funds."]],
  ["65", "K", "Insurance, reinsurance and pension funding, except compulsory social security", ["Insurance", "Assurance"], ["Insurer offering property, health and life cover in {country}."]],
  ["68", "L", "Real estate activities", ["Properties", "Estates", "Real Estate"], ["Real estate developer and manager of office and residential buildings."]],
  ["70", "M", "Activities of head offices; management consultancy activities", ["Consulting", "Partners", "Advisory"], ["Management consultancy advising companies on strategy and sustainability."]],
  ["71", "M", "Architectural and engineering activities; technical testing and analysis", ["Engineering", "Architects"], ["Engineering and architecture firm designing low-carbon buildings."]],
  ["72", "M", "Scientific research and development", ["Labs", "Research", "Bio"], ["Research company developing biotech solutions for agriculture."]],
  ["73", "M", "Advertising and market research", ["Creative", "Agency"], ["Creative agency running brand and digital campaigns for consumer brands."]],
  ["77", "N", "Rental and leasing activities", ["Leasing", "Rentals"], ["Leases vehicles and equipment to businesses across {country}."]],
  ["85", "P", "Education", ["Academy", "Learning", "School"], ["Private education provider running language and professional courses."]],
  ["86", "Q", "Human health activities", ["Health", "Clinics", "Care"], ["Network of private clinics and diagnostic centres in {country}."]],
  ["93", "R", "Sports activities and amusement and recreation activities", ["Sports", "Outdoors", "Parks"], ["Operator of sports centres and outdoor recreation parks."]],
  ["96", "S", "Other personal service activities", ["Wellness", "Spa"], ["Wellness and spa company with locations in major cities in {country}."]],
];

const COUNTRIES = [
  { code: "PT", name: "Portugal", currency: "EUR", rate: 1, forms: ["Lda", "S.A."], cc: "351", weight: 4 },
  { code: "ES", name: "Spain", currency: "EUR", rate: 1, forms: ["S.L.", "S.A."], cc: "34", weight: 4 },
  { code: "NL", name: "the Netherlands", currency: "EUR", rate: 1, forms: ["B.V.", "N.V."], cc: "31", weight: 3 },
  { code: "FR", name: "France", currency: "EUR", rate: 1, forms: ["SAS", "SA"], cc: "33", weight: 3 },
  { code: "DE", name: "Germany", currency: "EUR", rate: 1, forms: ["GmbH", "AG"], cc: "49", weight: 3 },
  { code: "BE", name: "Belgium", currency: "EUR", rate: 1, forms: ["BV", "NV"], cc: "32", weight: 2 },
  { code: "IT", name: "Italy", currency: "EUR", rate: 1, forms: ["S.r.l.", "S.p.A."], cc: "39", weight: 2 },
  { code: "IE", name: "Ireland", currency: "EUR", rate: 1, forms: ["Ltd", "DAC"], cc: "353", weight: 1 },
  { code: "AT", name: "Austria", currency: "EUR", rate: 1, forms: ["GmbH", "AG"], cc: "43", weight: 1 },
  { code: "SE", name: "Sweden", currency: "SEK", rate: 0.088, forms: ["AB"], cc: "46", weight: 1 },
  { code: "DK", name: "Denmark", currency: "DKK", rate: 0.134, forms: ["A/S", "ApS"], cc: "45", weight: 1 },
  { code: "PL", name: "Poland", currency: "PLN", rate: 0.23, forms: ["sp. z o.o.", "S.A."], cc: "48", weight: 1 },
];
const WEIGHTED_COUNTRIES = COUNTRIES.flatMap((c) => Array(c.weight).fill(c));

const BRAND = ["Verde", "Atlas", "Nordic", "Iberia", "Solara", "Alpine", "Lumen", "Terra", "Boreal", "Costa", "Rhine", "Baltic", "Aurora", "Meridian", "Helio", "Oak", "Cedar", "Delta", "Vista", "Silva", "Brava", "Orbis", "Kestrel", "Harbor", "Polar", "Riviera", "Zenith", "Ember", "Fjord", "Mosaic", "Lusa", "Tejo", "Douro", "Ebro", "Loire", "Maas", "Vela", "Nova", "Pinea", "Quercus"];
const FIRST = ["Ana", "João", "Marta", "Lucía", "Javier", "Camille", "Lukas", "Sophie", "Daan", "Emma", "Giulia", "Marco", "Aoife", "Liam", "Freja", "Erik", "Zofia", "Tomasz", "Inês", "Pieter", "Clara", "Matteo", "Sara", "Jonas", "Elena"];
const LAST = ["Silva", "Costa", "García", "Martín", "Dubois", "Müller", "Schmidt", "de Vries", "Jansen", "Rossi", "Bianchi", "Murphy", "Kelly", "Andersson", "Nielsen", "Kowalska", "Nowak", "Ferreira", "Peeters", "Moreau", "Lindqvist", "Romano", "Becker", "Vermeulen", "Santos"];
const ROLES = ["Chief Sustainability Officer", "Head of Sustainability", "ESG Manager", "Sustainability Director", "CSR Manager", "Head of ESG and Impact"];
const SOCIAL = [["linkedin", 0.85], ["instagram", 0.5], ["facebook", 0.35], ["x", 0.3], ["youtube", 0.15]];

const ascii = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const slug = (s) => ascii(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const sql = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const phone = (cc) => `+${cc} 0${int(10, 99)} ${int(100, 999)} ${int(100, 999)}`;

// ---------- generate ----------
const companies = [], socials = [], contacts = [], links = [], sources = [];
const usedNames = new Set(), usedDomains = new Set();

for (let id = 1; id <= COUNT; id++) {
  const country = pick(WEIGHTED_COUNTRIES);
  const div = pick(DIVISIONS);
  const [divCode, , , nouns, templates] = div;

  let base = `${pick(BRAND)} ${pick(nouns)}`;
  while (usedNames.has(base)) base = `${pick(BRAND)} ${pick(BRAND)} ${pick(nouns)}`;
  usedNames.add(base);
  let domain = `${slug(base).replace(/-/g, "")}.example`;
  if (usedDomains.has(domain)) domain = `${slug(base)}-${country.code.toLowerCase()}.example`;
  usedDomains.add(domain);

  // Revenue: log-uniform between ~€0.5M and ~€4B; ~5% unknown
  const hasRevenue = chance(0.95);
  const eur = hasRevenue ? Math.round(10 ** (5.7 + rand() * 3.9) / 1000) * 1000 : null;
  const isEstimate = hasRevenue && chance(eur < 1e7 ? 0.5 : 0.2) ? 1 : 0;
  const revenueYear = hasRevenue ? (isEstimate ? 2025 : pick([2024, 2025, 2025])) : null;

  const large = eur !== null && eur >= 4.5e8;
  const mid = eur !== null && eur >= 5e7;
  const isBcorp = chance(large ? 0.08 : 0.15) ? 1 : 0;
  const hasEsrs = chance(large ? 0.75 : mid ? 0.2 : 0.03) ? 1 : 0;
  const esrsYear = hasEsrs ? pick([2024, 2025]) : null;

  const r = rand();
  const [pFound, pNone] = large ? [0.7, 0.15] : mid ? [0.45, 0.3] : [0.15, 0.45];
  const status = r < pFound ? "found" : r < pFound + pNone ? "searched_not_found" : "not_checked";
  const refreshed = daysAgo(int(1, 45));

  companies.push({
    id,
    name: `${base} ${pick(country.forms)}`,
    legal_id: `DEMO-${country.code}-${pad(id, 6)}`,
    country: country.code,
    website_domain: domain,
    description: chance(0.92) ? pick(templates).replace("{country}", country.name) : null,
    email: chance(0.85) ? `${pick(["info", "hello", "contact"])}@${domain}` : null,
    phone: chance(0.8) ? phone(country.cc) : null,
    revenue_amount: eur === null ? null : Math.round(eur / country.rate),
    revenue_currency: eur === null ? null : country.currency,
    revenue_year: revenueYear,
    revenue_is_estimate: isEstimate,
    revenue_eur: eur,
    is_bcorp: isBcorp,
    bcorp_since: isBcorp ? `${int(2015, 2025)}-${pad(int(1, 12))}-${pad(int(1, 28))}` : null,
    has_esrs_report: hasEsrs,
    esrs_report_year: esrsYear,
    esrs_report_url: hasEsrs ? `https://${domain}/investors/sustainability-statement-${esrsYear}.pdf` : null,
    sustainability_officer_status: status,
    officer_checked_at: status === "not_checked" ? null : refreshed,
    last_refreshed_at: refreshed,
  });

  links.push([id, divCode, 1]);
  if (chance(0.15)) {
    const other = pick(DIVISIONS)[0];
    if (other !== divCode) links.push([id, other, 0]);
  }

  for (const [platform, p] of SOCIAL) {
    if (chance(p)) socials.push([id, platform, `https://${platform}.example/${slug(base)}`]);
  }

  if (status === "found") {
    const n = chance(0.2) ? 2 : 1;
    for (let k = 0; k < n; k++) {
      const first = pick(FIRST), last = pick(LAST);
      contacts.push({
        company_id: id,
        name: `${first} ${last}`,
        role: k === 0 ? pick(ROLES) : "Sustainability Analyst",
        email: `${slug(first)}.${slug(last).replace(/-/g, "")}@${domain}`,
        phone: chance(0.4) ? phone(country.cc) : null,
        linkedin_url: `https://linkedin.example/in/${slug(first)}-${slug(last)}-${id}${k}`,
        source_url: `https://${domain}/about/team`,
        collected_at: refreshed,
      });
    }
    sources.push([id, "sustainability_officer", "Company website (dummy)", `https://${domain}/about/team`, refreshed]);
  }
  if (hasRevenue) sources.push([id, "revenue", isEstimate ? "Estimate (dummy provider)" : "Business registry (dummy)", null, refreshed]);
  if (isBcorp) sources.push([id, "is_bcorp", "B Lab directory (dummy)", null, refreshed]);
  if (hasEsrs) sources.push([id, "has_esrs_report", "ESEF filing (dummy)", `https://${domain}/investors/sustainability-statement-${esrsYear}.pdf`, refreshed]);
}

// ---------- write SQL ----------
const out = [
  "-- DUMMY DATA generated by seed/generate-seed.mjs. Re-running replaces everything.",
  "DELETE FROM approaches;",
  "DELETE FROM company_initiatives;",
  "DELETE FROM field_sources;",
  "DELETE FROM company_contacts;",
  "DELETE FROM company_social;",
  "DELETE FROM company_industries;",
  "DELETE FROM companies;",
  "DELETE FROM industries;",
  "DELETE FROM job_runs;",
];

const insert = (table, cols, rows, chunk = 50) => {
  for (let i = 0; i < rows.length; i += chunk) {
    const values = rows.slice(i, i + chunk).map((r) => `(${r.map(sql).join(", ")})`);
    out.push(`INSERT INTO ${table} (${cols.join(", ")}) VALUES\n${values.join(",\n")};`);
  }
};

insert("industries", ["code", "level", "parent_code", "section", "name"], [
  ...SECTIONS.map(([code, name]) => [code, "section", null, code, name]),
  ...DIVISIONS.map(([code, section, name]) => [code, "division", section, section, name]),
]);

const companyCols = Object.keys(companies[0]);
insert("companies", companyCols, companies.map((c) => companyCols.map((k) => c[k])));
insert("company_industries", ["company_id", "industry_code", "is_primary"], links);
insert("company_social", ["company_id", "platform", "url"], socials);
const contactCols = Object.keys(contacts[0]);
insert("company_contacts", contactCols, contacts.map((c) => contactCols.map((k) => c[k])));
insert("field_sources", ["company_id", "field", "source", "source_url", "fetched_at"], sources);
insert("job_runs", ["workflow_id", "started_at", "finished_at", "status", "stats"], [
  ["seed", daysAgo(1), daysAgo(1), "completed", JSON.stringify({ trigger: "seed", companies: companies.length })],
]);


// ---------- Sustainability initiatives ----------
// Own PRNG per company, so adding initiatives never changes the companies generated above.
const INITIATIVES = {
  tree_planting: [
    ["Planted {n} trees with a reforestation partner", "Funded native tree planting in {country} through a multi-year partnership.", "Local reforestation NGO (dummy)"],
    ["One tree planted for every product sold", "Each sale funds one tree, planted and monitored by a partner organisation.", "Tree-planting nonprofit (dummy)"],
    ["Employee tree-planting days", "Staff volunteer days planting trees on degraded land near company sites.", null],
    ["Restored {ha} hectares of native forest", "Multi-year forest restoration project with local communities.", "Forest restoration charity (dummy)"],
  ],
  climate_target: [
    ["Net zero commitment by {target}", "Public target covering own operations and supply chain emissions.", null],
    ["Science-based emissions target", "Near-term emissions reduction target validated by an external initiative.", null],
  ],
  renewable_energy: [
    ["100% renewable electricity at all sites", "All offices and plants run on certified renewable electricity.", null],
    ["Solar panels on {n} sites", "On-site solar generation covering part of the company's own demand.", null],
  ],
  biodiversity: [
    ["Pollinator habitats on company land", "Wildflower meadows and beehives installed around company buildings.", "Biodiversity NGO (dummy)"],
    ["Wetland restoration partnership", "Co-funded the restoration of a local wetland area.", "Wetland conservation group (dummy)"],
  ],
  circular_economy: [
    ["Packaging from 80% recycled material", "Switched main product packaging to recycled and recyclable materials.", null],
    ["Take-back and repair programme", "Customers can return used products for repair, resale or recycling.", null],
  ],
  community: [
    ["1% of revenue donated to environmental causes", "Annual donations to environmental nonprofits.", "Environmental nonprofits (dummy)"],
    ["Volunteering programme with environmental NGOs", "Paid volunteering days for staff at environmental projects.", null],
  ],
};
const SLUG = { tree_planting: "tree-planting", climate_target: "climate", renewable_energy: "energy", biodiversity: "biodiversity", circular_economy: "circularity", community: "community" };
const initiatives = [];
for (const c of companies) {
  const r = mulberry32(c.id * 7919 + 13);
  const p = (x) => r() < x;
  const pk = (arr) => arr[Math.floor(r() * arr.length)];
  const big = c.revenue_eur !== null && c.revenue_eur >= 5e7;
  if (!p((big ? 0.55 : 0.25) + (c.is_bcorp ? 0.3 : 0))) continue;
  const domain = c.website_domain;
  const country = COUNTRIES.find((x) => x.code === c.country).name;
  const cats = new Set();
  if (p(c.is_bcorp ? 0.45 : 0.3)) cats.add("tree_planting");
  const others = Object.keys(INITIATIVES).filter((k) => k !== "tree_planting");
  for (let i = 0, n = 1 + Math.floor(r() * 3); i < n; i++) cats.add(pk(others));
  for (const cat of cats) {
    const [title, description, partner] = pk(INITIATIVES[cat]);
    const fill = (t) => t.replace("{n}", String(1000 * (1 + Math.floor(r() * 50)))).replace("{ha}", String(5 + Math.floor(r() * 120))).replace("{target}", String(2035 + 5 * Math.floor(r() * 4))).replace("{country}", country);
    initiatives.push([c.id, cat, fill(title), fill(description), partner, 2019 + Math.floor(r() * 8), `https://${domain}/sustainability/${SLUG[cat]}`]);
  }
}
const initiativeCols = ["company_id", "category", "title", "description", "partner", "year", "source_url"];

insert("company_initiatives", initiativeCols, initiatives);

// ---------- Fiscal year end month ----------
// Own PRNG per company. Most EU companies close in December; some in March, June or September; a few unknown.
const fyByMonth = new Map();
for (const c of companies) {
  const r = mulberry32(c.id * 104729 + 7)();
  const month = r < 0.06 ? null : r < 0.74 ? 12 : r < 0.84 ? 3 : r < 0.91 ? 6 : r < 0.96 ? 9 : [1, 2, 4, 5, 7, 8, 10, 11][Math.floor(r * 1000) % 8];
  if (month === null) continue;
  if (!fyByMonth.has(month)) fyByMonth.set(month, []);
  fyByMonth.get(month).push(c.id);
}
const fyStatements = [...fyByMonth].map(([m, ids]) => `UPDATE companies SET fiscal_year_end_month = ${m} WHERE id IN (${ids.join(", ")});`);
out.push(...fyStatements);
writeFileSync(OUT, out.join("\n") + "\n");

// Fiscal year end only, safe to run against a database that already has the companies
writeFileSync(OUT.replace("seed.sql", "seed-fiscal.sql"), ["-- DUMMY fiscal year end months.", "UPDATE companies SET fiscal_year_end_month = NULL;", ...fyStatements].join("\n") + "\n");

// Initiatives only, safe to load into a database that already has the companies and outreach data
const initOut = ["-- DUMMY initiatives only. Replaces company_initiatives, leaves everything else alone.", "DELETE FROM company_initiatives;"];
for (let i = 0; i < initiatives.length; i += 50) {
  initOut.push(`INSERT INTO company_initiatives (${initiativeCols.join(", ")}) VALUES\n${initiatives.slice(i, i + 50).map((r) => `(${r.map(sql).join(", ")})`).join(",\n")};`);
}
writeFileSync(OUT.replace("seed.sql", "seed-initiatives.sql"), initOut.join("\n") + "\n");

const count = (f) => companies.filter(f).length;
console.log(
  `Wrote ${OUT}\n  ${companies.length} companies · ${contacts.length} contacts · ${socials.length} social links\n` +
    `  initiatives: ${initiatives.length} across ${new Set(initiatives.map((i) => i[0])).size} companies (tree planting: ${new Set(initiatives.filter((i) => i[1] === "tree_planting").map((i) => i[0])).size})\n` +
    `  B Corps: ${count((c) => c.is_bcorp)} · ESRS: ${count((c) => c.has_esrs_report)} · ` +
    `officer found: ${count((c) => c.sustainability_officer_status === "found")}, ` +
    `none identified: ${count((c) => c.sustainability_officer_status === "searched_not_found")}, ` +
    `not checked: ${count((c) => c.sustainability_officer_status === "not_checked")}`,
);
