/**
 * Session handling for the console.
 *
 * The API returns `access_token` and `refresh_token` in the response *body*
 * (see `/v1/auth/exchange`), not as httpOnly cookies. That means the browser
 * must hold them itself and send `Authorization: Bearer`, and `credentials:
 * "include"` does nothing — there is no cookie to include.
 *
 * Storage is `localStorage`, which is readable by any script that achieves XSS
 * on this origin. That is a real weakness and the honest trade for a
 * static-first console against a bearer-token API: this site is a multi-page
 * static build, so an in-memory-only token would be destroyed by every
 * navigation. Mitigations that *are* in place: the access token is short-lived
 * (15 minutes), refresh tokens are single-use with reuse detection server-side,
 * and the nginx config sets a restrictive header set.
 *
 * Moving to httpOnly, SameSite=Strict cookies would remove this exposure and
 * requires an API change — tracked in docs/auth.md.
 */

const ACCESS_KEY = "onrup.access_token";
const REFRESH_KEY = "onrup.refresh_token";
const EXPIRY_KEY = "onrup.access_expires_at";
const TENANT_KEY = "onrup.tenant_id";

export const baseUrl =
  import.meta.env.PUBLIC_ONRUP_API_BASE_URL?.replace(/\/$/, "") ??
  "http://localhost:8080";

export interface Session {
  accessToken: string;
  refreshToken: string;
  tenantId?: string;
  expiresAt: number;
}

export class AuthError extends Error {}

export function saveSession(input: {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  tenant_id?: string;
}): void {
  localStorage.setItem(ACCESS_KEY, input.access_token);
  localStorage.setItem(REFRESH_KEY, input.refresh_token);
  // Renew a minute early so a request never leaves with a token that expires
  // in flight.
  localStorage.setItem(
    EXPIRY_KEY,
    String(Date.now() + Math.max(0, input.expires_in - 60) * 1000),
  );
  if (input.tenant_id) localStorage.setItem(TENANT_KEY, input.tenant_id);
}

export function clearSession(): void {
  for (const key of [ACCESS_KEY, REFRESH_KEY, EXPIRY_KEY, TENANT_KEY]) {
    localStorage.removeItem(key);
  }
}

export function currentSession(): Session | null {
  const accessToken = localStorage.getItem(ACCESS_KEY);
  const refreshToken = localStorage.getItem(REFRESH_KEY);
  if (!accessToken || !refreshToken) return null;
  return {
    accessToken,
    refreshToken,
    tenantId: localStorage.getItem(TENANT_KEY) ?? undefined,
    expiresAt: Number(localStorage.getItem(EXPIRY_KEY) ?? 0),
  };
}

export function isSignedIn(): boolean {
  return currentSession() !== null;
}

/** Redirect to the login page, remembering where the user was headed. */
export function redirectToLogin(): void {
  const next = window.location.pathname + window.location.search;
  const target = next === "/login" ? "/login" : `/login?next=${encodeURIComponent(next)}`;
  window.location.replace(target);
}

// A single in-flight refresh shared by every caller. Without this, a page that
// fires four requests on load performs four refreshes; because refresh tokens
// are single-use with reuse detection, three of them would look like token
// theft and the server would revoke the whole session.
let refreshInFlight: Promise<Session> | null = null;

async function refreshSession(): Promise<Session> {
  if (refreshInFlight) return refreshInFlight;

  const session = currentSession();
  if (!session) throw new AuthError("not signed in");

  refreshInFlight = (async () => {
    const response = await fetch(`${baseUrl}/v1/auth/refresh`, {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({refresh_token: session.refreshToken}),
    });
    if (!response.ok) {
      clearSession();
      throw new AuthError("session expired");
    }
    const body = await response.json();
    saveSession({...body, tenant_id: session.tenantId});
    const renewed = currentSession();
    if (!renewed) throw new AuthError("session expired");
    return renewed;
  })();

  try {
    return await refreshInFlight;
  } finally {
    refreshInFlight = null;
  }
}

async function accessToken(): Promise<string> {
  const session = currentSession();
  if (!session) throw new AuthError("not signed in");
  if (Date.now() < session.expiresAt) return session.accessToken;
  const renewed = await refreshSession();
  return renewed.accessToken;
}

/**
 * Fetch with the bearer token attached, refreshing once on a 401.
 *
 * The retry exists because a token can be rejected even when it looks locally
 * valid — clock skew, or a key rotation on the server.
 */
export async function authFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const send = async (token: string) =>
    fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        ...(init.body ? {"Content-Type": "application/json"} : {}),
        ...init.headers,
        Authorization: `Bearer ${token}`,
      },
    });

  let response = await send(await accessToken());
  if (response.status === 401) {
    const renewed = await refreshSession();
    response = await send(renewed.accessToken);
  }
  return response;
}

/** `authFetch` plus JSON decoding and the API's error envelope. */
export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await authFetch(path, init);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error?.message ?? `Request failed (${response.status})`);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export async function signOut(): Promise<void> {
  const session = currentSession();
  if (session) {
    // Best effort: the local session is cleared either way, so a network
    // failure here cannot strand the user in a signed-in-looking state.
    await fetch(`${baseUrl}/v1/auth/logout`, {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({refresh_token: session.refreshToken}),
    }).catch(() => undefined);
  }
  clearSession();
  window.location.href = "/login";
}

/**
 * Guard for a page that requires a session. Call at the top of a page script;
 * returns false when it has started a redirect, so the caller can bail out.
 */
export function requireSession(): boolean {
  if (isSignedIn()) return true;
  redirectToLogin();
  return false;
}
