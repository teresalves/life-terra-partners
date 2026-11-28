const $ = (sel) => document.querySelector(sel);
const nf = new Intl.NumberFormat("en");
const share = (n, total) => (total ? Math.round((n / total) * 100) : 0);

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "style") node.style.cssText = v;
    else node.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) if (c != null && c !== false) node.append(c instanceof Node ? c : String(c));
  return node;
}

// ---------- Tooltip (one shared element) ----------

const tip = $("#tooltip");
function showTip(row, x, y) {
  tip.replaceChildren(
    el("strong", {}, row.name ?? row.label),
    el("span", {}, `${nf.format(row.count)} companies · ${row.pct}% of all`),
    row.href ? el("span", { class: "sub" }, "Click to open in Search") : null,
  );
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  const left = Math.min(window.innerWidth - r.width - 8, Math.max(8, x + 14));
  const top = y - r.height - 14 < 8 ? y + 18 : y - r.height - 14;
  tip.style.left = `${left + window.scrollX}px`;
  tip.style.top = `${top + window.scrollY}px`;
}
const hideTip = () => (tip.hidden = true);

// ---------- Horizontal bar chart (single series) ----------

let toggleId = 0;

/** rows: [{ label, name?, count, href?, unknown? }]. One scale per chart, value at each bar's tip. */
function barChart(container, { title, subtitle, rows, total }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  rows = rows.map((r) => ({ ...r, pct: share(r.count, total) }));

  const bars = el(
    "div",
    { class: "bars", role: "list" },
    rows.map((r) => {
      const row = el(
        r.href ? "a" : "div",
        {
          class: "bar-row",
          role: "listitem",
          href: r.href,
          tabindex: r.href ? null : "0",
          "aria-label": `${r.name ?? r.label}: ${nf.format(r.count)} companies, ${r.pct}% of all`,
        },
        el("span", { class: "bar-label" }, r.label),
        el(
          "span",
          { class: "bar-track" },
          el("span", {
            class: ["bar", r.count ? "" : "empty", r.unknown ? "unknown" : ""].join(" ").trim(),
            style: `width: calc((100% - 56px) * ${r.count / max})`,
          }),
          el("span", { class: "bar-value" }, nf.format(r.count)),
        ),
      );
      row.addEventListener("mousemove", (e) => showTip(r, e.clientX, e.clientY));
      row.addEventListener("mouseleave", hideTip);
      row.addEventListener("focus", () => {
        const b = row.getBoundingClientRect();
        showTip(r, b.left + b.width / 2, b.top);
      });
      row.addEventListener("blur", hideTip);
      return row;
    }),
  );

  const table = el(
    "table",
    { class: "data-table", hidden: true },
    el("thead", {}, el("tr", {}, el("th", {}, "Group"), el("th", { class: "num" }, "Companies"), el("th", { class: "num" }, "Share"))),
    el("tbody", {}, rows.map((r) => el("tr", {}, el("td", {}, r.name ?? r.label), el("td", { class: "num" }, nf.format(r.count)), el("td", { class: "num" }, `${r.pct}%`)))),
  );

  // Chart | Table segmented switch
  const id = `view-${++toggleId}`;
  const option = (value, text, checked) =>
    el("label", {}, el("input", { type: "radio", name: id, value, checked: checked ? "" : null }), el("span", {}, text));
  const toggle = el("div", { class: "seg view-toggle", role: "radiogroup", "aria-label": `${title}: view as` }, option("chart", "Chart", true), option("table", "Table"));
  toggle.addEventListener("change", (e) => {
    const asTable = e.target.value === "table";
    table.hidden = !asTable;
    bars.hidden = asTable;
  });

  container.replaceChildren(
    el("div", { class: "chart-head" }, el("div", {}, el("h3", {}, title), subtitle ? el("p", { class: "sub" }, subtitle) : null), toggle),
    bars,
    table,
  );
}

function kpi({ label, count, total, href }) {
  const pct = share(count, total);
  return el(
    "a",
    { class: "kpi", href, "aria-label": `${label}: ${nf.format(count)}, ${pct}% of all companies` },
    el("div", { class: "kpi-label" }, label),
    el("div", { class: "kpi-value" }, el("strong", {}, nf.format(count)), el("span", {}, `${pct}% of all`)),
    el("div", { class: "meter", "aria-hidden": "true" }, el("span", { style: `width: ${pct}%` })),
  );
}

// ---------- Load ----------

const fmtDate = (s) =>
  s ? new Date(s.replace(" ", "T") + "Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—";

const s = await (await fetch("/api/stats")).json();

$("#total").textContent = nf.format(s.total);
$("#total-sub").textContent = `Across ${s.countries} ${s.countries === 1 ? "country" : "countries"} and ${s.industries.filter((i) => i.count > 0).length} industry sections`;
$("#meta").textContent = `Data refreshed ${fmtDate(s.last_refreshed_at)}`;

$("#kpis").replaceChildren(
  kpi({ label: "B Corp certified", count: s.bcorp.yes, total: s.total, href: "/search?bcorp=yes" }),
  kpi({ label: "Published an ESRS report", count: s.esrs.yes, total: s.total, href: "/search?esrs=yes" }),
  kpi({ label: "Sustainability officer found", count: s.officer_found, total: s.total, href: "/search" }),
);

barChart($("#chart-revenue"), {
  title: "Revenue",
  subtitle: "Latest reported or estimated annual revenue",
  total: s.total,
  rows: s.revenue.map((b) => ({
    label: b.label,
    count: b.count,
    unknown: b.key === "unknown",
    href: b.key === "unknown" ? null : `/search?band=${b.key}`,
  })),
});

barChart($("#chart-bcorp"), {
  title: "B Corp certified",
  total: s.total,
  rows: [
    { label: "Yes", count: s.bcorp.yes, href: "/search?bcorp=yes" },
    { label: "No", count: s.bcorp.no, href: "/search?bcorp=no" },
  ],
});

barChart($("#chart-esrs"), {
  title: "Published an ESRS report",
  total: s.total,
  rows: [
    { label: "Yes", count: s.esrs.yes, href: "/search?esrs=yes" },
    { label: "No", count: s.esrs.no, href: "/search?esrs=no" },
  ],
});

barChart($("#chart-initiatives"), {
  title: "Sustainability initiatives",
  subtitle: "Public initiatives found on company websites, reports and news",
  total: s.total,
  rows: [
    { label: "Tree planting", count: s.initiatives.tree_planting, href: "/search?initiatives=tree" },
    { label: "Other initiatives only", count: s.initiatives.other_only, href: "/search?initiatives=any" },
    { label: "None found", count: s.initiatives.none, href: "/search?initiatives=none" },
  ],
});

barChart($("#chart-industry"), {
  title: "Industry (CIIU section)",
  subtitle: "A company listed under two industries counts in both · sections with no companies are hidden",
  total: s.total,
  rows: s.industries
    .filter((i) => i.count > 0)
    .map((i) => ({
      label: [el("span", { class: "code" }, i.code), ` ${i.name}`],
      name: `${i.code} · ${i.name}`,
      count: i.count,
      href: `/search?industry=${i.code}`,
    })),
});
