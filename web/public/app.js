const $ = (sel) => document.querySelector(sel);
const form = $("#filters");
const PAGE_SIZE = 25;

// Revenue bands in EUR: [min inclusive, max exclusive]
const BANDS = {
  any: [null, null],
  lt1: [null, 1e6],
  "1to2": [1e6, 2e6],
  "2to10": [2e6, 1e7],
  "10to50": [1e7, 5e7],
  "50to400": [5e7, 4e8],
  gt400: [4e8, null],
};

const OFFICER = {
  found: ["Found", "yes"],
  searched_not_found: ["None identified", "warn"],
  not_checked: ["Not checked", "no"],
};

const CATEGORIES = {
  tree_planting: "Tree planting",
  biodiversity: "Biodiversity",
  climate_target: "Climate target",
  renewable_energy: "Renewable energy",
  circular_economy: "Circular economy",
  community: "Community & giving",
  other: "Other",
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthName = (m, short = false) => (m >= 1 && m <= 12 ? (short ? MONTHS[m - 1].slice(0, 3) : MONTHS[m - 1]) : null);

let page = 0;

const money = new Intl.NumberFormat("en", { style: "currency", currency: "EUR", notation: "compact", maximumFractionDigits: 1 });
const fmtMoney = (v) => (v == null ? "—" : money.format(v));
const fmtDate = (s) => (s ? new Date(s.replace(" ", "T") + (s.length > 10 ? "Z" : "")).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—");

/** Build DOM nodes safely: strings become text, never HTML (scraped data is untrusted). */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) if (c != null && c !== false) node.append(c instanceof Node ? c : String(c));
  return node;
}

const PLATFORMS = { linkedin: "LinkedIn", instagram: "Instagram", facebook: "Facebook", x: "X", youtube: "YouTube", tiktok: "TikTok" };
const regionNames =new Intl.DisplayNames(["en"], { type: "region" });
const countryName = (code) => {
  try {
    return regionNames.of(code) ?? code;
  } catch {
    return code;
  }
};
const LEGAL_FORMS = /^(lda|s\.?a\.?|s\.?l\.?|sas|gmbh|ag|b\.?v\.?|n\.?v\.?|bv|nv|s\.r\.l\.|s\.p\.a\.|ltd|dac|ab|a\/s|aps|sp\.|z|o\.o\.)$/i;
const initials = (name) =>
  name
    .split(/\s+/)
    .filter((w) => !LEGAL_FORMS.test(w))
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

const safeHref = (url) => (/^https?:\/\//i.test(url ?? "") ? url : null);
const link = (href, text) => (href ? el("a", { href, target: "_blank", rel: "noopener noreferrer" }, text) : text);
const pill = (label, kind) => el("span", { class: `pill ${kind}` }, label);

// ---------- Filters <-> URL ----------

function readForm() {
  const data = new FormData(form);
  return {
    band: data.get("band"),
    min: data.get("min") || "",
    max: data.get("max") || "",
    est: data.get("est") ? "1" : "0",
    bcorp: data.get("bcorp"),
    esrs: data.get("esrs"),
    industry: data.get("industry") || "",
    fy: data.get("fy") || "",
    initiatives: data.get("initiatives") || "",
    hide: data.get("hide") ? "1" : "0",
    sort: $("#sort").value,
  };
}

function writeForm(s) {
  form.band.value = s.band ?? "any";
  form.min.value = s.min ?? "";
  form.max.value = s.max ?? "";
  form.est.checked = s.est !== "0";
  for (const name of ["bcorp", "esrs"]) {
    const value = ["yes", "no"].includes(s[name]) ? s[name] : "any";
    form.querySelector(`[name=${name}][value=${value}]`).checked = true;
  }
  form.industry.value = s.industry ?? "";
  form.fy.value = /^(1[0-2]|[1-9]|next3|unknown)$/.test(s.fy ?? "") ? s.fy : "";
  form.initiatives.value = ["any", "tree", "none"].includes(s.initiatives) ? s.initiatives : "";
  form.hide.checked = s.hide === "1";
  $("#sort").value = s.sort ?? "revenue_desc";
  $("#custom-range").hidden = form.band.value !== "custom";
}

function apiParams(s) {
  const p = new URLSearchParams();
  let [min, max] = BANDS[s.band] ?? [null, null];
  if (s.band === "custom") {
    min = s.min !== "" ? Number(s.min) * 1e6 : null;
    max = s.max !== "" ? Number(s.max) * 1e6 : null;
  }
  if (min != null) p.set("minRevenue", min);
  if (max != null) p.set("maxRevenue", max);
  if (s.est === "0") p.set("includeEstimates", "false");
  if (s.bcorp !== "any") p.set("bcorp", s.bcorp);
  if (s.esrs !== "any") p.set("esrs", s.esrs);
  if (s.industry) p.set("industry", s.industry);
  if (s.fy) p.set("fy", s.fy);
  if (s.initiatives) p.set("initiatives", s.initiatives);
  if (s.hide === "1") p.set("hideApproached", "true");
  p.set("sort", s.sort);
  return p;
}

function syncUrl(s) {
  const q = new URLSearchParams();
  const defaults = { band: "any", min: "", max: "", est: "1", bcorp: "any", esrs: "any", industry: "", fy: "", initiatives: "", hide: "0", sort: "revenue_desc" };
  for (const [k, v] of Object.entries(s)) if (v !== defaults[k]) q.set(k, v);
  if (page) q.set("page", page);
  history.replaceState(null, "", q.size ? `?${q}` : location.pathname);
}

// ---------- Search ----------

let controller;
async function search() {
  const state = readForm();
  syncUrl(state);
  const params = apiParams(state);
  $("#export").href = `/api/companies.csv?${params}`;
  params.set("page", page);
  params.set("pageSize", PAGE_SIZE);

  controller?.abort();
  controller = new AbortController();
  try {
    const res = await fetch(`/api/companies?${params}`, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    render(await res.json());
  } catch (err) {
    if (err.name === "AbortError") return;
    $("#count").textContent = "Search failed. Try again.";
    console.error(err);
  }
}

function render({ total, results }) {
  $("#count").textContent = `${total.toLocaleString("en")} ${total === 1 ? "company" : "companies"}`;
  const tbody = $("#rows");
  tbody.replaceChildren(
    ...(results.length
      ? results.map((c) =>
          el(
            "tr",
            { tabindex: "0", onclick: () => openDetail(c.id), onkeydown: (e) => e.key === "Enter" && openDetail(c.id) },
            el(
              "td",
              { class: "wrap" },
              el(
                "div",
                { class: "company-cell" },
                el("span", { class: "avatar", "aria-hidden": "true" }, initials(c.name)),
                el(
                  "div",
                  {},
                  el("div", { class: "name" }, c.name, c.origin === "manual" ? el("span", { class: "pill manual", title: "Added by hand, not by the crawler" }, "Manual") : null, c.approached_at ? el("span", { class: "pill contacted", title: `Approached on ${fmtDate(c.approached_at)}` }, "Approached") : null),
                  el("div", { class: "sub" }, `${countryName(c.country)} · ${c.website_domain ?? "no website"}`),
                ),
              ),
            ),
            el("td", { class: "wrap sub industry" }, c.industry ?? "—"),
            el("td", { class: "num" }, `${c.revenue_is_estimate ? "~" : ""}${fmtMoney(c.revenue_eur)}`, c.revenue_year ? el("div", { class: "sub" }, c.revenue_year) : null),
            el("td", { title: monthName(c.fiscal_year_end_month) ? `Fiscal year ends in ${monthName(c.fiscal_year_end_month)}` : "Fiscal year end unknown" }, monthName(c.fiscal_year_end_month, true) ?? el("span", { class: "sub" }, "—")),
            el(
              "td",
              {},
              c.is_bcorp || c.has_esrs_report
                ? el("div", { class: "pills" }, c.is_bcorp ? pill("B Corp", "yes") : null, c.has_esrs_report ? pill(`ESRS ${c.esrs_report_year ?? ""}`.trim(), "yes") : null)
                : el("span", { class: "sub" }, "—"),
            ),
            el("td", {}, initiativesCell(c)),
            el("td", {}, pill(...OFFICER[c.sustainability_officer_status])),
          ),
        )
      : [el("tr", {}, el("td", { colspan: "7", class: "empty" }, "No companies match these filters."))]),
  );

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  $("#page-info").textContent = `Page ${page + 1} of ${pages}`;
  $("#prev").disabled = page === 0;
  $("#next").disabled = page + 1 >= pages;
}

// ---------- Company card ----------

async function openDetail(id) {
  const dialog = $("#detail");
  $("#detail-title").textContent = "Loading…";
  $("#detail-avatar").textContent = "";
  $("#detail-sub").textContent = "";
  $("#detail-body").replaceChildren();
  dialog.showModal();

  const res = await fetch(`/api/companies/${id}`);
  if (!res.ok) {
    $("#detail-title").textContent = "Could not load this company";
    return;
  }
  const c = await res.json();
  $("#detail-title").textContent = c.name;
  $("#detail-avatar").textContent = initials(c.name);
  $("#detail-sub").textContent = [countryName(c.country), c.website_domain].filter(Boolean).join(" · ");

  const website = c.website_domain ? `https://${c.website_domain}` : null;
  const revenue = c.revenue_eur == null
    ? "Unknown"
    : `${fmtMoney(c.revenue_eur)}${c.revenue_currency && c.revenue_currency !== "EUR" ? ` (${c.revenue_currency} ${Number(c.revenue_amount).toLocaleString("en")})` : ""}, ${c.revenue_year ?? "year unknown"}${c.revenue_is_estimate ? ", estimate" : ", reported"}`;

  $("#detail-body").replaceChildren(
    el("p", { class: "lead" }, c.description ?? "No description yet."),

    el("h3", {}, "Outreach"),
    outreachBlock(c),

    el("h3", {}, "Sustainability initiatives"),
    initiativesBlock(c.initiatives),

    el("h3", {}, "Sustainability officer"),
    el("div", {}, officerBlock(c)),

    el(
      "div",
      { class: "detail-grid" },
      el(
        "div",
        {},
        el("h3", {}, "Contact"),
        el(
          "dl",
          { class: "facts" },
          el("dt", {}, "Email"), el("dd", {}, c.email ? el("a", { href: `mailto:${c.email}` }, c.email) : "—"),
          el("dt", {}, "Phone"), el("dd", {}, c.phone ? el("a", { href: `tel:${c.phone.replace(/[^\d+]/g, "")}` }, c.phone) : "—"),
          el("dt", {}, "Website"), el("dd", {}, website ? link(website, c.website_domain) : "—"),
        ),
        el("h3", {}, "Social media"),
        c.social.length
          ? el("div", { class: "chips" }, c.social.map((s) => (safeHref(s.url) ? el("a", { class: "chip", href: s.url, target: "_blank", rel: "noopener noreferrer" }, PLATFORMS[s.platform] ?? s.platform) : null)))
          : el("p", { class: "sub" }, "None found."),
      ),
      el(
        "div",
        {},
        el("h3", {}, "Profile"),
        profileFacts(c, revenue),
      ),
    ),

    el("h3", {}, "Sources"),
    c.sources.length
      ? el("dl", { class: "facts" }, c.sources.map((s) => [el("dt", {}, s.field.replaceAll("_", " ")), el("dd", {}, link(safeHref(s.source_url), s.source), el("span", { class: "sub" }, ` · ${fmtDate(s.fetched_at)}`))]))
      : el("p", { class: "sub" }, "No sources recorded."),
    el("p", { class: "sub", style: "margin-top: 12px" }, `Last refreshed ${fmtDate(c.last_refreshed_at)}`),
    c.origin === "manual" ? deleteBlock(c) : null,
  );
}

function profileFacts(c, revenue) {
  return el(
      "dl",
      { class: "facts" },
      el("dt", {}, "Revenue"), el("dd", {}, revenue),
      el("dt", {}, "Fiscal year ends"), el("dd", {}, monthName(c.fiscal_year_end_month) ?? "Unknown"),
      el("dt", {}, "B Corp"), el("dd", {}, c.is_bcorp ? `Yes${c.bcorp_since ? `, since ${fmtDate(c.bcorp_since)}` : ""}` : "No"),
      el("dt", {}, "ESRS report"),
      el("dd", {}, c.has_esrs_report ? link(safeHref(c.esrs_report_url), `Yes, ${c.esrs_report_year ?? ""}`.trim()) : "No"),
      el("dt", {}, "Industry"),
      el("dd", {}, c.industries.length ? c.industries.map((i) => el("div", {}, `${i.section} ${i.section_name} › ${i.code} ${i.name}${i.is_primary ? "" : " (secondary)"}`)) : "—"),
      el("dt", {}, "Legal ID"), el("dd", {}, c.legal_id ?? "—"),
      el("dt", {}, "Added"), el("dd", {}, c.origin === "manual" ? `Manually${c.created_by ? ` by ${c.created_by}` : ""}, ${fmtDate(c.created_at)}` : "By the crawler"),
  );
}

/** Companies added by hand can be deleted from their card. */
function deleteBlock(c) {
  return el(
    "div",
    { class: "danger-zone" },
    el("span", { class: "sub" }, "This company was added manually."),
    el(
      "button",
      {
        type: "button",
        class: "danger small",
        onclick: async () => {
          if (!confirm(`Delete ${c.name}? This removes it and its outreach notes for everyone.`)) return;
          const res = await fetch(`/api/companies/${c.id}`, { method: "DELETE" });
          if (res.ok) {
            $("#detail").close();
            search();
          } else {
            alert("Could not delete the company. Try again.");
          }
        },
      },
      "Delete company",
    ),
  );
}

/** Results table: tree planting is called out; other initiatives are counted. */
function initiativesCell(c) {
  const n = c.initiative_count ?? 0;
  if (!n) return el("span", { class: "sub" }, "—");
  if (c.has_tree_planting) {
    return el("div", { class: "pills" }, el("span", { class: "pill tree" }, "Tree planting"), n > 1 ? el("span", { class: "sub" }, `+${n - 1} more`) : null);
  }
  return el("span", { class: "pill other" }, `${n} initiative${n === 1 ? "" : "s"}`);
}

/** Company card: every initiative with a link to the page that shows it. Tree planting first. */
function initiativesBlock(list) {
  if (!list?.length) return el("p", { class: "sub" }, "No sustainability initiatives found yet.");
  return el(
    "div",
    { class: "initiatives" },
    list.map((i) =>
      el(
        "article",
        { class: `initiative${i.category === "tree_planting" ? " is-tree" : ""}` },
        el(
          "div",
          { class: "initiative-head" },
          el("span", { class: `cat cat-${i.category}` }, CATEGORIES[i.category] ?? i.category),
          el("span", { class: "sub" }, [i.year, i.partner ? `with ${i.partner}` : null].filter(Boolean).join(" · ")),
        ),
        el("div", { class: "name" }, i.title),
        i.description ? el("p", { class: "sub" }, i.description) : null,
        safeHref(i.source_url)
          ? el("a", { class: "example-link", href: i.source_url, target: "_blank", rel: "noopener noreferrer", title: i.quote ?? null }, "See example ", el("span", { "aria-hidden": "true" }, "↗"))
          : null,
      ),
    ),
  );
}

/** Mark / unmark the company as approached by the logged-in user. */
function outreachBlock(c) {
  const box = el("div", { class: "outreach-box" });
  const call = (method, body) =>
    fetch(`/api/companies/${c.id}/approach`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });

  const draw = () => {
    if (c.approach) {
      box.replaceChildren(
        el(
          "div",
          { class: "outreach-row" },
          el("div", {}, el("span", { class: "pill contacted" }, "Approached"), el("span", { class: "sub" }, ` on ${fmtDate(c.approach.approached_at)}`)),
          el("button", { type: "button", class: "secondary small", onclick: async () => {
            const res = await call("DELETE");
            if (res.ok) { c.approach = null; draw(); search(); }
          } }, "Undo"),
        ),
        c.approach.note ? el("p", { class: "outreach-note" }, c.approach.note) : null,
      );
      return;
    }
    const note = el("input", { type: "text", class: "note-inline", maxlength: "1000", placeholder: "Note (optional), e.g. emailed the ESG manager", "aria-label": "Outreach note" });
    const button = el("button", { type: "button", class: "small", onclick: async () => {
      button.disabled = true;
      const res = await call("PUT", { note: note.value });
      if (res.ok) { c.approach = await res.json(); draw(); search(); } else button.disabled = false;
    } }, "Mark as approached");
    note.addEventListener("keydown", (e) => e.key === "Enter" && button.click());
    box.replaceChildren(
      el("div", { class: "outreach-row" }, note, button),
      el("p", { class: "sub" }, "Approached companies are listed in My outreach and can be hidden from Search."),
    );
  };
  draw();
  return box;
}

function officerBlock(c) {
  if (c.sustainability_officer_status === "found" && c.contacts.length) {
    return c.contacts.map((k) =>
      el(
        "div",
        { class: "contact" },
        el("div", { class: "name" }, k.name),
        k.role ? el("div", { class: "sub" }, k.role) : null,
        el(
          "div",
          { class: "links" },
          k.email ? el("a", { href: `mailto:${k.email}` }, k.email) : null,
          k.phone ? el("a", { href: `tel:${k.phone.replace(/[^\d+]/g, "")}` }, k.phone) : null,
          link(safeHref(k.linkedin_url), k.linkedin_url ? "LinkedIn" : null),
          k.source_url ? link(safeHref(k.source_url), "source") : null,
        ),
      ),
    );
  }
  if (c.sustainability_officer_status === "searched_not_found") {
    return el("p", { class: "notice" }, `No sustainability officer identified (checked on ${fmtDate(c.officer_checked_at)}).`);
  }
  return el("p", { class: "sub" }, "Not checked yet.");
}

// ---------- Setup ----------

async function loadIndustries() {
  const rows = await (await fetch("/api/industries")).json();
  const select = $("#industry");
  for (const r of rows) {
    const label = r.level === "section" ? `${r.code} · ${r.name}` : ` ${r.code} · ${r.name}`;
    select.append(el("option", { value: r.code }, `${label} (${r.company_count})`));
  }
}

async function loadMeta() {
  const m = await (await fetch("/api/meta")).json();
  $("#meta").textContent = `Data refreshed ${fmtDate(m.last_refreshed_at)}`;
}

form.addEventListener("change", () => {
  $("#custom-range").hidden = form.band.value !== "custom";
  page = 0;
  search();
});
form.addEventListener("input", (e) => {
  if (e.target.type === "number") {
    page = 0;
    clearTimeout(form._t);
    form._t = setTimeout(search, 300);
  }
});
form.addEventListener("reset", () => setTimeout(() => { writeForm({}); page = 0; search(); }));
$("#sort").addEventListener("change", () => { page = 0; search(); });
// A company was added (or an existing one should be shown): refresh the list and open its card
document.addEventListener("company-changed", (e) => {
  search();
  if (e.detail?.id) openDetail(e.detail.id);
});
$("#prev").addEventListener("click", () => { page = Math.max(0, page - 1); search(); });
$("#next").addEventListener("click", () => { page += 1; search(); });
$("#detail").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });

const initial = Object.fromEntries(new URLSearchParams(location.search));
page = Math.max(0, Number(initial.page) || 0);
await loadIndustries();
writeForm(initial);
search();
loadMeta().catch(() => {});
