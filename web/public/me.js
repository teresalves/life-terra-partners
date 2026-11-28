const $ = (sel) => document.querySelector(sel);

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

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
const fmtDate = (s) =>
  s ? new Date(s.replace(" ", "T") + "Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—";
const initials = (name) =>
  name.split(/\s+/).filter((w) => /^[A-Za-zÀ-ÿ]/.test(w) && w.length > 2).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

let rows = [];

async function load() {
  const res = await fetch("/api/approaches");
  if (!res.ok) return;
  rows = await res.json();
  render();
}

function render() {
  $("#count").textContent = `${rows.length} ${rows.length === 1 ? "company" : "companies"} approached`;
  if (!rows.length) {
    $("#rows").replaceChildren(
      el("tr", {}, el("td", { colspan: "5", class: "empty" }, "You haven't marked any company as approached yet. Open a company in Search and click \"Mark as approached\".")),
    );
    return;
  }
  $("#rows").replaceChildren(...rows.map(row));
}

function row(c) {
  const note = el("textarea", { class: "note-input", rows: "2", maxlength: "1000", placeholder: "Add a note…", "aria-label": `Note for ${c.name}` });
  note.value = c.note ?? "";
  const saved = el("span", { class: "sub saved", hidden: true }, "Saved");
  note.addEventListener("change", async () => {
    const res = await fetch(`/api/companies/${c.id}/approach`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: note.value }),
    });
    if (res.ok) {
      c.note = note.value;
      saved.hidden = false;
      setTimeout(() => (saved.hidden = true), 1500);
    }
  });

  const remove = el(
    "button",
    {
      type: "button",
      class: "secondary small",
      onclick: async () => {
        if (!confirm(`Remove ${c.name} from your outreach list? It will show up in Search again.`)) return;
        const res = await fetch(`/api/companies/${c.id}/approach`, { method: "DELETE" });
        if (res.ok) {
          rows = rows.filter((r) => r.id !== c.id);
          render();
        }
      },
    },
    "Remove",
  );

  return el(
    "tr",
    { class: "static" },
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
          el("div", { class: "name" }, c.name),
          el("div", { class: "sub" }, [regionNames.of(c.country), c.website_domain].filter(Boolean).join(" · ")),
        ),
      ),
    ),
    el(
      "td",
      { class: "wrap" },
      c.officer
        ? [el("div", {}, c.officer), c.officer_email ? el("a", { href: `mailto:${c.officer_email}`, class: "sub" }, c.officer_email) : null]
        : c.email
          ? [el("div", { class: "sub" }, "General contact"), el("a", { href: `mailto:${c.email}` }, c.email)]
          : el("span", { class: "sub" }, "—"),
    ),
    el("td", {}, fmtDate(c.approached_at)),
    el("td", { class: "wrap note-cell" }, note, saved),
    el("td", { class: "num" }, remove),
  );
}

load();
