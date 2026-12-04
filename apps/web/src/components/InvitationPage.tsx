import { useEffect, useState } from "react";

import { currentUser, isDemo, leaveDemo, login } from "../auth";
import { accessLabel, type InvitationPreview } from "../team";
import { teamApi } from "../teamApi";

// El secreto llega en el fragmento (#t=…), que no viaja al servidor. Se guarda en sessionStorage para no perderlo
// al ir a Keycloak a iniciar sesión o crear la cuenta, y se borra de la barra de direcciones.
const KEY = "gms.invitation";

export function pendingInvitation(): string | null {
  try {
    return window.sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function takeToken(): string | null {
  const match = window.location.hash.match(/[#&]t=([A-Za-z0-9_-]+)/);
  if (match) {
    window.sessionStorage.setItem(KEY, match[1]);
    window.history.replaceState(null, "", "/invitacion");
    return match[1];
  }
  return pendingInvitation();
}

export function InvitationPage() {
  const [token] = useState(takeToken);
  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const [signedIn, setSignedIn] = useState<"no" | "yes" | "demo" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) return;
    teamApi.preview(token).then(setPreview).catch((e) => setError(e.message));
    currentUser().then((u) => setSignedIn(!u ? "no" : isDemo() ? "demo" : "yes"));
  }, [token]);

  async function accept() {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      const studio = await teamApi.accept(token);
      window.sessionStorage.removeItem(KEY);
      window.location.href = `/${studio.slug}/equipo`;
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const forget = () => {
    window.sessionStorage.removeItem(KEY);
    window.location.href = "/";
  };

  let body;
  if (!token) body = <p className="muted">Este enlace no trae ninguna invitación. Pide a tu equipo que te lo mande otra vez.</p>;
  else if (!preview) body = error ? <div className="notice problem">{error}</div> : <p className="muted">Comprobando el enlace…</p>;
  else {
    const usable = preview.status === "pending" && !preview.demo;
    const until = accessLabel(preview.access_until);
    body = (
      <>
        <p>
          {preview.invited_by ? <b>{preview.invited_by}</b> : "Alguien"} te invita a <b>{preview.studio}</b> como{" "}
          <b>{preview.role_label}</b>.
        </p>
        {(preview.games || until) && (
          <p className="pass active">
            Pase de freelance{preview.games ? ` · ${preview.games.join(", ")}` : ""}
            {until ? ` · ${until}` : ""}
          </p>
        )}
        {preview.status !== "pending" && (
          <div className="notice problem">
            {preview.status === "accepted"
              ? "Este enlace ya se usó."
              : preview.status === "revoked"
                ? "Esta invitación se ha revocado."
                : "Esta invitación ha caducado."}{" "}
            Pide otra a quien te invitó.
          </div>
        )}
        {preview.demo && (
          <div className="notice">Es una invitación de ejemplo del estudio de demo: se ve, pero no sirve para entrar.</div>
        )}
        {error && <div className="notice problem">{error}</div>}
        {usable && signedIn === "yes" && (
          <div className="form-actions">
            <button className="primary" onClick={accept} disabled={busy}>
              {busy ? "Entrando…" : `Unirme a ${preview.studio}`}
            </button>
          </div>
        )}
        {usable && signedIn === "no" && (
          <>
            <p className="muted">Inicia sesión o crea tu cuenta (es gratis); al volver entrarás directamente.</p>
            <div className="form-actions">
              <button className="primary" onClick={() => login(true)}>
                Crear cuenta
              </button>
              <button className="secondary" onClick={() => login()}>
                Ya tengo cuenta
              </button>
            </div>
          </>
        )}
        {usable && signedIn === "demo" && (
          <>
            <p className="muted">Ahora mismo estás en la demo. Sal de ella y entra con tu cuenta para aceptar.</p>
            <div className="form-actions">
              <button className="primary" onClick={() => (leaveDemo(), login(true))}>
                Salir de la demo y crear cuenta
              </button>
            </div>
          </>
        )}
      </>
    );
  }

  return (
    <div className="welcome">
      <div className="welcome-card invitation-card">
        <img src="/favicon.svg" alt="" className="welcome-logo" />
        <h1>Invitación a GMS</h1>
        {body}
        <button className="ghost-button" onClick={forget}>
          No, gracias
        </button>
      </div>
    </div>
  );
}
