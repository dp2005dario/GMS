// Piezas de la pantalla 9 (Equipo, permisos y ajustes): tarjetas laterales, tarjetas de abajo y paneles de la izquierda.
import { useMemo, useState, type ReactNode } from "react";

import type { Studio } from "../../api";
import { compareRoles, formatBytes, PRESENCE_LABEL, zoneStates, type Selection, selectionAccess } from "../../building";
import { relativeTime } from "../../format";
import { can } from "../../permissions";
import {
  accessLabel,
  describe,
  type AccessReview,
  type AuditEntry,
  type Connection,
  type Guard,
  type Kit,
  type Matrix,
  type Member,
  type Role,
  type StorageUsage,
} from "../../team";
import { Avatar } from "../Avatar";
import {
  AlertIcon,
  CheckIcon,
  ClockIcon,
  DatabaseIcon,
  DocIcon,
  KeyIcon,
  LinkIcon,
  LockIcon,
  MailIcon,
  PersonIcon,
  PlusIcon,
  ShieldIcon,
} from "../Icons";

const roleLabel = (matrix: Matrix | null, r: string) => matrix?.roles.find((x) => x.key === r)?.label ?? r;

/** Puesto si lo tiene; si no, el rol. Un pase lo dice. */
export function memberLine(m: Member, matrix: Matrix | null): string {
  return m.game_ids ? "Freelance" : m.title || roleLabel(matrix, m.role);
}

function Card({
  title,
  icon,
  action,
  className = "",
  scrolls = false,
  children,
}: {
  title: string;
  icon: ReactNode;
  action?: ReactNode;
  className?: string;
  /** Tarjeta de la fila de abajo: si su contenido no cabe se desplaza, y entonces tiene que poder recibir el foco */
  scrolls?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={`shell-team-card ${className}`} aria-label={title} tabIndex={scrolls ? 0 : undefined}>
      <header>
        <span className="shell-team-card-icon" aria-hidden>
          {icon}
        </span>
        <h2>{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

function Presence({ value }: { value?: string | null }) {
  if (!value) return <span className="shell-presence none">No comparte</span>;
  return (
    <span className={`shell-presence ${value}`}>
      <i aria-hidden /> {PRESENCE_LABEL[value]}
    </span>
  );
}

// ---------- Columna derecha ----------

export function GuardianCard({
  guard,
  onDecide,
  busy,
}: {
  guard: Guard | null;
  onDecide: (index: number, approve: boolean) => void;
  busy: boolean;
}) {
  const pending = guard?.pending ?? [];
  const first = pending[0];
  const rule = guard?.rules.find((r) => r.action === first?.action);
  return (
    <Card title="Guardián de producción" icon={<ShieldIcon size={20} />} className="shell-guardian">
      {!guard && <p className="muted">Cargando…</p>}
      {guard && !first && (
        <div className="shell-guardian-empty">
          <CheckIcon /> Nada espera una segunda llave.
          <p className="muted small">
            {guard.rules.find((r) => r.action === "deploys.production")?.approvals === 2
              ? "Publicar en producción pide dos llaves."
              : "Publicar en producción pide una sola llave: puedes activar la doble llave abajo."}
          </p>
        </div>
      )}
      {first && (
        <div className="shell-guardian-body">
          <div className="shell-guardian-text">
            <h3>{first.title}</h3>
            <p className="muted small">{first.detail}</p>
            <p className="shell-guardian-count">{rule?.approvals ?? 2} aprobaciones:</p>
            <ul>
              <li className="given">
                <CheckIcon /> {first.requested_by?.name.split(" ")[0] ?? "—"}
              </li>
              <li className="waiting">
                <ClockIcon /> {first.approvers.map((a) => a.name.split(" ")[0]).join(" o ") || "nadie más puede"}{" "}
                <span>(pendiente)</span>
              </li>
            </ul>
          </div>
          <div className="shell-guardian-keys" aria-hidden>
            <span className="key given">
              <KeyIcon size={44} />
              <b>{first.requested_by?.name.split(" ")[0]}</b>
              <small>(aprobación)</small>
            </span>
            <span className="key waiting">
              <KeyIcon size={44} />
              <b>{first.approvers[0]?.name.split(" ")[0] ?? "—"}</b>
              <small>(pendiente)</small>
            </span>
          </div>
          {first.can_approve && (
            <div className="shell-guardian-actions">
              <button className="primary" disabled={busy} onClick={() => onDecide(0, true)}>
                Dar la segunda llave
              </button>
              <button className="ghost-button" disabled={busy} onClick={() => onDecide(0, false)}>
                Rechazar
              </button>
            </div>
          )}
          {pending.length > 1 && <p className="muted small">Y {pending.length - 1} más esperando.</p>}
        </div>
      )}
    </Card>
  );
}

export function PassCard({ members, matrix, onOpen }: { members: Member[]; matrix: Matrix | null; onOpen: (m: Member) => void }) {
  const passes = members.filter((m) => m.status === "active" && (m.game_ids || m.expires_at));
  const m = passes[0];
  const open = m && matrix ? matrix.zones.filter((z) => zoneStates(matrix, m.role, Boolean(m.game_ids))[z.key] === "open") : [];
  return (
    <Card title="Pase de freelance" icon={<PersonIcon size={20} />} className="shell-pass">
      {!m && <p className="muted">Nadie con pase ahora mismo. Se crean al invitar («Pase de freelance»).</p>}
      {m && (
        <div className="shell-pass-body">
          <Avatar name={m.name} photo={m.avatar_url} size={52} />
          <div>
            <b>{m.name.split(" ")[0]}</b>
            <p>{m.task || m.note || "Sin encargo escrito"}</p>
            {m.expires_at && (
              <p className="shell-pass-until">
                <ClockIcon /> {accessLabel(m.expires_at)}
              </p>
            )}
          </div>
          <div className="shell-pass-foot">
            <span className="shell-chip">
              <LinkIcon size={14} /> Solo {open.map((z) => z.label).join(" y ") || "lectura"}
              {m.games ? ` · ${m.games.join(", ")}` : ""}
            </span>
            <button className="shell-outline-button" onClick={() => onOpen(m)}>
              Ver detalles →
            </button>
          </div>
          {passes.length > 1 && <p className="muted small">Y {passes.length - 1} pases más en Personas.</p>}
        </div>
      )}
    </Card>
  );
}

export function CleanupCard({ review, onReview }: { review: AccessReview | null; onReview: () => void }) {
  if (!review) return null;
  const n = review.unused;
  const clean = n === 0 && review.expiring === 0;
  return (
    <section className={`shell-team-card shell-cleanup ${clean ? "clean" : ""}`} aria-label="Limpieza de permisos">
      <span className="shell-cleanup-icon" aria-hidden>
        {clean ? <CheckIcon size={26} /> : <AlertIcon size={26} />}
      </span>
      <div>
        <h2>
          {clean
            ? "Accesos al día"
            : n > 0
              ? `${n} ${n === 1 ? "acceso sin usar" : "accesos sin usar"} en 30 días`
              : `${review.expiring} ${review.expiring === 1 ? "pase caduca" : "pases caducan"} esta semana`}
        </h2>
        <p className="small">
          {clean ? "Nadie tiene permisos que no use." : "Revisa quiénes son y revoca si es necesario."}
        </p>
      </div>
      {!clean && (
        <button className="shell-outline-button" onClick={onReview}>
          Revisar →
        </button>
      )}
    </section>
  );
}

export function ActivityCard({ entries, onAll }: { entries: AuditEntry[] | null; onAll: () => void }) {
  return (
    <Card
      title="Registro de actividad"
      icon={<DocIcon size={20} />}
      className="shell-activity"
      action={
        <button className="shell-link-button" onClick={onAll}>
          Ver todo →
        </button>
      }
    >
      <ul>
        {(entries ?? []).slice(0, 4).map((e) => (
          <li key={e.seq}>
            {e.actor_name ? <Avatar name={e.actor_name} photo={e.actor_avatar} size={26} /> : <span className="shell-gms-dot">G</span>}
            <span className="shell-activity-text">
              <b>{e.actor_name?.split(" ")[0] ?? "GMS"}</b> {describe(e)}
            </span>
            <time className="muted small" dateTime={e.created_at}>
              {relativeTime(e.created_at)}
            </time>
          </li>
        ))}
        {entries && entries.length === 0 && <li className="muted">Aún no hay actividad.</li>}
      </ul>
    </Card>
  );
}

// ---------- Fila de abajo ----------

export function RulesCard({ guard, studio, onToggle, busy }: { guard: Guard | null; studio: Studio; onToggle: () => void; busy: boolean }) {
  const deploy = guard?.rules.find((r) => r.action === "deploys.production");
  const on = deploy?.approvals === 2;
  const editable = Boolean(guard?.can_edit) && can(studio, "studio.rules");
  return (
    <Card
      title="Reglas de acceso"
      icon={<LockIcon size={18} />}
      className="shell-rules"
      scrolls
      action={
        <button
          className={`shell-switch ${on ? "on" : ""}`}
          role="switch"
          aria-checked={on}
          aria-label="Doble llave para publicar en producción"
          disabled={!editable || busy}
          title={editable ? undefined : "Solo un propietario cambia las reglas del guardián"}
          onClick={onToggle}
        >
          <i />
        </button>
      }
    >
      <div className="shell-rule">
        <span className={`shell-rule-mark ${on ? "on" : ""}`} aria-hidden>
          <ShieldIcon size={20} />
        </span>
        <div>
          <b>Doble llave para publicar en producción</b>
          <p className="small">
            {on
              ? `Aprueban 2 personas: ${deploy?.approver_roles.join(" o ").toLowerCase()}.`
              : "Ahora basta con una persona."}
          </p>
        </div>
      </div>
      <p className="muted small shell-rule-fixed">
        <LockIcon size={14} /> Cambios críticos en LiveOps: doble llave siempre.
      </p>
    </Card>
  );
}

export function StorageCard({ usage, onMore }: { usage: StorageUsage | null; onMore: () => void }) {
  const pct = usage ? Math.min(100, (usage.used_bytes / usage.quota_bytes) * 100) : 0;
  const top = usage ? [...usage.by_type].sort((a, b) => b.bytes - a.bytes)[0] : null;
  return (
    <Card title="Almacenamiento" icon={<DatabaseIcon size={18} />} className="shell-storage" scrolls>
      {usage ? (
        <>
          <p className="shell-storage-total">
            <b>{formatBytes(usage.used_bytes)}</b> de {formatBytes(usage.quota_bytes)}
            <span className="muted small">{pct < 1 ? "<1" : Math.round(pct)} %</span>
          </p>
          <div
            className="shell-meter"
            role="meter"
            aria-label="Almacenamiento usado"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(pct)}
          >
            <i style={{ width: `${Math.max(pct, 1)}%` }} />
          </div>
          <button className="shell-storage-more" onClick={onMore}>
            <span>
              Lo que más ocupa: <b>{top?.label}</b> · {top ? formatBytes(top.bytes) : ""}
            </span>
            <span aria-hidden>→</span>
          </button>
        </>
      ) : (
        <p className="muted">Midiendo…</p>
      )}
    </Card>
  );
}

/** Nombre corto en la tarjeta pequeña (el completo, en Infraestructura y al pasar el ratón) */
const SHORT: Record<string, string> = { identidad: "Keycloak", almacenamiento: "RustFS", correo: "Correo", ia: "IA local", trazas: "Jaeger" };
const CONN_STATE: Record<Connection["state"], string> = { ok: "Conectado", down: "Caído", off: "Sin configurar" };

export function ConnectionsCard({ connections, compact = true }: { connections: Connection[] | null; compact?: boolean }) {
  return (
    <Card title="Conexiones" icon={<LinkIcon size={18} />} className="shell-connections" scrolls={compact}>
      <ul>
        {(connections ?? []).map((c) => (
          <li key={c.key} className={c.state}>
            <span className="shell-conn-name" title={c.label}>
              {compact ? (SHORT[c.key] ?? c.label) : c.label}
            </span>
            <span className={`shell-conn-state ${c.state}`}>
              {c.state === "down" && <span aria-hidden>⚠ </span>}
              <i aria-hidden /> {CONN_STATE[c.state]}
            </span>
            {c.state === "down" && <span className="shell-conn-breaks small">{c.breaks}</span>}
            {!compact && c.state !== "down" && <span className="muted small shell-conn-breaks">Si cae: {c.breaks.toLowerCase()}</span>}
          </li>
        ))}
        {!connections && <li className="muted">Comprobando…</li>}
      </ul>
    </Card>
  );
}

// ---------- Columna izquierda ----------

export function AccessSimulator({
  matrix,
  members,
  selection,
  onSelect,
}: {
  matrix: Matrix;
  members: Member[];
  selection: Selection;
  onSelect: (s: Selection) => void;
}) {
  const { role, limited } = selectionAccess(selection);
  const states = zoneStates(matrix, role, limited);
  const roles = matrix.roles.map((r) => r.key);
  const [compareTo, setCompareTo] = useState<Role>(role === "admin" ? "developer" : "admin");
  const diff = useMemo(() => compareRoles(matrix, role, compareTo), [matrix, role, compareTo]);
  const value = selection.kind === "role" ? `role:${selection.role}` : `person:${selection.member.user_id}`;
  const person = selection.kind === "person" ? selection.member : null;
  return (
    <section className="shell-team-card shell-simulator" aria-label="Simulador de accesos">
      <h2>Simulador de accesos</h2>
      <p className="small">Consulta qué puede hacer cada rol o persona y qué puertas abre.</p>
      <div className="shell-sim-picker">
        {person ? <Avatar name={person.name} photo={person.avatar_url} size={34} /> : <span className="shell-role-badge" aria-hidden>{roleLabel(matrix, role)[0]}</span>}
        <select
          aria-label="Rol o persona que se simula"
          value={value}
          onChange={(e) => {
            const [kind, id] = e.target.value.split(":");
            if (kind === "role") onSelect({ kind: "role", role: id as Role });
            else {
              const m = members.find((x) => x.user_id === id);
              if (m) onSelect({ kind: "person", member: m });
            }
          }}
        >
          <optgroup label="Roles">
            {roles.map((r) => (
              <option key={r} value={`role:${r}`}>
                {roleLabel(matrix, r)}
              </option>
            ))}
          </optgroup>
          <optgroup label="Personas">
            {members
              .filter((m) => m.status === "active")
              .map((m) => (
                <option key={m.user_id} value={`person:${m.user_id}`}>
                  {m.name} · {memberLine(m, matrix)}
                </option>
              ))}
          </optgroup>
        </select>
      </div>
      <h3 className="shell-sim-sub">Accesos{limited ? " (pase: solo sus juegos)" : ""}</h3>
      <ul className="shell-sim-doors">
        {matrix.zones.map((z) => (
          <li key={z.key} className={states[z.key]} title={z.description}>
            <LockIcon size={20} open={states[z.key] === "open"} />
            <span>{z.label}</span>
            <span className="visually-hidden">{states[z.key] === "open" ? ": la abre" : states[z.key] === "read" ? ": solo la ve" : ": cerrada"}</span>
          </li>
        ))}
      </ul>
      <div className="shell-compare">
        <label>
          <span className="shell-compare-title">Comparar roles</span>
          <span className="shell-compare-row">
            {roleLabel(matrix, role)} →
            <select aria-label="Comparar con el rol" value={compareTo} onChange={(e) => setCompareTo(e.target.value as Role)}>
              {roles
                .filter((r) => r !== role)
                .map((r) => (
                  <option key={r} value={r}>
                    {roleLabel(matrix, r)}
                  </option>
                ))}
            </select>
          </span>
        </label>
        <p className="small shell-compare-diff">
          {diff.gained.length > 0 && <span className="gain">+ {diff.gained.slice(0, 2).join(", ").toLowerCase()}</span>}
          {diff.gained.length > 2 && <span className="muted"> y {diff.gained.length - 2} más</span>}
          {diff.lost.length > 0 && <span className="lose"> − {diff.lost.slice(0, 2).join(", ").toLowerCase()}</span>}
          {diff.lost.length > 2 && <span className="muted"> y {diff.lost.length - 2} más</span>}
          {diff.gained.length === 0 && diff.lost.length === 0 && <span className="muted">Mismos permisos.</span>}
        </p>
      </div>
    </section>
  );
}

export function MembersCard({
  members,
  matrix,
  canInvite,
  onInvite,
  onOpen,
  full = false,
}: {
  members: Member[];
  matrix: Matrix | null;
  canInvite: boolean;
  onInvite: () => void;
  onOpen: (m: Member) => void;
  full?: boolean;
}) {
  const active = members.filter((m) => m.status === "active");
  const list = full ? members : active;
  return (
    <section className={`shell-team-card shell-members ${full ? "full" : ""}`} aria-label="Miembros del equipo">
      <header>
        <h2>Miembros del equipo ({active.length})</h2>
        {canInvite && (
          <button className="shell-outline-button small" onClick={onInvite}>
            <PlusIcon size={14} /> Invitar por email
          </button>
        )}
      </header>
      <ul>
        {list.map((m) => (
          <li key={m.user_id} className={m.status}>
            <button onClick={() => onOpen(m)}>
              <Avatar name={m.name} photo={m.avatar_url} size={34} />
              <span className="shell-member-text">
                <b>
                  {m.name.split(" ")[0]} {m.you && <span className="chip small">tú</span>}
                </b>
                <span className="shell-member-role">{memberLine(m, matrix)}</span>
                {m.expires_at && <span className="shell-member-until">Acceso {accessLabel(m.expires_at)}</span>}
              </span>
              {m.status === "expired" ? <span className="shell-presence none">Pase caducado</span> : <Presence value={m.presence} />}
              {/* El nombre accesible empieza por el texto visible (WCAG 2.5.3): «Lucía Directora… · ver detalles» */}
              <span className="visually-hidden"> · ver detalles de {m.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PresencePicker({ value, onChange, disabled }: { value: string | null; onChange: (v: string | null) => void; disabled: boolean }) {
  const options: [string | null, string][] = [
    ["available", "Disponible"],
    ["busy", "Ocupado"],
    ["away", "Ausente"],
    [null, "No compartir"],
  ];
  return (
    <section className="shell-team-card shell-presence-card" aria-label="Tu disponibilidad">
      <h2>Tu disponibilidad</h2>
      <p className="small">Voluntaria: solo la ve tu equipo y se apaga sola a las 8 horas. GMS no la deduce de nada.</p>
      <div className="segmented" role="radiogroup" aria-label="Tu disponibilidad">
        {options.map(([v, label]) => (
          <button
            key={label}
            role="radio"
            aria-checked={value === v}
            className={value === v ? "active" : ""}
            disabled={disabled}
            onClick={() => onChange(v)}
          >
            {label}
          </button>
        ))}
      </div>
      {disabled && <p className="muted small">El visitante de la demo es compartido: no comparte disponibilidad.</p>}
    </section>
  );
}

export function KitCard({
  kit,
  roles,
  canTemplates,
  onRole,
  onStep,
}: {
  kit: Kit | null;
  roles: { key: Role; label: string }[];
  canTemplates: boolean;
  onRole: (r: Role | null) => void;
  onStep: (key: string, done: boolean) => void;
}) {
  if (!kit) return null;
  return (
    <section className="shell-team-card shell-kit" aria-label="Kit de bienvenida">
      <header>
        <h2>Kit de bienvenida</h2>
        {canTemplates && (
          <select aria-label="Kit de qué rol" value={kit.template ? kit.role : ""} onChange={(e) => onRole((e.target.value || null) as Role | null)}>
            <option value="">El mío</option>
            {roles.map((r) => (
              <option key={r.key} value={r.key}>
                Plantilla · {r.label}
              </option>
            ))}
          </select>
        )}
      </header>
      <p className="small">
        {kit.template
          ? `Lo que recibe quien entra como ${kit.role_label.toLowerCase()}.`
          : `${kit.done} de ${kit.total} pasos hechos (los automáticos se marcan solos al hacerlos).`}
      </p>
      <div className="shell-kit-zones">
        {kit.zones
          .filter((z) => z.state === "open")
          .map((z) => (
            <span key={z.key} className="shell-chip">
              <LockIcon size={12} open /> {z.label}
            </span>
          ))}
        {kit.connections.map((c) => (
          <span key={c.name} className="shell-chip" title={c.detail}>
            <LinkIcon size={12} /> {c.name}
          </span>
        ))}
      </div>
      <ol className="shell-kit-steps">
        {kit.steps.map((s) => (
          <li key={s.key} className={s.done ? "done" : ""}>
            <label>
              <input
                type="checkbox"
                checked={s.done}
                disabled={s.auto || kit.template}
                onChange={(e) => onStep(s.key, e.target.checked)}
              />
              <span>
                {s.label}
                <span className="muted small">{s.detail}</span>
              </span>
            </label>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function InvitationsCard({ count, onOpen }: { count: number; onOpen: () => void }) {
  return (
    <button className="shell-team-card shell-invites" onClick={onOpen}>
      <MailIcon /> {count === 0 ? "Sin invitaciones pendientes" : `${count} ${count === 1 ? "invitación pendiente" : "invitaciones pendientes"}`}
      <span aria-hidden>→</span>
    </button>
  );
}
