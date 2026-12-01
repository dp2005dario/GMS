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

export function login(register = false) {
  // prompt=create abre directamente el formulario de registro de Keycloak.
  return userManager.signinRedirect(register ? { prompt: "create" } : undefined);
}

export function logout() {
  return userManager.signoutRedirect();
}

export async function currentUser(): Promise<User | null> {
  const user = await userManager.getUser();
  return user && !user.expired ? user : null;
}
