const form = document.querySelector("#login");
const error = document.querySelector("#error");
const button = form.querySelector("button");

// Only allow redirects back into this site
const next = new URLSearchParams(location.search).get("next");
const target = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";

// Already logged in? Skip the form.
fetch("/api/session").then((r) => r.ok && location.replace(target));

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  error.hidden = true;
  const data = Object.fromEntries(new FormData(form));
  if (!data.username || !data.password) {
    error.textContent = "Enter your username and password.";
    error.hidden = false;
    return;
  }
  button.disabled = true;
  button.textContent = "Logging in…";
  try {
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (res.ok) return location.replace(target);
    error.textContent = res.status === 401 ? "Wrong username or password." : "Something went wrong. Try again.";
  } catch {
    error.textContent = "Could not reach the server. Check your connection.";
  }
  error.hidden = false;
  button.disabled = false;
  button.textContent = "Log in";
  form.password.select();
});
