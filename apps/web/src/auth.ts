import { User, UserManager, WebStorageStateStore } from "oidc-client-ts";

// Inicio de sesión con Keycloak: flujo Authorization Code + PKCE, sin secretos en el navegador.
export const userManager = new UserManager({
  authority: `${window.location.origin}/auth/realms/gms`,
  client_id: "gms-web",
  redirect_uri: `${window.location.origin}/callback`,
  post_logout_redirect_uri: `${window.location.origin}/`,
  response_type: "code",
  scope: "openid email profile",
  automaticSilentRenew: true,
  userStore: new WebStorageStateStore({ store: window.sessionStorage }),
});

// ---------- Modo demo: token temporal emitido por la API, sin cuenta ----------
const DEMO_KEY = "gms.demo";
type DemoSession = { token: string; expiresAt: number };

function demoSession(): DemoSession | null {
  try {
    const raw = sessionStorage.getItem(DEMO_KEY);
    const session = raw ? (JSON.parse(raw) as DemoSession) : null;
    return session && session.expiresAt * 1000 > Date.now() + 30_000 ? session : null;
  } catch {
    return null;
  }
}

export function isDemo() {
  return demoSession() !== null;
}

export async function startDemo() {
  const response = await fetch("/api/v1/demo/session", { method: "POST" });
  if (!response.ok) throw new Error("La demo no está disponible ahora mismo");
  const body = (await response.json()) as { access_token: string; expires_at: number; studio: string };
  try {
    sessionStorage.setItem(DEMO_KEY, JSON.stringify({ token: body.access_token, expiresAt: body.expires_at }));
  } catch {
    throw new Error("Tu navegador no permite guardar la sesión de demo");
  }
  return body.studio;
}

function hadDemo() {
  try {
    return sessionStorage.getItem(DEMO_KEY) !== null;
  } catch {
    return false;
  }
}

let renewing: Promise<string> | null = null;

/** Pide un pase de demo nuevo (al caducar, o si la API se reinició y el anterior ya no vale). */
export async function renewDemo(): Promise<string | null> {
  if (!hadDemo()) return null;
  renewing ??= startDemo().finally(() => (renewing = null));
  await renewing;
  return demoSession()?.token ?? null;
}

/** Token para llamar a la API: el de la demo o el de Keycloak. */
export async function accessToken(): Promise<string | null> {
  const demo = demoSession();
  if (demo) return demo.token;
  if (hadDemo()) return renewDemo();
  const user = await userManager.getUser();
  return user && !user.expired ? user.access_token : null;
}

export function login(register = false) {
  // prompt=create abre directamente el formulario de registro de Keycloak.
  return userManager.signinRedirect(register ? { prompt: "create" } : undefined);
}

export function leaveDemo() {
  try {
    sessionStorage.removeItem(DEMO_KEY);
  } catch {
    /* nada que borrar */
  }
}

export function logout() {
  if (isDemo()) {
    leaveDemo();
    window.location.href = "/";
    return Promise.resolve();
  }
  return userManager.signoutRedirect();
}

export async function currentUser(): Promise<User | DemoSession | null> {
  const demo = demoSession();
  if (demo) return demo;
  const user = await userManager.getUser();
  return user && !user.expired ? user : null;
}

/**
 * Tras borrar la cuenta en GMS: Keycloak pide confirmación y borra también el inicio de sesión
 * (acción «delete_account», activada con infra/keycloak/clients/sync.sh). Vuelve a la portada.
 */
export async function deleteLoginAccount() {
  await userManager.removeUser();
  return userManager.signinRedirect({ extraQueryParams: { kc_action: "delete_account" } });
}

/** Sube una foto de perfil (el cuerpo es la propia imagen). */
export async function uploadAvatar(file: File): Promise<Response> {
  const token = await accessToken();
  return fetch("/api/v1/me/avatar", {
    method: "PUT",
    headers: { "Content-Type": file.type, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: file,
  });
}
