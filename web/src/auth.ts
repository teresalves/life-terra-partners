// Single-user login with a signed session cookie (HMAC-SHA256). No session table needed.

export interface AuthEnv {
  ADMIN_USERNAME: string;
  ADMIN_PASSWORD: string;
  SESSION_SECRET: string;
}

const COOKIE = "pf_session";
const SESSION_DAYS = 7;
const enc = new TextEncoder();

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function hmac(secret: string, data: string): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", key, enc.encode(data));
}

/** Constant-time string comparison (hash first so lengths always match). */
async function safeEqual(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  return crypto.subtle.timingSafeEqual(ha, hb);
}

export async function checkCredentials(env: AuthEnv, username: string, password: string): Promise<boolean> {
  if (!env.ADMIN_USERNAME || !env.ADMIN_PASSWORD) return false;
  const [u, p] = await Promise.all([safeEqual(username, env.ADMIN_USERNAME), safeEqual(password, env.ADMIN_PASSWORD)]);
  return u && p;
}

export async function sessionCookie(env: AuthEnv, username: string, secure: boolean): Promise<string> {
  const payload = b64url(enc.encode(JSON.stringify({ u: username, exp: Date.now() + SESSION_DAYS * 86_400_000 })));
  const sig = b64url(await hmac(env.SESSION_SECRET, payload));
  return `${COOKIE}=${payload}.${sig}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86_400}${secure ? "; Secure" : ""}`;
}

export function clearCookie(secure: boolean): string {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}

/** Returns the logged-in username, or null. */
export async function currentUser(env: AuthEnv, req: Request): Promise<string | null> {
  if (!env.SESSION_SECRET) return null;
  const raw = (req.headers.get("Cookie") ?? "")
    .split(/;\s*/)
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  if (!raw) return null;
  const [payload, sig] = raw.split(".");
  if (!payload || !sig) return null;
  try {
    const expected = new Uint8Array(await hmac(env.SESSION_SECRET, payload));
    const given = fromB64url(sig);
    if (given.length !== expected.length || !crypto.subtle.timingSafeEqual(given, expected)) return null;
    const { u, exp } = JSON.parse(new TextDecoder().decode(fromB64url(payload)));
    return typeof u === "string" && typeof exp === "number" && exp > Date.now() ? u : null;
  } catch {
    return null;
  }
}
