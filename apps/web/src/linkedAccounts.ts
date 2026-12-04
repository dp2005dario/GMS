// Cuentas vinculadas en «Mi perfil» (fase 6.2): datos y funciones puras, probados con vitest (sin `window`).
// Las llamadas están en accountApi.ts. Keycloak es quien guarda las vinculaciones (API de cuenta y «broker link»).

/** Lo que devuelve GET /auth/realms/gms/account/linked-accounts: un elemento por proveedor activado. */
export type LinkedAccount = {
  providerAlias: string;
  displayName: string;
  connected: boolean;
  linkedUsername?: string | null;
  guiOrder?: string | null;
};

type Shape = { fill: string; d: string };

/** Logos oficiales de los proveedores (los mismos SVG que el tema de Keycloak, infra/keycloak/themes/gms). */
export const PROVIDER_LOGOS: Record<string, { viewBox: string; shapes: Shape[] }> = {
  google: {
    viewBox: "0 0 48 48",
    shapes: [
      { fill: "#EA4335", d: "M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" },
      { fill: "#4285F4", d: "M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" },
      { fill: "#FBBC05", d: "M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" },
      { fill: "#34A853", d: "M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" },
    ],
  },
  github: {
    viewBox: "0 0 24 24",
    shapes: [
      {
        fill: "#FFFFFF",
        d: "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12",
      },
    ],
  },
  microsoft: {
    viewBox: "0 0 21 21",
    shapes: [
      { fill: "#F25022", d: "M1 1h9v9H1z" },
      { fill: "#7FBA00", d: "M11 1h9v9h-9z" },
      { fill: "#00A4EF", d: "M1 11h9v9H1z" },
      { fill: "#FFB900", d: "M11 11h9v9h-9z" },
    ],
  },
  discord: {
    viewBox: "0 0 24 24",
    shapes: [
      {
        fill: "#5865F2",
        d: "M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189z",
      },
    ],
  },
  gitlab: {
    viewBox: "0 0 24 24",
    shapes: [
      {
        fill: "#FC6D26",
        d: "m23.6004 9.5927-.0337-.0862L20.3.9814a.851.851 0 0 0-.3362-.405.8748.8748 0 0 0-.9997.0539.8748.8748 0 0 0-.29.4399l-2.2055 6.748H7.5375l-2.2057-6.748a.8573.8573 0 0 0-.29-.4412.8748.8748 0 0 0-.9997-.0537.8585.8585 0 0 0-.3362.4049L.4332 9.5015l-.0325.0862a6.0657 6.0657 0 0 0 2.0119 7.0105l.0113.0087.03.0213 4.976 3.7264 2.462 1.8633 1.4995 1.1321a1.0085 1.0085 0 0 0 1.2197 0l1.4995-1.1321 2.4619-1.8633 5.006-3.7489.0125-.01a6.0682 6.0682 0 0 0 2.0094-7.003z",
      },
    ],
  },
};

/**
 * En el orden de la pantalla de acceso. Keycloak 26 ya los manda así (sin el campo guiOrder): si no viene, se respeta
 * el orden recibido (la ordenación es estable).
 */
export function sortAccounts(list: LinkedAccount[]): LinkedAccount[] {
  const order = (a: LinkedAccount) => Number(a.guiOrder ?? "") || 99;
  return [...list].sort((a, b) => order(a) - order(b));
}

/** Cuántas formas de entrar tiene la cuenta: los proveedores vinculados y, si la hay, la contraseña. */
export function canUnlink(list: LinkedAccount[], hasPassword: boolean): boolean {
  return list.filter((a) => a.connected).length + (hasPassword ? 1 : 0) > 1;
}

function base64url(bytes: Uint8Array): string {
  let text = "";
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Enlace de Keycloak para vincular un proveedor a la cuenta con la que ya has iniciado sesión
 * («client initiated account linking»). Keycloak comprueba el hash: sha256(nonce + sesión + cliente + proveedor),
 * así que solo puede pedirlo quien tiene la sesión.
 */
export async function brokerLinkUrl(p: {
  origin: string;
  provider: string;
  sessionId: string;
  clientId: string;
  redirectUri: string;
  nonce: string;
}): Promise<string> {
  const data = new TextEncoder().encode(p.nonce + p.sessionId + p.clientId + p.provider);
  const hash = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", data)));
  const query = new URLSearchParams({
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
    nonce: p.nonce,
    hash,
  });
  return `${p.origin}/auth/realms/gms/broker/${encodeURIComponent(p.provider)}/link?${query}`;
}

/** Al volver de Keycloak tras vincular: qué ha pasado, en una frase (o null si no venimos de vincular). */
export function linkResult(params: URLSearchParams): { ok: boolean; text: string } | null {
  const provider = params.get("vinculada");
  if (!provider) return null;
  const name = PROVIDER_NAMES[provider] ?? provider;
  const error = params.get("error");
  if (!error) return { ok: true, text: `Cuenta de ${name} vinculada: ya puedes entrar con ella.` };
  if (error === "not_logged_in") return { ok: false, text: "Tu sesión había caducado. Vuelve a intentarlo." };
  if (error === "not_allowed") return { ok: false, text: "Tu cuenta no tiene permiso para vincular proveedores." };
  if (error === "access_denied") return { ok: false, text: `Has cancelado la vinculación con ${name}.` };
  return { ok: false, text: `No se pudo vincular ${name} (${error}).` };
}

const PROVIDER_NAMES: Record<string, string> = {
  google: "Google",
  github: "GitHub",
  microsoft: "Microsoft",
  discord: "Discord",
  gitlab: "GitLab",
};

/** Quita de la URL los parámetros de la vuelta de Keycloak, para que un recargar no repita el aviso. */
export function withoutLinkParams(href: string): string {
  const url = new URL(href);
  for (const key of ["vinculada", "error", "perfil"]) url.searchParams.delete(key);
  return url.pathname + (url.search ? url.search : "") + url.hash;
}
