import { useEffect, useRef, useState } from "react";

import { hasPassword, linkedAccounts, startLink, unlinkAccount } from "../accountApi";
import { api, type DeletionPlan, type Me } from "../api";
import { deleteLoginAccount, uploadAvatar } from "../auth";
import { canUnlink, sortAccounts, type LinkedAccount } from "../linkedAccounts";
import { avatarFileError, avatarSourceLabel, deletionSummary } from "../profile";
import { Avatar } from "./Avatar";
import { Modal } from "./Dialogs";
import { ProviderLogo } from "./ProviderLogo";

type LinkNotice = { ok: boolean; text: string } | null;

/** Mi perfil: la foto (subir, cambiar, quitar), las cuentas vinculadas y «Borrar mi cuenta». */
export function ProfileDialog({
  me,
  onChange,
  onClose,
  linkNotice = null,
}: {
  me: Me;
  onChange: (me: Me) => void;
  onClose: () => void;
  linkNotice?: LinkNotice;
}) {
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

        {!me.demo && <LinkedAccounts notice={linkNotice} />}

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

/** Proveedores con los que puedes entrar: vincular uno nuevo o quitar uno. Solo salen los que GMS tiene activados. */
function LinkedAccounts({ notice }: { notice: LinkNotice }) {
  const [list, setList] = useState<LinkedAccount[] | null>(null);
  const [password, setPassword] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    Promise.all([linkedAccounts(), hasPassword()])
      .then(([accounts, withPassword]) => {
        setList(sortAccounts(accounts));
        setPassword(withPassword);
      })
      .catch((e) => setError((e as Error).message));
  useEffect(() => {
    load();
  }, []);

  async function link(provider: string) {
    setBusy(provider);
    setError(null);
    try {
      await startLink(provider);
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }

  async function unlink(provider: string) {
    setBusy(provider);
    setError(null);
    try {
      await unlinkAccount(provider);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (list && list.length === 0 && !notice) return null; // GMS aún no tiene proveedores activados
  const removable = list ? canUnlink(list, password) : false;
  return (
    <section className="shell-linked" aria-label="Cuentas para iniciar sesión">
      <h3>Cuentas para iniciar sesión</h3>
      <p className="muted small">
        Vincula otras cuentas para entrar en GMS con cualquiera de ellas.{" "}
        {password ? "También puedes entrar con tu email y tu contraseña." : "Tu cuenta no tiene contraseña."}
      </p>
      {notice && <div className={`notice ${notice.ok ? "ok" : "problem"}`}>{notice.text}</div>}
      {!list && !error && <p className="muted">Mirando tus cuentas…</p>}
      {list && (
        <ul>
          {list.map((a) => (
            <li key={a.providerAlias}>
              <ProviderLogo provider={a.providerAlias} />
              <span className="name">
                <b>{a.displayName}</b>
                <span className="muted small">{a.connected ? (a.linkedUsername ?? "Vinculada") : "Sin vincular"}</span>
              </span>
              {a.connected ? (
                <button
                  className="ghost-button"
                  disabled={busy !== null || !removable}
                  title={removable ? undefined : "Es tu única forma de entrar: no se puede quitar"}
                  onClick={() => unlink(a.providerAlias)}
                >
                  {busy === a.providerAlias ? "Quitando…" : "Desvincular"}
                </button>
              ) : (
                <button className="secondary" disabled={busy !== null} onClick={() => link(a.providerAlias)}>
                  {busy === a.providerAlias ? "Abriendo…" : "Vincular"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <div className="notice problem">{error}</div>}
    </section>
  );
}
