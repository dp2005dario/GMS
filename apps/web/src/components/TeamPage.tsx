import { useEffect, useMemo, useState, type FormEvent } from "react";

import type { Game, Studio } from "../api";
import { relativeTime, timeUntil } from "../format";
import {
  accessLabel,
  AUDIT_FILTERS,
  canEdit,
  describe,
  grantableRoles,
  invitationUrl,
  type AuditEntry,
  type ChainCheck,
  type Invitation,
  type InvitationCreated,
  type Matrix,
  type Member,
  type Role,
} from "../team";
import { can } from "../permissions";
import { teamApi } from "../teamApi";
import { Avatar } from "./Avatar";
import { Modal } from "./Dialogs";
import { CopyIcon, PlusIcon } from "./Icons";
import { ScreenHeader } from "./ScreenHeader";
import type { Toast } from "./Toasts";

type ToastTone = Toast["tone"];

type Tab = "members" | "invitations" | "matrix" | "chronicle";
type Props = {
  studio: Studio;
  games: Game[];
  refreshKey: number;
  notify: (tone: ToastTone, message: string) => void;
};

const INVITATION_STATUS: Record<Invitation["status"], { label: string; tone: string }> = {
  pending: { label: "Pendiente", tone: "stable" },
  accepted: { label: "Aceptada", tone: "muted" },
  revoked: { label: "Revocada", tone: "problem" },
  expired: { label: "Caducada", tone: "muted" },
};

/** Equipo del estudio: miembros y pases, invitaciones por enlace, matriz de permisos y crónica. */
export function TeamPage({ studio, games, refreshKey, notify }: Props) {
  const role = studio.role as Role | null;
  const allowed = can(studio, "team.view");
  const lead = can(studio, "team.invite");
  const [tab, setTab] = useState<Tab>("members");
  const [matrix, setMatrix] = useState<Matrix | null>(null);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invitations, setInvitations] = useState<Invitation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<Member | null>(null);
  const [created, setCreated] = useState<InvitationCreated | null>(null);

  useEffect(() => {
    teamApi.permissions().then(setMatrix).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!allowed) return;
    let alive = true;
    teamApi
      .members(studio.id)
      .then((m) => alive && (setMembers(m), setError(null)))
      .catch((e) => alive && setError(e.message));
    if (lead) teamApi.invitations(studio.id).then((i) => alive && setInvitations(i)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [studio.id, allowed, lead, refreshKey]);

  const roleLabel = (r: string) => matrix?.roles.find((x) => x.key === r)?.label ?? r;
  const pending = (invitations ?? []).filter((i) => i.status === "pending").length;
  const passes = (members ?? []).filter((m) => m.game_ids || m.expires_at).length;

  async function remove(m: Member) {
    const leaving = m.you;
    const question = leaving ? `¿Salir de ${studio.name}?` : `¿Quitar a ${m.name} del equipo?`;
    if (!window.confirm(question)) return;
    try {
      await teamApi.removeMember(studio.id, m.user_id);
      if (leaving) window.location.href = "/";
      else {
        setMembers((list) => list?.filter((x) => x.user_id !== m.user_id) ?? null);
        notify("info", `${m.name} ya no está en el equipo`);
      }
    } catch (e) {
      notify("problem", (e as Error).message);
    }
  }

  async function revoke(inv: Invitation) {
    try {
      const updated = await teamApi.revoke(studio.id, inv.id);
      setInvitations((list) => list?.map((i) => (i.id === inv.id ? updated : i)) ?? null);
      notify("info", "Invitación revocada: el enlace ya no sirve");
    } catch (e) {
      notify("problem", (e as Error).message);
    }
  }

  if (!allowed) return <NoTeamAccess studio={studio} games={games} />;

  return (
    <section className="panel team">
      <ScreenHeader
        icon="team"
        title={`Equipo de ${studio.name}`}
        subtitle={
          <>
            {members ? `${members.length} personas · ${passes} con pase de freelance` : "Cargando…"}
            {lead && invitations ? ` · ${pending} invitaciones pendientes` : ""}
          </>
        }
        center={
          <div className="platform-tabs" role="tablist" aria-label="Sección">
            {(
              [
                ["members", "Miembros"],
                ...(lead ? [["invitations", "Invitaciones"]] : []),
                ["matrix", "Permisos"],
                ["chronicle", "Crónica"],
              ] as [Tab, string][]
            ).map(([key, label]) => (
              <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>
                {label}
              </button>
            ))}
          </div>
        }
        right={
          lead && (
            <button className="primary invite-button" onClick={() => setInviting(true)}>
              <PlusIcon size={16} /> Invitar
            </button>
          )
        }
      />
      {error && <div className="notice problem">{error}</div>}

      {tab === "members" && (
        <div className="table-wrap">
          <table className="builds">
            <thead>
              <tr>
                <th>Persona</th>
                <th>Rol</th>
                <th>Acceso</th>
                <th>Entró</th>
                <th className="actions" />
              </tr>
            </thead>
            <tbody>
              {(members ?? []).map((m) => {
                const until = accessLabel(m.expires_at);
                return (
                  <tr key={m.user_id} className={m.status === "expired" ? "expired" : ""}>
                    <td>
                      <div className="person-cell">
                        <Avatar name={m.name} photo={m.avatar_url} size={32} />
                        <div>
                          <div className="strong">
                            {m.name} {m.you && <span className="chip small">tú</span>}
                          </div>
                          <div className="muted small">
                            {m.email}
                            {m.note ? ` · ${m.note}` : ""}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>{roleLabel(m.role)}</td>
                    <td>
                      {m.games || until ? (
                        <span className={`pass ${m.status}`} title={m.invited_by ? `Invitado por ${m.invited_by}` : undefined}>
                          {m.status === "expired" ? "Pase caducado" : "Pase"}
                          {m.games ? ` · ${m.games.join(", ")}` : " · todos los juegos"}
                          {until ? ` · ${until}` : ""}
                        </span>
                      ) : (
                        <span className="muted">Todo el estudio</span>
                      )}
                    </td>
                    <td className="muted">{relativeTime(m.joined_at)}</td>
                    <td className="actions row-actions">
                      {can(studio, "team.manage") && canEdit(role, m) && (
                        <button className="ghost-button" onClick={() => setEditing(m)}>
                          Cambiar
                        </button>
                      )}
                      {((can(studio, "team.manage") && canEdit(role, m)) || m.you) && (
                        <button className="ghost-button remove" onClick={() => remove(m)}>
                          {m.you ? "Salir" : "Quitar"}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {tab === "invitations" && lead && (
        <div className="table-wrap">
          {invitations && invitations.length === 0 ? (
            <div className="empty">
              <p className="muted">Aún no has invitado a nadie. Un enlace por persona: de un solo uso y con caducidad.</p>
            </div>
          ) : (
            <table className="builds">
              <thead>
                <tr>
                  <th>Para</th>
                  <th>Rol y acceso</th>
                  <th>Estado</th>
                  <th>Creada</th>
                  <th className="actions" />
                </tr>
              </thead>
              <tbody>
                {(invitations ?? []).map((inv) => {
                  const st = INVITATION_STATUS[inv.status];
                  return (
                    <tr key={inv.id}>
                      <td>
                        <div className="strong">{inv.note ?? "Sin nota"}</div>
                        <div className="muted small">por {inv.created_by ?? "—"}</div>
                      </td>
                      <td>
                        {roleLabel(inv.role)}
                        {(inv.games || inv.access_until) && (
                          <div className="muted small">
                            Pase{inv.games ? ` · ${inv.games.join(", ")}` : ""}
                            {inv.access_until ? ` · ${accessLabel(inv.access_until)}` : ""}
                          </div>
                        )}
                      </td>
                      <td>
                        <span className={`status ${st.tone}`}>
                          <span className="dot" />
                          {st.label}
                        </span>
                        <div className="muted small">
                          {inv.status === "accepted" && inv.accepted_by
                            ? `${inv.accepted_by}, ${relativeTime(inv.accepted_at!)}`
                            : inv.status === "pending"
                              ? `El enlace caduca ${timeUntil(inv.expires_at)}`
                              : ""}
                        </div>
                      </td>
                      <td className="muted">{relativeTime(inv.created_at)}</td>
                      <td className="actions">
                        {inv.status === "pending" && (
                          <button className="ghost-button remove" onClick={() => revoke(inv)}>
                            Revocar
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === "matrix" && matrix && <PermissionMatrix matrix={matrix} mine={role} limited={Boolean(studio.game_ids)} />}
      {tab === "chronicle" && (
        <Chronicle studio={studio} members={members ?? []} verify={can(studio, "audit.verify")} refreshKey={refreshKey} />
      )}

      {inviting && matrix && (
        <InviteDialog
          studio={studio}
          games={games}
          matrix={matrix}
          role={role}
          onClose={() => setInviting(false)}
          onCreated={(inv) => {
            setInviting(false);
            setCreated(inv);
            setInvitations((list) => [inv, ...(list ?? [])]);
            setTab("invitations");
          }}
        />
      )}
      {created && <CreatedLink invitation={created} studio={studio} onClose={() => setCreated(null)} notify={notify} />}
      {editing && matrix && (
        <EditMember
          studio={studio}
          games={games}
          matrix={matrix}
          role={role}
          member={editing}
          onClose={() => setEditing(null)}
          onSaved={(m) => {
            setMembers((list) => list?.map((x) => (x.user_id === m.user_id ? m : x)) ?? null);
            setEditing(null);
            notify("stable", `Acceso de ${m.name} actualizado`);
          }}
        />
      )}
    </section>
  );
}

/** Para quien entra en /equipo sin permiso (un pase de freelance): qué tiene y a quién pedir lo demás. */
function NoTeamAccess({ studio, games }: { studio: Studio; games: Game[] }) {
  const until = accessLabel(studio.access_until ?? null);
  return (
    <section className="panel">
      <div className="empty team-locked">
        <h1>El equipo de {studio.name} no forma parte de tu acceso</h1>
        <p>
          {studio.game_ids
            ? `Tienes un pase de freelance para ${games.map((g) => g.name).join(", ") || "algunos juegos"}${until ? ` (${until})` : ""}: `
            : "Tu rol no incluye ver el equipo: "}
          puedes trabajar en sus builds, despliegues, LiveOps, QA y assets según tu rol, pero el equipo, las invitaciones
          y la crónica del estudio los llevan sus propietarios y administradores.
        </p>
        <p>Si necesitas algo de eso, pídeselo a quien te invitó.</p>
        {games[0] && (
          <a className="primary" href={`/${studio.slug}/${games[0].slug}`}>
            Volver a {games.length === 1 ? games[0].name : "tus juegos"}
          </a>
        )}
      </div>
    </section>
  );
}

// ---------- Matriz de permisos ----------

function PermissionMatrix({ matrix, mine, limited }: { matrix: Matrix; mine: Role | null; limited: boolean }) {
  const groups = useMemo(() => {
    const out = new Map<string, Matrix["permissions"]>();
    for (const p of matrix.permissions) out.set(p.group, [...(out.get(p.group) ?? []), p]);
    return [...out.entries()];
  }, [matrix]);
  return (
    <>
      <p className="muted matrix-intro">
        Esta tabla sale de la misma lista que aplica la API: lo que ves es exactamente lo que se cumple. Los pases de
        freelance (limitados a algunos juegos) solo tienen lo marcado como <b>pase</b>, y solo en sus juegos.
        {limited ? " Tu acceso es un pase." : ""}
      </p>
      <div className="table-wrap">
        <table className="builds matrix">
          <thead>
            <tr>
              <th>Permiso</th>
              {matrix.roles.map((r) => (
                <th key={r.key} title={r.description} className={r.key === mine ? "mine" : ""}>
                  {r.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map(([group, perms]) => (
              <GroupRows key={group} group={group} perms={perms} roles={matrix.roles.map((r) => r.key)} mine={mine} />
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function GroupRows({
  group,
  perms,
  roles,
  mine,
}: {
  group: string;
  perms: Matrix["permissions"];
  roles: Role[];
  mine: Role | null;
}) {
  return (
    <>
      <tr className="group">
        <td colSpan={roles.length + 1}>{group}</td>
      </tr>
      {perms.map((p) => (
        <tr key={p.key}>
          <td>
            {p.label}
            {p.for_passes && <span className="chip small pass-chip">pase</span>}
          </td>
          {roles.map((r) => (
            <td key={r} className={`cell ${r === mine ? "mine" : ""}`} aria-label={p.roles.includes(r) ? "Sí" : "No"}>
              {p.roles.includes(r) ? <span className="yes">✓</span> : <span className="no">·</span>}
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

// ---------- Crónica ----------

function Chronicle({
  studio,
  members,
  verify: canVerify,
  refreshKey,
}: {
  studio: Studio;
  members: Member[];
  verify: boolean;
  refreshKey: number;
}) {
  const [prefix, setPrefix] = useState("");
  const [actor, setActor] = useState("");
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chain, setChain] = useState<ChainCheck | "checking" | null>(null);

  useEffect(() => {
    let alive = true;
    teamApi
      .audit(studio.id, { action: prefix, actor_id: actor })
      .then((list) => alive && (setEntries(list), setMore(list.length === 50), setError(null)))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [studio.id, prefix, actor, refreshKey]);

  async function older() {
    const last = entries?.[entries.length - 1];
    if (!last) return;
    const list = await teamApi.audit(studio.id, { action: prefix, actor_id: actor, before: last.seq });
    setEntries([...(entries ?? []), ...list]);
    setMore(list.length === 50);
  }

  async function verify() {
    setChain("checking");
    try {
      setChain(await teamApi.verify(studio.id));
    } catch (e) {
      setError((e as Error).message);
      setChain(null);
    }
  }

  return (
    <>
      <div className="chronicle-bar">
        <div className="segmented">
          {AUDIT_FILTERS.map((f) => (
            <button key={f.prefix} className={prefix === f.prefix ? "active" : ""} onClick={() => setPrefix(f.prefix)}>
              {f.label}
            </button>
          ))}
        </div>
        <select value={actor} onChange={(e) => setActor(e.target.value)} aria-label="Persona">
          <option value="">Todas las personas</option>
          {members.map((m) => (
            <option key={m.user_id} value={m.user_id}>
              {m.name}
            </option>
          ))}
        </select>
        {canVerify && (
          <button className="secondary" onClick={verify} disabled={chain === "checking"}>
            {chain === "checking" ? "Verificando…" : "Verificar la cadena"}
          </button>
        )}
      </div>
      {chain && chain !== "checking" && (
        <div className={`notice ${chain.ok ? "ok" : "problem"} chain`}>
          {chain.ok ? (
            <>
              Cadena íntegra: {chain.entries} entradas, cada una sella la anterior con SHA-256. Cabeza{" "}
              <span className="mono">{chain.head?.slice(0, 16)}…</span>
            </>
          ) : (
            <>La cadena está rota en la entrada #{chain.broken_at}: alguien la cambió por fuera de GMS.</>
          )}
        </div>
      )}
      {error && <div className="notice problem">{error}</div>}
      <ol className="chronicle">
        {(entries ?? []).map((e) => (
          <li key={e.seq}>
            <span className="seq mono">#{e.seq}</span>
            <div>
              <div>
                {e.actor_name && <Avatar name={e.actor_name} photo={e.actor_avatar} size={22} />}
                <b>{e.actor_name ?? "GMS"}</b> {describe(e)}
              </div>
              <div className="muted small">
                {relativeTime(e.created_at)} · <span className="mono">{e.action}</span> ·{" "}
                <span className="mono" title={e.hash}>
                  {e.hash.slice(0, 10)}
                </span>
              </div>
            </div>
          </li>
        ))}
        {entries && entries.length === 0 && <li className="muted">Nada con este filtro.</li>}
      </ol>
      {more && (
        <button className="secondary load-more" onClick={older}>
          Ver más antiguas
        </button>
      )}
    </>
  );
}

// ---------- Diálogos ----------

function toInputDate(iso: string | null): string {
  return iso ? iso.slice(0, 10) : "";
}
function fromInputDate(value: string): string | null {
  // Fin del día elegido en hora local: «hasta el 16» incluye el 16 entero
  return value ? new Date(`${value}T23:59:59`).toISOString() : null;
}

function AccessFields({
  games,
  matrix,
  role,
  value,
  onChange,
}: {
  games: Game[];
  matrix: Matrix;
  role: Role | null;
  value: { role: Role; gameIds: string[] | null; until: string };
  onChange: (v: { role: Role; gameIds: string[] | null; until: string }) => void;
}) {
  const limited = value.gameIds !== null;
  const roles = grantableRoles(role, matrix, limited);
  const toggleGame = (id: string) => {
    const ids = value.gameIds ?? [];
    onChange({ ...value, gameIds: ids.includes(id) ? ids.filter((g) => g !== id) : [...ids, id] });
  };
  return (
    <>
      <fieldset>
        <legend>Alcance</legend>
        <div className="segmented">
          <button type="button" className={!limited ? "active" : ""} onClick={() => onChange({ ...value, gameIds: null })}>
            Todo el estudio
          </button>
          <button
            type="button"
            className={limited ? "active" : ""}
            onClick={() =>
              onChange({
                ...value,
                gameIds: value.gameIds ?? [],
                role: matrix.pass_roles.includes(value.role) ? value.role : "artist",
              })
            }
          >
            Pase de freelance · solo algunos juegos
          </button>
        </div>
      </fieldset>
      {limited && (
        <fieldset>
          <legend>Juegos</legend>
          <div className="segmented">
            {games.map((g) => (
              <button
                type="button"
                key={g.id}
                className={value.gameIds?.includes(g.id) ? "active" : ""}
                onClick={() => toggleGame(g.id)}
              >
                {g.name}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      <fieldset>
        <legend>Rol</legend>
        <div className="segmented">
          {roles.map((r) => (
            <button
              type="button"
              key={r}
              className={value.role === r ? "active" : ""}
              title={matrix.roles.find((x) => x.key === r)?.description}
              onClick={() => onChange({ ...value, role: r })}
            >
              {matrix.roles.find((x) => x.key === r)?.label ?? r}
            </button>
          ))}
        </div>
        <span className="hint">{matrix.roles.find((x) => x.key === value.role)?.description}</span>
      </fieldset>
      <label>
        Acceso hasta (vacío: sin fecha de fin)
        <input
          type="date"
          value={value.until}
          min={new Date().toISOString().slice(0, 10)}
          onChange={(e) => onChange({ ...value, until: e.target.value })}
        />
        <span className="hint">El día siguiente pierde el acceso solo: lo comprueban la API y la propia base de datos.</span>
      </label>
    </>
  );
}

function InviteDialog({
  studio,
  games,
  matrix,
  role,
  onClose,
  onCreated,
}: {
  studio: Studio;
  games: Game[];
  matrix: Matrix;
  role: Role | null;
  onClose: () => void;
  onCreated: (inv: InvitationCreated) => void;
}) {
  const [access, setAccess] = useState<{ role: Role; gameIds: string[] | null; until: string }>({
    role: "developer",
    gameIds: null,
    until: "",
  });
  const [note, setNote] = useState("");
  const [hours, setHours] = useState(168);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const invalid = access.gameIds !== null && access.gameIds.length === 0;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onCreated(
        await teamApi.invite(studio.id, {
          role: access.role,
          game_ids: access.gameIds,
          access_until: fromInputDate(access.until),
          expires_in_hours: hours,
          note: note.trim() || undefined,
        }),
      );
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title="Invitar al equipo" onClose={onClose}>
      <form className="modal-form" onSubmit={submit}>
        <label>
          Para quién (solo lo ve tu equipo)
          <input value={note} maxLength={120} placeholder="Laura, animación" onChange={(e) => setNote(e.target.value)} />
        </label>
        <AccessFields games={games} matrix={matrix} role={role} value={access} onChange={setAccess} />
        <fieldset>
          <legend>El enlace caduca en</legend>
          <div className="segmented">
            {[
              [24, "1 día"],
              [168, "7 días"],
              [720, "30 días"],
            ].map(([h, label]) => (
              <button type="button" key={h} className={hours === h ? "active" : ""} onClick={() => setHours(h as number)}>
                {label}
              </button>
            ))}
          </div>
        </fieldset>
        {error && <div className="notice problem">{error}</div>}
        <div className="form-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancelar
          </button>
          <button className="primary" disabled={busy || invalid}>
            {busy ? "Creando…" : "Crear enlace"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CreatedLink({
  invitation,
  studio,
  onClose,
  notify,
}: {
  invitation: InvitationCreated;
  studio: Studio;
  onClose: () => void;
  notify: (tone: ToastTone, message: string) => void;
}) {
  const url = invitationUrl(invitation.path);
  const copy = async () => {
    await navigator.clipboard?.writeText(url).catch(() => undefined);
    notify("stable", "Enlace copiado");
  };
  return (
    <Modal title="Enlace de invitación listo" onClose={onClose}>
      <div className="modal-form">
        <p className="muted">
          Mándalo por donde quieras. Es de <b>un solo uso</b> y caduca {timeUntil(invitation.expires_at)}. Si la persona
          no tiene cuenta, se la crea al abrirlo y entra directamente en {studio.name}.
        </p>
        <div className="code invite-link">
          <span className="mono">{url}</span>
          <button className="ghost-button copy" onClick={copy}>
            <CopyIcon /> Copiar
          </button>
        </div>
        {studio.slug === "demo" && (
          <p className="hint">Es la demo: el enlace se puede abrir para verlo, pero no sirve para entrar en el estudio de demo.</p>
        )}
        <p className="hint">GMS no vuelve a enseñarlo: solo guarda su huella (SHA-256). Si se pierde, revócalo y crea otro.</p>
        <div className="form-actions">
          <button className="primary" onClick={onClose}>
            Hecho
          </button>
        </div>
      </div>
    </Modal>
  );
}

function EditMember({
  studio,
  games,
  matrix,
  role,
  member,
  onClose,
  onSaved,
}: {
  studio: Studio;
  games: Game[];
  matrix: Matrix;
  role: Role | null;
  member: Member;
  onClose: () => void;
  onSaved: (m: Member) => void;
}) {
  const [access, setAccess] = useState({
    role: member.role,
    gameIds: member.game_ids,
    until: toInputDate(member.expires_at),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSaved(
        await teamApi.updateMember(studio.id, member.user_id, {
          role: access.role,
          game_ids: access.gameIds,
          // Solo si cambió: un pase caducado conserva su fecha pasada mientras no se renueve
          ...(access.until !== toInputDate(member.expires_at) ? { expires_at: fromInputDate(access.until) } : {}),
        }),
      );
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title={`Acceso de ${member.name}`} onClose={onClose}>
      <form className="modal-form" onSubmit={submit}>
        <AccessFields games={games} matrix={matrix} role={role} value={access} onChange={setAccess} />
        {error && <div className="notice problem">{error}</div>}
        <div className="form-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancelar
          </button>
          <button className="primary" disabled={busy || (access.gameIds !== null && access.gameIds.length === 0)}>
            {busy ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

