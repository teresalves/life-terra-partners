// "Add company" form on the Search page. On success it emits `company-changed` so the page
// refreshes the results and opens the new company's card.

const $ = (sel) => document.querySelector(sel);
const dialog = $("#add-dialog");
const form = $("#add-form");
const error = $("#add-error");
const submit = $("#add-submit");

const COUNTRIES = "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE GB NO CH IS".split(" ");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// ---------- Fill the selects ----------

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
const countrySelect = $("#add-country");
countrySelect.append(new Option("Choose a country…", ""));
for (const code of COUNTRIES.sort((a, b) => regionNames.of(a).localeCompare(regionNames.of(b)))) {
  countrySelect.append(new Option(regionNames.of(code), code));
}
MONTHS.forEach((m, i) => $("#add-fy").append(new Option(m, String(i + 1))));

let industriesLoaded = false;
async function loadIndustries() {
  if (industriesLoaded) return;
  const rows = await (await fetch("/api/industries")).json();
  const select = $("#add-industry");
  for (const r of rows) {
    select.append(new Option(r.level === "section" ? `${r.code} · ${r.name}` : ` ${r.code} · ${r.name}`, r.code));
  }
  industriesLoaded = true;
}

// ---------- Show / hide dependent fields ----------

function syncDependent() {
  for (const block of form.querySelectorAll("[data-show-if]")) {
    block.hidden = form.elements[block.dataset.showIf].value !== "yes";
  }
  const hasOfficer = form.elements["officer.name"].value.trim() !== "";
  $("#no-officer").hidden = hasOfficer;
  if (hasOfficer) form.elements.no_officer.checked = false;
}
form.addEventListener("input", syncDependent);
form.addEventListener("change", syncDependent);

// ---------- Open / close ----------

$("#add-company").addEventListener("click", async () => {
  form.reset();
  error.hidden = true;
  syncDependent();
  dialog.showModal();
  form.elements.name.focus();
  loadIndustries().catch(() => {});
});
for (const b of dialog.querySelectorAll("[data-close]")) b.addEventListener("click", () => dialog.close());

// ---------- Submit ----------

function payload() {
  const data = {};
  for (const [key, value] of new FormData(form)) {
    const [group, field] = key.split(".");
    if (field) (data[group] ??= {})[field] = value;
    else data[key] = value;
  }
  data.revenue_is_estimate = form.elements.revenue_is_estimate.checked;
  data.officer_status = form.elements.no_officer.checked ? "searched_not_found" : "not_checked";
  delete data.no_officer;
  return data;
}

function showError(message, existingId) {
  error.replaceChildren(message);
  if (existingId) {
    const open = document.createElement("button");
    open.type = "button";
    open.className = "link-button";
    open.textContent = "Open it";
    open.addEventListener("click", () => {
      dialog.close();
      document.dispatchEvent(new CustomEvent("company-changed", { detail: { id: existingId } }));
    });
    error.append(" ", open);
  }
  error.hidden = false;
  error.scrollIntoView({ block: "nearest" });
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  error.hidden = true;
  if (!form.elements.name.value.trim()) return showError("Enter the company name.");
  if (!form.elements.country.value) return showError("Choose a country.");

  submit.disabled = true;
  submit.textContent = "Saving…";
  try {
    const res = await fetch("/api/companies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload()),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      dialog.close();
      document.dispatchEvent(new CustomEvent("company-changed", { detail: { id: body.id } }));
    } else {
      showError(body.error ?? "Could not save the company. Try again.", body.existing_id);
    }
  } catch {
    showError("Could not reach the server. Check your connection.");
  } finally {
    submit.disabled = false;
    submit.textContent = "Save company";
  }
});
