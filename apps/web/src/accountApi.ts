// Llamadas a la API de cuenta de Keycloak (fase 6.2): cuentas vinculadas en «Mi perfil».
// El token de la web ya trae la audiencia «account» y el rol «manage-account-links» (los da el realm por defecto).

import { userManager } from "./auth";
import { brokerLinkUrl, type LinkedAccount } from "./linkedAccounts";

const ACCOUNT = "/auth/realms/gms/account";

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const user = await userManager.getUser();
  if (!user || user.expired) throw new Error("Tu sesión ha caducado: vuelve a iniciar sesión");
  return fetch(ACCOUNT + path, {
    ...init,
    headers: { Accept: "application/json", Authorization: `Bearer ${user.access_token}`, ...init.headers },
  });
}

/** Los proveedores activados en GMS y si cada uno está vinculado a tu cuenta. */
export async function linkedAccounts(): Promise<LinkedAccount[]> {
  const response = await call("/linked-accounts");
  if (!response.ok) throw new Error("No se pudieron leer tus cuentas vinculadas");
  return response.json();
}

/** ¿Tu cuenta tiene contraseña? (si no, el último proveedor vinculado no se puede quitar). */
export async function hasPassword(): Promise<boolean> {
  const response = await call("/credentials?type=password");
  if (!response.ok) return true; // ante la duda, que decida Keycloak al desvincular
  const list = (await response.json()) as { type: string; userCredentialMetadatas?: unknown[] }[];
  return list.some((c) => c.type === "password" && (c.userCredentialMetadatas?.length ?? 0) > 0);
}

export async function unlinkAccount(provider: string): Promise<void> {
  const response = await call(`/linked-accounts/${encodeURIComponent(provider)}`, { method: "DELETE" });
  if (!response.ok)
    throw new Error(
      "Keycloak no deja quitarla: es tu única forma de entrar. Ponte antes una contraseña o vincula otro proveedor.",
    );
}

/** Va a Keycloak para vincular el proveedor; al volver, la web reabre «Mi perfil» con el resultado. */
export async function startLink(provider: string): Promise<void> {
  const user = await userManager.getUser();
  const sessionId = user?.profile.sid ?? user?.session_state;
  if (!user || user.expired || !sessionId) throw new Error("Tu sesión ha caducado: vuelve a iniciar sesión");
  const back = new URL(window.location.href);
  back.searchParams.set("perfil", "cuentas");
  back.searchParams.set("vinculada", provider);
  window.location.assign(
    await brokerLinkUrl({
      origin: window.location.origin,
      provider,
      sessionId,
      clientId: "gms-web",
      redirectUri: back.toString(),
      nonce: crypto.randomUUID(),
    }),
  );
}
