// Pantalla 9 · B: simulacro de cuenta comprometida, sello de la crónica, recibos, desviaciones, almacenamiento por
// tipo y simulador de limpieza.
import { useEffect, useState, type ReactNode } from "react";

import type { Studio } from "../../api";
import { formatBytes } from "../../building";
import { relativeTime } from "../../format";
import { chainSeal, drillSummary, RECEIPT_TONE, share, type Drift, type Drill, type Receipt, type Retention } from "../../oversight";
import { can } from "../../permissions";
import { describe, type AuditEntry, type ChainCheck, type Member, type StorageUsage } from "../../team";
import { teamApi } from "../../teamApi";
import { Avatar } from "../Avatar";
import { Modal } from "../Dialogs";
import { AlertIcon, CheckIcon, DatabaseIcon, DocIcon, KeyIcon, LockIcon, ShieldIcon } from "../Icons";

type Notify = (tone: "stable" | "problem" | "info" | "growing", message: string) => void;

function Card({
  title,
  icon,
  action,
  className = "",
  children,
}: {
  title: string;
  icon: ReactNode;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`shell-team-card ${className}`} aria-label={title}>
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

// ---------- Simulacro ----------

export function DrillPanel({
  members,
  person,
  onPerson,
  drill,
  busy,
  onRun,
}: {
  members: Member[];
  person: Member | null;
  onPerson: (m: Member) => void;
  drill: Drill | null;
  busy: boolean;
  onRun: () => void;
}) {
  const active = members.filter((m) => m.status === "active");
  const summary = drill ? drillSummary(drill) : null;
  return (
    <section className="shell-team-card shell-drill" aria-label="Simulación de accesos">
      <h2>Simulación de accesos</h2>
      <p className="small">Elige una cuenta para ver qué zonas podría alcanzar si alguien la robara.</p>
      <div className="shell-sim-picker">
        {person && <Avatar name={person.name} photo={person.avatar_url} size={38} />}
        <select
          aria-label="Cuenta que se simula comprometida"
          value={person?.user_id ?? ""}
          onChange={(e) => {
            const m = active.find((x) => x.user_id === e.target.value);
            if (m) onPerson(m);
          }}
        >
          {active.map((m) => (
            <option key={m.user_id} value={m.user_id}>
              {m.name} · {m.game_ids ? "Freelance" : m.title || m.role}
            </option>
          ))}
        </select>
      </div>
      <button className="shell-drill-run" onClick={onRun} disabled={!person || busy}>
        <AlertIcon size={18} /> {busy ? "Simulando…" : "Simular cuenta comprometida"}
      </button>
      {drill && (
        <>
          <h3 className="shell-sim-sub">Qué podría alcanzar</h3>
          <ul className="shell-drill-zones">
            {drill.zones.map((z) => (
              <li key={z.key} className={z.state}>
                <span className="shell-drill-zone-icon" aria-hidden>
                  {z.state === "reachable" ? <KeyIcon size={18} /> : <LockIcon size={18} />}
                </span>
                <span className="shell-drill-zone-text">
                  <b>{z.label}</b>
                  <span className="small">
                    {z.state === "reachable"
                      ? `${z.can.slice(0, 2).join(" · ")}${z.scope ? ` (${z.scope})` : ""}`
                      : z.state === "guarded"
                        ? `Protegida: ${z.guarded[0] ?? "pide otra llave"}`
                        : z.state === "read"
                          ? "Solo lectura"
                          : "Sin acceso"}
                  </span>
                </span>
                <span className="shell-drill-lock" aria-hidden>
                  <LockIcon size={16} open={z.state === "reachable"} />
                </span>
                <span className="visually-hidden">{z.state === "reachable" ? ": alcanzable" : ": protegida"}</span>
              </li>
            ))}
          </ul>
          {summary && (
            <div className={`shell-drill-total ${summary.safe ? "safe" : ""}`} role="status">
              <AlertIcon size={22} />
              <div>
                <b>Podría tocar:</b>
                <span>
                  {summary.zones} · {summary.production}
                  {summary.safe && drill.production.double_key && <span className="muted"> (doble llave ✓)</span>}
                </span>
              </div>
            </div>
          )}
        </>
      )}
      {!drill && <p className="muted small shell-drill-note">Simulacro: no se cambia nada real ni queda en la crónica.</p>}
    </section>
  );
}

export function DrillSummaryCard({ drill }: { drill: Drill | null }) {
  const reachable = drill?.zones.filter((z) => z.state === "reachable") ?? [];
  const prod = drill?.production;
  return (
    <Card title="Resumen de la simulación" icon={<ShieldIcon size={20} />} className="shell-drill-summary">
      {!drill && <p className="muted small">Elige una cuenta y pulsa «Simular cuenta comprometida».</p>}
      {drill && prod && (
        <div className="shell-drill-summary-body">
          <div>
            <h3 className="shell-sim-sub">Podría tocar:</h3>
            <ul>
              {reachable.map((z) => (
                <li key={z.key}>
                  <span className="shell-drill-zone-icon small" aria-hidden>
                    <KeyIcon size={14} />
                  </span>
                  {z.label}
                  {z.key === "liveops" ? " (configuración)" : ""}
                </li>
              ))}
              {reachable.length === 0 && <li className="muted">Nada: esta cuenta no cambia nada sola</li>}
            </ul>
          </div>
          <div className={`shell-drill-prod ${prod.alone.length ? "exposed" : ""}`}>
            <LockIcon size={20} open={prod.alone.length > 0} />
            <b>Producción</b>
            <span>
              {prod.alone.length} {prod.alone.length === 1 ? "acción" : "acciones"} sin otra llave
            </span>
            {prod.double_key && <span className="muted small">(doble llave ✓)</span>}
          </div>
          {prod.alone.length > 0 && (
            <ul className="shell-drill-risks">
              {prod.alone.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          )}
          {prod.bounded.length > 0 && <p className="muted small">Acotado: {prod.bounded.join(" · ").toLowerCase()}.</p>}
          {drill.escalation && (
            <p className="small shell-drill-escalation">
              Puede invitar a gente: con una segunda cuenta suya saltaría cualquier doble llave. Por eso invitar es solo
              de propietarios y administradores, y cada invitación queda en la crónica.
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

// ---------- Crónica verificada, recibos y desviaciones ----------

export function ChronicleSealCard({
  check,
  entries,
  onAll,
}: {
  check: ChainCheck | null;
  entries: AuditEntry[] | null;
  onAll?: () => void;
}) {
  const seal = chainSeal(check);
  return (
    <Card
      title="Crónica del estudio"
      icon={<DocIcon size={18} />}
      className="shell-seal-card"
      action={
        onAll && (
          <button className="shell-link-button" onClick={onAll}>
            Ver todo →
          </button>
        )
      }
    >
      <div className={`shell-seal ${seal.tone}`} role="status">
        {seal.tone === "broken" ? <AlertIcon size={22} /> : <CheckIcon size={22} />}
        <div>
          <b>
            {seal.title} {seal.tone === "ok" && "✓"}
          </b>
          <span className="small">{seal.detail}</span>
        </div>
      </div>
      <ul className="shell-seal-entries">
        {(entries ?? []).slice(0, 4).map((e) => (
          <li key={e.seq}>
            {e.actor_name ? <Avatar name={e.actor_name} photo={e.actor_avatar} size={22} /> : <span className="shell-gms-dot small">G</span>}
            <span className="shell-activity-text">
              <b>{e.actor_name?.split(" ")[0] ?? "GMS"}</b> {describe(e)}
            </span>
            <time className="muted small" dateTime={e.created_at}>
              {relativeTime(e.created_at)}
            </time>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function ReceiptsCard({ receipts }: { receipts: Receipt[] | null }) {
  return (
    <Card title="Recibos de aprobación" icon={<KeyIcon size={18} />} className="shell-receipts">
      <p className="small">Cada aprobación queda atada a la huella exacta de lo aprobado. Si cambia, hay que aprobar otra vez.</p>
      <ul>
        {(receipts ?? []).slice(0, 6).map((r) => (
          <li key={r.seq} className={r.state}>
            {r.approved_by ? <Avatar name={r.approved_by.name} photo={r.approved_by.avatar_url} size={26} /> : null}
            <span className="shell-receipt-text">
              <b>{r.title}</b>
              <span className="small mono">{r.fingerprint}</span>
              <span className="small">
                {r.approved_by?.name.split(" ")[0] ?? "—"}, {relativeTime(r.approved_at)} · {r.state_text}
              </span>
            </span>
            <span className={`shell-receipt-state ${r.state}`}>{RECEIPT_TONE[r.state]}</span>
          </li>
        ))}
        {receipts && receipts.length === 0 && <li className="muted">Aún no hay aprobaciones.</li>}
        {!receipts && <li className="muted">Cargando…</li>}
      </ul>
    </Card>
  );
}

export function DriftCard({
  drift,
  studio,
  onAgree,
  busy,
}: {
  drift: Drift | null;
  studio: Studio;
  onAgree: () => void;
  busy: boolean;
}) {
  const canAgree = can(studio, "studio.rules");
  if (!drift) return null;
  const none = drift.agreed_at && drift.items.length === 0;
  return (
    <Card title="Desviaciones de los accesos" icon={<AlertIcon size={18} />} className={`shell-drift ${drift.wider ? "warn" : ""}`}>
      {!drift.agreed_at && <p className="small">Aún no hay accesos acordados: fija los de ahora como referencia.</p>}
      {drift.agreed_at && (
        <p className="small">
          Acordados {relativeTime(drift.agreed_at)}
          {drift.agreed_by ? ` por ${drift.agreed_by.name.split(" ")[0]}` : ""}.{" "}
          {none ? "Nada cambió desde entonces." : `${drift.items.length} ${drift.items.length === 1 ? "cambio" : "cambios"} sin acordar:`}
        </p>
      )}
      {drift.items.length > 0 && (
        <ul>
          {drift.items.map((i) => (
            <li key={`${i.kind}-${i.user_id}-${i.text}`} className={i.wider ? "wider" : ""}>
              <span aria-hidden>{i.wider ? "▲" : "▼"}</span> {i.text}
              <span className="visually-hidden">{i.wider ? " (da más acceso)" : " (da menos acceso)"}</span>
            </li>
          ))}
        </ul>
      )}
      {canAgree && (!drift.agreed_at || drift.items.length > 0) && (
        <button className="shell-outline-button small" onClick={onAgree} disabled={busy}>
          {drift.agreed_at ? "Darlos por buenos" : "Fijar los accesos de ahora"}
        </button>
      )}
    </Card>
  );
}

// ---------- Almacenamiento y limpieza ----------

export function StorageTypesCard({ usage }: { usage: StorageUsage | null }) {
  const pct = usage ? share(usage.used_bytes, usage.quota_bytes) : "0";
  return (
    <Card title="Almacenamiento" icon={<DatabaseIcon size={18} />} className="shell-storage-types">
      {!usage && <p className="muted">Midiendo…</p>}
      {usage && (
        <>
          <p className="shell-storage-total">
            <b>{formatBytes(usage.used_bytes)}</b> de {formatBytes(usage.quota_bytes)}
            <span className="muted small">{pct} %</span>
          </p>
          <span
            className="shell-meter"
            role="meter"
            aria-label="Almacenamiento usado"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round((usage.used_bytes / usage.quota_bytes) * 100)}
          >
            <i style={{ width: `${Math.max(1, (usage.used_bytes / usage.quota_bytes) * 100)}%` }} />
          </span>
          <h3 className="shell-sim-sub">Por tipo de recurso</h3>
          <ul className="shell-storage-rows">
            {usage.by_type.map((t) => (
              <li key={t.key}>
                <span>{t.label}</span>
                <span className="muted small">{formatBytes(t.bytes)}</span>
                <span className="shell-meter small" aria-hidden>
                  <i style={{ width: `${usage.used_bytes ? Math.max(1, (t.bytes / usage.used_bytes) * 100) : 0}%` }} />
                </span>
                <span className="small">{share(t.bytes, usage.used_bytes)} %</span>
              </li>
            ))}
          </ul>
          <p className="muted small">
            Medido en el almacenamiento real {relativeTime(usage.measured_at)} · cuota del plan gratuito.
          </p>
        </>
      )}
    </Card>
  );
}

const KEEP_OPTIONS = [3, 5, 10, 20];

/** Simulador de limpieza: cuánto se liberaría conservando N builds por juego y plataforma; guardar la regla o liberar. */
export function CleanupSimulator({
  studio,
  compact = false,
  onOpen,
  notify,
  onChanged,
}: {
  studio: Studio;
  compact?: boolean;
  onOpen?: () => void;
  notify: Notify;
  onChanged: () => void;
}) {
  const [keep, setKeep] = useState<number | null>(null);
  const [sim, setSim] = useState<Retention | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const editable = can(studio, "studio.edit");
  const demo = studio.slug === "demo";
  useEffect(() => {
    let alive = true;
    teamApi
      .retention(studio.id, keep ?? undefined)
      .then((r) => alive && (setSim(r), keep === null && setKeep(r.simulated_keep)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [studio.id, keep]);

  if (compact) {
    return (
      <button className="shell-team-card shell-cleanup-sim compact" onClick={onOpen}>
        <span className="shell-cleanup-sim-icon" aria-hidden>
          <DatabaseIcon size={26} />
        </span>
        <span>
          <b>Simulador de limpieza</b>
          <span className="small">
            {sim ? `Conservar ${sim.simulated_keep} builds → liberas ${formatBytes(sim.frees_bytes)}` : "Calculando…"}
          </span>
        </span>
        <span aria-hidden>›</span>
      </button>
    );
  }

  async function save() {
    if (keep === null) return;
    setBusy(true);
    try {
      await teamApi.setRetention(studio.id, keep);
      notify("stable", `Regla guardada: se conservan ${keep} builds por juego y plataforma`);
      setSim((s) => (s ? { ...s, keep_builds: keep } : s));
      onChanged();
    } catch (e) {
      notify("problem", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function free() {
    if (keep === null) return;
    setBusy(true);
    try {
      const out = await teamApi.cleanup(studio.id, keep);
      notify("stable", `Liberadas ${out.count} builds: ${formatBytes(out.freed_bytes)}`);
      setConfirm(false);
      setKeep(null);
      onChanged();
    } catch (e) {
      notify("problem", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Simulador de limpieza" icon={<DatabaseIcon size={18} />} className="shell-cleanup-sim">
      <p className="small">
        Conserva las builds más recientes de cada juego y plataforma. Nunca se libera lo publicado ni lo que se está
        desplegando; la build sigue en el historial y en la crónica.
      </p>
      <div className="segmented" role="radiogroup" aria-label="Builds que se conservan">
        {KEEP_OPTIONS.map((n) => (
          <button key={n} role="radio" aria-checked={keep === n} className={keep === n ? "active" : ""} onClick={() => setKeep(n)}>
            {n}
          </button>
        ))}
      </div>
      {sim && (
        <p className="shell-cleanup-result" role="status">
          Conservar <b>{sim.simulated_keep}</b> builds → liberas <b>{formatBytes(sim.frees_bytes)}</b>
          <span className="muted small"> ({sim.count} {sim.count === 1 ? "build" : "builds"})</span>
        </p>
      )}
      {sim && sim.builds.length > 0 && (
        <ul className="shell-cleanup-list">
          {sim.builds.slice(0, 5).map((b) => (
            <li key={b.id} className="small">
              {b.game} · {b.platform} · {b.version ?? `#${b.number}`} <span className="muted">{formatBytes(b.size_bytes)}</span>
            </li>
          ))}
          {sim.builds.length > 5 && <li className="muted small">y {sim.count - 5} más</li>}
        </ul>
      )}
      <p className="muted small">
        Regla del estudio: {sim?.keep_builds ? `conservar ${sim.keep_builds} (se aplica sola cada pocos minutos)` : "ninguna, se conserva todo"}.
      </p>
      {editable && (
        <div className="form-actions">
          <button className="secondary" onClick={save} disabled={busy || keep === null || sim?.keep_builds === keep}>
            Guardar como regla
          </button>
          <button
            className="primary danger"
            onClick={() => setConfirm(true)}
            disabled={busy || !sim || sim.count === 0 || demo}
            title={demo ? "En la demo la limpieza solo se simula" : undefined}
          >
            Liberar ahora
          </button>
        </div>
      )}
      {demo && <p className="muted small">En la demo la limpieza solo se simula.</p>}
      {confirm && sim && (
        <Modal title="Liberar builds antiguas" onClose={() => setConfirm(false)}>
          <div className="modal-form">
            <p>
              Se borran los archivos de <b>{sim.count}</b> builds ({formatBytes(sim.frees_bytes)}). No se pueden
              recuperar; su historial y la crónica se quedan.
            </p>
            <div className="form-actions">
              <button className="secondary" onClick={() => setConfirm(false)}>
                Cancelar
              </button>
              <button className="primary danger" onClick={free} disabled={busy}>
                {busy ? "Liberando…" : `Liberar ${formatBytes(sim.frees_bytes)}`}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </Card>
  );
}
