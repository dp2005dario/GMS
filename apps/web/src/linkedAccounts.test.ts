import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import { brokerLinkUrl, canUnlink, linkResult, PROVIDER_LOGOS, sortAccounts, withoutLinkParams } from "./linkedAccounts";

const account = (alias: string, order: string | null, connected = false) => ({
  providerAlias: alias,
  displayName: alias[0].toUpperCase() + alias.slice(1),
  connected,
  guiOrder: order,
});

describe("cuentas vinculadas", () => {
  it("firma el enlace de Keycloak con sha256(nonce + sesión + cliente + proveedor) en base64url", async () => {
    const url = new URL(
      await brokerLinkUrl({
        origin: "http://localhost:8090",
        provider: "github",
        sessionId: "sesion-1",
        clientId: "gms-web",
        redirectUri: "http://localhost:8090/demo?perfil=cuentas&vinculada=github",
        nonce: "n-1",
      }),
    );
    const expected = createHash("sha256").update("n-1sesion-1gms-webgithub").digest("base64url");
    expect(url.pathname).toBe("/auth/realms/gms/broker/github/link");
    expect(url.searchParams.get("hash")).toBe(expected);
    expect(url.searchParams.get("client_id")).toBe("gms-web");
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:8090/demo?perfil=cuentas&vinculada=github");
  });

  it("ordena como la pantalla de acceso", () => {
    const sorted = sortAccounts([account("gitlab", "5"), account("google", "1"), account("otro", null), account("github", "2")]);
    expect(sorted.map((a) => a.providerAlias)).toEqual(["google", "github", "gitlab", "otro"]);
    const asSent = sortAccounts([account("google", null), account("github", null), account("discord", null)]);
    expect(asSent.map((a) => a.providerAlias)).toEqual(["google", "github", "discord"]);
  });

  it("no deja quitar la única forma de entrar", () => {
    const one = [account("google", "1", true), account("github", "2")];
    expect(canUnlink(one, false)).toBe(false);
    expect(canUnlink(one, true)).toBe(true);
    expect(canUnlink([account("google", "1", true), account("github", "2", true)], false)).toBe(true);
  });

  it("cuenta lo que pasó al volver de Keycloak", () => {
    expect(linkResult(new URLSearchParams(""))).toBeNull();
    expect(linkResult(new URLSearchParams("perfil=cuentas&vinculada=discord"))).toEqual({
      ok: true,
      text: "Cuenta de Discord vinculada: ya puedes entrar con ella.",
    });
    expect(linkResult(new URLSearchParams("vinculada=gitlab&error=not_logged_in"))?.ok).toBe(false);
    expect(linkResult(new URLSearchParams("vinculada=github&error=raro"))?.text).toBe("No se pudo vincular GitHub (raro).");
  });

  it("limpia la URL tras el aviso sin tocar lo demás", () => {
    expect(withoutLinkParams("http://localhost:8090/demo/equipo?perfil=cuentas&vinculada=google&x=1#a")).toBe(
      "/demo/equipo?x=1#a",
    );
  });

  it("tiene el logo oficial de los cinco proveedores", () => {
    expect(Object.keys(PROVIDER_LOGOS).sort()).toEqual(["discord", "github", "gitlab", "google", "microsoft"]);
  });
});
