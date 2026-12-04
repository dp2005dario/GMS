// Diálogos de la pantalla 9: ficha de una persona, salida segura, limpieza de permisos e invitaciones.
import { useEffect, useState } from "react";

import type { Studio } from "../../api";
import { PRESENCE_LABEL, zoneStates } from "../../building";
import { relativeTime, timeUntil } from "../../format";
import { can } from "../../permissions";
import { accessLabel, canEdit, type AccessReview, type Invitation, type Matrix, type Member, type Offboarding, type Role } from "../../team";
import { teamApi } from "../../teamApi";
import { Avatar } from "../Avatar";
import { Modal } from "../Dialogs";
import { LockIcon } from "../Icons";
import { memberLine } from "./parts";

type Notify = (tone: "stable" | "problem" | "info" | "growing", message: string) => void;

export function MemberDialog({
  studio,
  member,
  matrix,
  onClose,
  onEdit,
  onOffboard,
  onLeave,
}: {
  studio: Studio;
  member: Member;
  matrix: Matrix | null;
  onClose: () => void;
  onEdit: () => void;
  onOffboard: () => void;
  onLeave: () => void;
}) {
  const manage = can(studio, "team.manage") && canEdit(studio.role as Role | null, member);
  const states = matrix ? zoneStates(matrix, member.role, Boolean(member.game_ids)) : {};
  return (
    <Modal title={member.name} onClose={onClose}>
      <div className="modal-form shell-member-sheet">
        <div className="shell-member-head">
          <Avatar name={member.name} photo={member.avatar_url} size={64} />
          <div>
            <b>{member.name}</b>
            <p>{memberLine(member, matrix)} · {matrix?.roles.find((r) => r.key === member.role)?.label}</p>
            <p className="muted small">
              {member.presence ? PRESENCE_LABEL[member.presence] : "No comparte su disponibilidad"} · en el equipo{" "}
              {relativeTime(member.joined_at)}
              {member.invited_by ? ` · invitado por ${member.invited_by}` : ""}
            </p>
          </div>
        </div>
        {(member.game_ids || member.expires_at) && (
          <div className="notice">
            <b>Pase de freelance</b>
            {member.task ? ` · ${member.task}` : ""}
            <br />
            {member.games ? `Solo ${member.games.join(", ")}` : "Todos los juegos"}
            {member.expires_at ? ` · ${member.status === "expired" ? "caducado" : accessLabel(member.expires_at)}` : ""}
            <br />
            <span className="small">
              Al caducar pierde el acceso solo y sus entregas ({member.deliveries ?? 0}) pasan a quien le invitó. Su autoría
              no cambia.
            </span>
          </div>
        )}
        <div>
          <h3 className="shell-sim-sub">Plantas que abre</h3>
          <ul className="shell-sim-doors">
            {matrix?.zones.map((z) => (
              <li key={z.key} className={states[z.key]}>
                <LockIcon size={18} open={states[z.key] === "open"} /> <span>{z.label}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="muted small">Responsable de {member.deliveries ?? 0} assets · {member.email}</p>
        <div className="form-actions">
          {member.you && (
            <button className="ghost-button remove" onClick={onLeave}>
              Salir del estudio
            </button>
          )}
          {manage && (
            <>
              <button className="secondary" onClick={onEdit}>
                Cambiar acceso
              </button>
              {member.role !== "owner" && (
                <button className="ghost-button remove" onClick={onOffboard}>
                  Salida segura…
                </button>
              )}
            </>
          )}
          <button className="primary" onClick={onClose}>
            Hecho
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function OffboardDialog({
  studio,
  member,
  onClose,
  onDone,
}: {
  studio: Studio;
  member: Member;
  onClose: () => void;
  onDone: () => void;
}) {
  const [plan, setPlan] = useState<Offboarding | null>(null);
  const [to, setTo] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    teamApi
      .offboarding(studio.id, member.user_id)
      .then((p) => {
        setPlan(p);
        setTo(p.reassign_to[0]?.user_id ?? "");
      })
      .catch((e) => setError(e.message));
  }, [studio.id, member.user_id]);

  async function go() {
    setBusy(true);
    setError(null);
    try {
      await teamApi.offboard(studio.id, member.user_id, plan?.assets.length ? to : null);
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title={`Salida segura de ${member.name}`} onClose={onClose}>
      <div className="modal-form">
        {!plan && !error && <p className="muted">Preparando el plan…</p>}
        {plan && (
          <>
            <ul className="shell-plan">
              <li>
                <b>Se revoca su acceso</b> al estudio entero, al momento.
              </li>
              <li>
                <b>{plan.invitations}</b> {plan.invitations === 1 ? "invitación suya pendiente se revoca" : "invitaciones suyas pendientes se revocan"}.
              </li>
              <li>
                <b>{plan.assets.length}</b> {plan.assets.length === 1 ? "asset pasa" : "assets pasan"} a otra persona
                {plan.assets.length > 0 ? `: ${plan.assets.slice(0, 4).map((a) => a.name).join(", ")}${plan.assets.length > 4 ? "…" : ""}` : ""}.
              </li>
              {plan.pending_approvals && <li>Sus propuestas pendientes siguen esperando: otra persona las aprueba o rechaza.</li>}
            </ul>
            {plan.assets.length > 0 && (
              <label>
                Quién se hace responsable de sus assets
                <select value={to} onChange={(e) => setTo(e.target.value)}>
                  {plan.reassign_to.map((c) => (
                    <option key={c.user_id} value={c.user_id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="notice">
              <b>Se conserva:</b> {plan.keeps.join(". ")}. La crónica registra la salida.
            </div>
          </>
        )}
        {error && <div className="notice problem">{error}</div>}
        <div className="form-actions">
          <button className="secondary" onClick={onClose}>
            Cancelar
          </button>
          <button className="primary danger" disabled={!plan || busy || (plan.assets.length > 0 && !to)} onClick={go}>
            {busy ? "Aplicando…" : "Aplicar la salida segura"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function ReviewDialog({
  studio,
  review,
  members,
  onClose,
  onChanged,
  onEdit,
  notify,
}: {
  studio: Studio;
  review: AccessReview;
  members: Member[];
  onClose: () => void;
  onChanged: () => void;
  onEdit: (m: Member) => void;
  notify: Notify;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  async function act(id: string, fn: () => Promise<unknown>, done: string) {
    setBusy(id);
    try {
      await fn();
      notify("stable", done);
      onChanged();
    } catch (e) {
      notify("problem", (e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  return (
    <Modal title="Limpieza de permisos" onClose={onClose}>
      <div className="modal-form">
        <p className="muted small">
          Permisos que nadie ha usado en 30 días y pases que caducan esta semana. GMS solo mira si se usó cada permiso
          (por la crónica), nunca qué hace nadie.
        </p>
        {review.items.length === 0 && <p>Todo al día.</p>}
        <ul className="shell-review">
          {review.items.map((item) => {
            const member = members.find((m) => m.user_id === item.user_id);
            return (
              <li key={`${item.kind}-${item.user_id}`}>
                <Avatar name={item.name} photo={item.avatar_url} size={36} />
                <div>
                  <b>{item.name}</b>
                  {item.kind === "unused" ? (
                    <p className="small">
                      Sin usar: {item.zone_labels.join(", ")}.{" "}
                      {item.suggestion_label
                        ? `Le basta con ${item.suggestion_label.toLowerCase()}.`
                        : "Ningún rol más ligero le deja hacer lo que sí usa."}
                    </p>
                  ) : (
                    <p className="small">Su pase caduca {timeUntil(item.expires_at)}.</p>
                  )}
                </div>
                <div className="shell-review-actions">
                  {item.kind === "unused" && item.suggestion && (
                    <button
                      className="secondary"
                      disabled={busy !== null}
                      onClick={() =>
                        act(item.user_id, () => teamApi.updateMember(studio.id, item.user_id, { role: item.suggestion! }), `${item.name} pasa a ${item.suggestion_label}`)
                      }
                    >
                      Bajar a {item.suggestion_label}
                    </button>
                  )}
                  {item.kind === "unused" && (
                    <button
                      className="ghost-button"
                      disabled={busy !== null}
                      onClick={() => act(item.user_id, () => teamApi.reviewed(studio.id, item.user_id), `${item.name} se queda como está (30 días)`)}
                    >
                      Se queda como está
                    </button>
                  )}
                  {item.kind === "expiring" && member && (
                    <button className="secondary" onClick={() => onEdit(member)}>
                      Renovar o cambiar
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="form-actions">
          <button className="primary" onClick={onClose}>
            Hecho
          </button>
        </div>
      </div>
    </Modal>
  );
}

const INVITATION_STATUS: Record<Invitation["status"], string> = {
  pending: "Pendiente",
  accepted: "Aceptada",
  revoked: "Revocada",
  expired: "Caducada",
};

export function InvitationsDialog({
  invitations,
  matrix,
  onRevoke,
  onClose,
}: {
  invitations: Invitation[];
  matrix: Matrix | null;
  onRevoke: (inv: Invitation) => void;
  onClose: () => void;
}) {
  return (
    <Modal title="Invitaciones" onClose={onClose}>
      <div className="modal-form">
        {invitations.length === 0 && <p className="muted">Aún no has invitado a nadie.</p>}
        <ul className="shell-review">
          {invitations.map((inv) => (
            <li key={inv.id}>
              <div>
                <b>{inv.note ?? "Sin nota"}</b>
                <p className="small">
                  {matrix?.roles.find((r) => r.key === inv.role)?.label ?? inv.role}
                  {inv.task ? ` · ${inv.task}` : ""}
                  {inv.games ? ` · ${inv.games.join(", ")}` : ""}
                  {inv.access_until ? ` · ${accessLabel(inv.access_until)}` : ""}
                </p>
                <p className="muted small">
                  {INVITATION_STATUS[inv.status]}
                  {inv.status === "pending" ? ` · el enlace caduca ${timeUntil(inv.expires_at)}` : ""}
                  {inv.sent_to ? ` · enviada a ${inv.sent_to}` : ""} · por {inv.created_by ?? "—"}, {relativeTime(inv.created_at)}
                </p>
              </div>
              <div className="shell-review-actions">
                {inv.status === "pending" && (
                  <button className="ghost-button remove" onClick={() => onRevoke(inv)}>
                    Revocar
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
        <div className="form-actions">
          <button className="primary" onClick={onClose}>
            Hecho
          </button>
        </div>
      </div>
    </Modal>
  );
}
