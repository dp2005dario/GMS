import { useEffect, useRef, useState } from "react";

import { api, type DeletionPlan, type Me } from "../api";
import { deleteLoginAccount, uploadAvatar } from "../auth";
import { avatarFileError, avatarSourceLabel, deletionSummary } from "../profile";
import { Avatar } from "./Avatar";
import { Modal } from "./Dialogs";

/** Mi perfil: la foto (subir, cambiar, quitar) y «Borrar mi cuenta». */
export function ProfileDialog({ me, onChange, onClose }: { me: Me; onChange: (me: Me) => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  async function upload(chosen: File | undefined) {
    if (!chosen) return;
    const problem = avatarFileError(chosen);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const response = await uploadAvatar(chosen);
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof body.detail === "string" ? body.detail : "No se pudo subir la foto");
      onChange(body as Me);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      onChange(await api.removeAvatar());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Mi perfil" onClose={onClose}>
      <div className="shell-profile">
        <div className="shell-profile-photo">
          <Avatar name={me.display_name} photo={me.avatar_url} size={88} />
          <div className="who">
            <b>{me.display_name}</b>
            <span className="muted">{me.email}</span>
            <span className="muted small">Foto: {avatarSourceLabel(me.avatar_source)}</span>
          </div>
        </div>

        {me.demo ? (
          <p className="muted">
            En la demo todos entráis con la misma cuenta de visitante, así que aquí no se sube ninguna foto. Crea tu
            estudio y tendrás la tuya: la de Google o GitHub si entras con ellos, o la que subas.
          </p>
        ) : (
          <div
            className={`shell-profile-drop${over ? " over" : ""}`}
            onDragOver={(e) => (e.preventDefault(), setOver(true))}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              upload(e.dataTransfer.files[0]);
            }}
          >
            Arrastra aquí una foto o elige un archivo (PNG, JPEG, WebP o GIF, hasta 5 MB). Se recorta en cuadrado y se
            guarda en GMS: nadie ve tu foto original.
            <div className="shell-profile-actions">
              <input
                ref={file}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                hidden
                onChange={(e) => upload(e.target.files?.[0])}
              />
              <button className="primary" disabled={busy} onClick={() => file.current?.click()}>
                {busy ? "Guardando…" : me.avatar_url ? "Cambiar foto" : "Subir foto"}
              </button>
              {me.avatar_url && (
                <button className="secondary" disabled={busy} onClick={remove}>
                  Quitar foto
                </button>
              )}
            </div>
          </div>
        )}
        {error && <div className="notice problem">{error}</div>}

        {!me.demo && (deleting ? <DeleteAccount me={me} onCancel={() => setDeleting(false)} /> : (
          <button className="ghost-button" onClick={() => setDeleting(true)}>
            Borrar mi cuenta…
          </button>
        ))}
      </div>
    </Modal>
  );
}

function DeleteAccount({ me, onCancel }: { me: Me; onCancel: () => void }) {
  const [plan, setPlan] = useState<DeletionPlan | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .deletionPlan()
      .then(setPlan)
      .catch((e) => setError((e as Error).message));
  }, []);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await api.deleteAccount();
      await deleteLoginAccount();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const summary = plan && deletionSummary(plan);
  return (
    <section className="shell-danger-zone" aria-label="Borrar mi cuenta">
      <h3>Borrar mi cuenta</h3>
      {!summary && !error && <p className="muted">Mirando tus estudios…</p>}
      {summary && (
        <ul>
          {summary.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {summary && !summary.blocked && (
        <label>
          Para confirmar, escribe tu email
          <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" placeholder={me.email} />
        </label>
      )}
      {error && <div className="notice problem">{error}</div>}
      <div className="form-actions">
        <button className="secondary" onClick={onCancel} disabled={busy}>
          Cancelar
        </button>
        {summary && !summary.blocked && (
          <button
            className="danger"
            disabled={busy || typed.trim().toLowerCase() !== me.email.toLowerCase()}
            onClick={confirm}
          >
            {busy ? "Borrando…" : "Borrar mi cuenta para siempre"}
          </button>
        )}
      </div>
    </section>
  );
}
