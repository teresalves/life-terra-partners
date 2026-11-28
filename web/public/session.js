// Shared by every logged-in page: sends the user to the login page when the session expires,
// shows who is logged in, and wires the "Log out" button.

const toLogin = () => {
  location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
};

const originalFetch = window.fetch.bind(window);
window.fetch = async (...args) => {
  const res = await originalFetch(...args);
  if (res.status === 401) toLogin();
  return res;
};

document.querySelector("#logout")?.addEventListener("click", async () => {
  await originalFetch("/api/logout", { method: "POST" });
  location.href = "/login";
});

originalFetch("/api/session")
  .then((r) => (r.ok ? r.json() : null))
  .then((s) => {
    const el = document.querySelector("#user-name");
    if (s?.user && el) el.textContent = s.user;
  })
  .catch(() => {});
