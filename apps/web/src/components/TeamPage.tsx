import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type JSX } from "react";

import type { Game, Studio } from "../api";
import { HOME_FLOOR, peopleByFloor, selectionAccess, zoneStates, type Selection } from "../building";
import { relativeTime, timeUntil } from "../format";
import {
  accessLabel,
  AUDIT_FILTERS,
  describe,
  grantableRoles,
  invitationUrl,
  type AccessReview,
  type AuditEntry,
  type ChainCheck,
  type Connection,
  type Guard,
  type Invitation,
  type InvitationCreated,
  type Kit,
  type Matrix,
  type Member,
  type Role,
  type StorageUsage,
} from "../team";
import { drillFloorStates, type Drift, type Drill, type Receipt } from "../oversight";
import { can } from "../permissions";
import { teamApi } from "../teamApi";
import { Avatar } from "./Avatar";
import { Modal } from "./Dialogs";
import { CloudIcon, CopyIcon, DocIcon, KeyIcon, PersonIcon, ShieldIcon } from "./Icons";
import { InvitationsDialog, MemberDialog, OffboardDialog, ReviewDialog } from "./team/dialogs";
import {
  AccessSimulator,
  ActivityCard,
  CleanupCard,
  ConnectionsCard,
  GuardianCard,
  InvitationsCard,
  KitCard,
  MembersCard,
  PassCard,
  PresencePicker,
  RulesCard,
  StorageCard,
} from "./team/parts";
import {
  ChronicleSealCard,
  CleanupSimulator,
  DrillPanel,
  DrillSummaryCard,
  DriftCard,
  ReceiptsCard,
  StorageTypesCard,
} from "./team/oversightParts";
import { StudioBuilding } from "./team/StudioBuilding";
import type { Toast } from "./Toasts";

type ToastTone = Toast["tone"];

type Tab = "personas" | "accesos" | "auditoria" | "infra";
type Props = {
  studio: Studio;
  games: Game[];
  refreshKey: number;
  notify: (tone: ToastTone, message: string) => void;
};

const TABS: { key: Tab; label: string; icon: () => JSX.Element }[] = [
  { key: "personas", label: "Personas", icon: () => <PersonIcon size={20} /> },
  { key: "accesos", label: "Accesos", icon: () => <KeyIcon size={20} /> },
  { key: "auditoria", label: "Auditoría", icon: () => <DocIcon size={20} /> },
  { key: "infra", label: "Infraestructura", icon: () => <CloudIcon size={20} /> },
];

function initialTab(): Tab {
  const t = new URLSearchParams(window.location.search).get("pestana");
  return TABS.some((x) => x.key === t) ? (t as Tab) : "accesos";
}

/**
 * Pantalla 9 · Equipo, permisos y ajustes (imagen asentada 09-a). El edificio del estudio en el centro, con una planta
 * por zona de la matriz de permisos; a la izquierda, lo de cada pestaña; a la derecha, guardián, pase, limpieza y
 * actividad; abajo, reglas, almacenamiento y conexiones.
 */
export function TeamPage({ studio, games, refreshKey, notify }: Props) {
  const role = studio.role as Role | null;
  const allowed = can(studio, "team.view");
  const lead = can(studio, "team.invite");
  const manage = can(studio, "team.manage");
  const [tab, setTab] = useState<Tab>(initialTab);
  const [matrix, setMatrix] = useState<Matrix | null>(null);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invitations, setInvitations] = useState<Invitation[] | null>(null);
  const [guard, setGuard] = useState<Guard | null>(null);
  const [review, setReview] = useState<AccessReview | null>(null);
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [activity, setActivity] = useState<AuditEntry[] | null>(null);
  const [kit, setKit] = useState<Kit | null>(null);
  const [kitRole, setKitRole] = useState<Role | null>(null);
  const [presence, setPresence] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [selection, setSelection] = useState<Selection>({ kind: "role", role: "artist" });
  const [floor, setFloor] = useState<string | null>(null);
  // Diálogos
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<Member | null>(null);
  const [created, setCreated] = useState<InvitationCreated | null>(null);
  const [opened, setOpened] = useState<Member | null>(null);
  const [leaving, setLeaving] = useState<Member | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [showInvitations, setShowInvitations] = useState(false);
  const [showMatrix, setShowMatrix] = useState(false);
  // Supervisión (bloque 6.5): simulacro, crónica verificada, recibos y desviaciones
  const [drillMode, setDrillMode] = useState(() => new URLSearchParams(window.location.search).has("simulacro"));
  const [drillPerson, setDrillPerson] = useState<Member | null>(null);
  const [drill, setDrill] = useState<Drill | null>(null);
  const [drilling, setDrilling] = useState(false);
  const [chain, setChain] = useState<ChainCheck | null>(null);
  const [receipts, setReceipts] = useState<Receipt[] | null>(null);
  const [drift, setDrift] = useState<Drift | null>(null);
  const [showCleanup, setShowCleanup] = useState(false);
  const box = useFitHeight();

  useEffect(() => {
    teamApi.permissions().then(setMatrix).catch(() => undefined);
    teamApi.presence().then((p) => setPresence(p.presence)).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!allowed) return;
    let alive = true;
    const keep = <T,>(set: (v: T) => void) => (v: T) => alive && set(v);
    teamApi
      .members(studio.id)
      .then((m) => alive && (setMembers(m), setError(null)))
      .catch((e) => alive && setError(e.message));
    teamApi.guard(studio.id).then(keep(setGuard)).catch(() => undefined);
    teamApi.storage(studio.id).then(keep(setUsage)).catch(() => undefined);
    teamApi.connections(studio.id).then((c) => alive && setConnections(c.connections)).catch(() => undefined);
    if (can(studio, "audit.view")) teamApi.audit(studio.id, {}).then(keep(setActivity)).catch(() => undefined);
    if (lead) teamApi.invitations(studio.id).then(keep(setInvitations)).catch(() => undefined);
    if (manage) teamApi.review(studio.id).then(keep(setReview)).catch(() => undefined);
    if (can(studio, "audit.verify")) teamApi.verify(studio.id).then(keep(setChain)).catch(() => undefined);
    if (can(studio, "audit.view")) teamApi.receipts(studio.id).then(keep(setReceipts)).catch(() => undefined);
    if (manage) teamApi.drift(studio.id).then(keep(setDrift)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [studio, allowed, lead, manage, refreshKey, reload]);
  useEffect(() => {
    if (!allowed) return;
    teamApi.kit(studio.id, kitRole ?? undefined).then(setKit).catch(() => setKit(null));
  }, [studio.id, allowed, kitRole, refreshKey, reload]);

  // La cuenta del simulacro: por defecto, alguien de desarrollo que no seas tú (Javier en la demo)
  useEffect(() => {
    if (drillPerson || !members) return;
    const active = members.filter((m) => m.status === "active");
    // Mejor alguien conectado ahora (presencia compartida): es la cuenta que más preocupa si la roban
    const devs = active.filter((m) => !m.you && m.role === "developer");
    const pick = devs.find((m) => m.presence) ?? devs[0] ?? active.find((m) => !m.you) ?? active[0];
    if (pick) setDrillPerson(pick);
  }, [members, drillPerson]);
  async function runDrill(person: Member | null = drillPerson) {
    if (!person) return;
    setDrilling(true);
    try {
      setDrill(await teamApi.drill(studio.id, person.user_id));
    } catch (e) {
      notify("problem", (e as Error).message);
    } finally {
      setDrilling(false);
    }
  }
  // Al entrar en el simulacro se simula ya la cuenta elegida
  useEffect(() => {
    if (drillMode && drillPerson && !drill) void runDrill(drillPerson);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drillMode, drillPerson]);

  async function agree() {
    setBusy(true);
    try {
      const out = await teamApi.agree(studio.id);
      notify("stable", out.accepted ? `Accesos de ahora acordados (${out.accepted} cambios aceptados)` : "Accesos de ahora acordados");
      setReload((n) => n + 1);
    } catch (e) {
      notify("problem", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const zones = matrix?.zones ?? [];
  const byFloor = useMemo(() => peopleByFloor(members ?? [], zones), [members, zones]);
  const states = useMemo(() => {
    if (drillMode) return drill ? drillFloorStates(drill) : null;
    if (!matrix || tab !== "accesos") return null;
    const { role: r, limited } = selectionAccess(selection);
    return zoneStates(matrix, r, limited);
  }, [matrix, tab, selection, drillMode, drill]);
  const pending = (invitations ?? []).filter((i) => i.status === "pending").length;
  const isVisitor = (members ?? []).some((m) => m.you && m.email === "visitante@demo.gms");

  if (!allowed) return <NoTeamAccess studio={studio} games={games} />;

  async function decide(index: number, approve: boolean) {
    const item = guard?.pending[index];
    if (!item) return;
    setBusy(true);
    try {
      if (item.kind === "deploy") await teamApi.approveDeploy(studio.id, item.game_id, item.env ?? "prod", item.id, approve);
      else await teamApi.approveConfig(studio.id, item.game_id, item.id, approve);
      notify(approve ? "stable" : "info", approve ? `${item.title}: segunda llave dada` : `${item.title}: rechazado`);
      setReload((n) => n + 1);
    } catch (e) {
      notify("problem", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleRule() {
    const rule = guard?.rules.find((r) => r.action === "deploys.production");
    if (!rule) return;
    setBusy(true);
    try {
      await teamApi.setRule(studio.id, rule.action, rule.approvals === 2 ? 1 : 2);
      notify("stable", rule.approvals === 2 ? "Publicar en producción: una llave" : "Publicar en producción: doble llave");
      setReload((n) => n + 1);
    } catch (e) {
      notify("problem", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function changePresence(value: string | null) {
    try {
      const out = await teamApi.setPresence(value);
      setPresence(out.presence);
      setReload((n) => n + 1);
    } catch (e) {
      notify("problem", (e as Error).message);
    }
  }

  async function step(key: string, done: boolean) {
    try {
      setKit(await teamApi.markStep(studio.id, key, done));
    } catch (e) {
      notify("problem", (e as Error).message);
    }
  }

  async function leave(m: Member) {
    if (!window.confirm(`¿Salir de ${studio.name}?`)) return;
    try {
      await teamApi.removeMember(studio.id, m.user_id);
      window.location.href = "/";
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

  const openPerson = (m: Member) => {
    setOpened(m);
    const home = HOME_FLOOR[m.role];
    if (home && m.status === "active") setFloor(home);
  };

  const membersCard = (full: boolean) => (
    <MembersCard
      members={members ?? []}
      matrix={matrix}
      canInvite={lead}
      onInvite={() => setInviting(true)}
      onOpen={openPerson}
      full={full}
    />
  );

  return (
    <section className="panel shell-team" aria-labelledby="team-title" ref={box}>
      <h1 id="team-title" className="visually-hidden">
        Equipo, permisos y ajustes de {studio.name}
      </h1>
      <div className="shell-team-tabs">
        <div className="shell-team-tablist" role="tablist" aria-label="Sección">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            id={`tab-${t.key}`}
            aria-selected={tab === t.key && !drillMode}
            aria-controls="team-left"
            className={tab === t.key && !drillMode ? "active" : ""}
            onClick={() => (setTab(t.key), setDrillMode(false))}
          >
            {t.icon()} {t.label}
          </button>
        ))}
        </div>
        <button
          className={`shell-drill-toggle ${drillMode ? "active" : ""}`}
          aria-pressed={drillMode}
          onClick={() => setDrillMode((v) => !v)}
          title="Qué podría hacer alguien con una cuenta robada. No cambia nada ni queda en la crónica."
        >
          <ShieldIcon size={20} /> Simulacro <span className="small">· no se cambia nada real</span>
        </button>
      </div>
      {error && <div className="notice problem">{error}</div>}

      <div className="shell-team-grid">
        <div
          className="shell-team-left"
          id="team-left"
          tabIndex={0}
          {...(drillMode ? { role: "region", "aria-label": "Simulacro" } : { role: "tabpanel", "aria-labelledby": `tab-${tab}` })}
        >
          {drillMode && (
            <DrillPanel
              members={members ?? []}
              person={drillPerson}
              onPerson={(m) => (setDrillPerson(m), setDrill(null))}
              drill={drill}
              busy={drilling}
              onRun={() => runDrill()}
            />
          )}
          {!drillMode && tab === "accesos" && matrix && (
            <>
              <AccessSimulator matrix={matrix} members={members ?? []} selection={selection} onSelect={setSelection} />
              {membersCard(false)}
            </>
          )}
          {!drillMode && tab === "personas" && (
            <>
              <PresencePicker value={presence} onChange={changePresence} disabled={isVisitor} />
              {membersCard(true)}
              {lead && <InvitationsCard count={pending} onOpen={() => setShowInvitations(true)} />}
              <KitCard
                kit={kit}
                roles={(matrix?.roles ?? []).map((r) => ({ key: r.key, label: r.label }))}
                canTemplates={lead}
                onRole={setKitRole}
                onStep={step}
              />
            </>
          )}
          {!drillMode && tab === "auditoria" && (
            <section className="shell-team-card shell-chronicle-card" aria-label="Crónica completa">
              <header>
                <h2>Crónica del estudio</h2>
                <button className="shell-link-button" onClick={() => setShowMatrix(true)}>
                  Matriz de permisos →
                </button>
              </header>
              <Chronicle studio={studio} members={members ?? []} verify={can(studio, "audit.verify")} refreshKey={refreshKey} />
            </section>
          )}
          {!drillMode && tab === "infra" && (
            <>
              <StorageTypesCard usage={usage} />
              <ConnectionsCard connections={connections} compact={false} />
            </>
          )}
        </div>

        <div className="shell-team-center">
          {matrix && (
            <StudioBuilding
              studio={studio.name}
              zones={zones}
              states={states}
              byFloor={byFloor}
              selected={floor}
              onSelect={setFloor}
              drill={drillMode}
            />
          )}
          {drillMode || tab === "infra" ? (
            <div className="shell-team-bottom two">
              {drillMode ? (
                <ConnectionsCard connections={connections} />
              ) : (
                <RulesCard guard={guard} studio={studio} onToggle={toggleRule} busy={busy} />
              )}
              <ChronicleSealCard check={chain} entries={activity} onAll={() => (setDrillMode(false), setTab("auditoria"))} />
            </div>
          ) : (
            <div className="shell-team-bottom">
              <RulesCard guard={guard} studio={studio} onToggle={toggleRule} busy={busy} />
              <StorageCard usage={usage} onMore={() => setTab("infra")} />
              <ConnectionsCard connections={connections} />
            </div>
          )}
        </div>

        {drillMode ? (
          <div className="shell-team-right" tabIndex={0} role="region" aria-label="Resumen del simulacro y almacenamiento">
            <DrillSummaryCard drill={drill} />
            <StorageTypesCard usage={usage} />
            <CleanupSimulator studio={studio} compact onOpen={() => setShowCleanup(true)} notify={notify} onChanged={() => setReload((n) => n + 1)} />
          </div>
        ) : tab === "auditoria" ? (
          <div className="shell-team-right" tabIndex={0} role="region" aria-label="Crónica verificada, recibos y desviaciones">
            <ChronicleSealCard check={chain} entries={null} />
            <ReceiptsCard receipts={receipts} />
            {manage && <DriftCard drift={drift} studio={studio} onAgree={agree} busy={busy} />}
          </div>
        ) : tab === "infra" ? (
          <div className="shell-team-right" tabIndex={0} role="region" aria-label="Limpieza del almacenamiento">
            <CleanupSimulator studio={studio} notify={notify} onChanged={() => setReload((n) => n + 1)} />
          </div>
        ) : (
          <div className="shell-team-right" tabIndex={0} role="region" aria-label="Guardián, pases y actividad">
            <GuardianCard guard={guard} onDecide={decide} busy={busy} />
            <PassCard members={members ?? []} matrix={matrix} onOpen={openPerson} />
            {manage && <CleanupCard review={review} onReview={() => setReviewing(true)} />}
            {activity && <ActivityCard entries={activity} onAll={() => setTab("auditoria")} />}
          </div>
        )}
      </div>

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
            setEditing(null);
            notify("stable", `Acceso de ${m.name} actualizado`);
            setReload((n) => n + 1);
          }}
        />
      )}
      {opened && (
        <MemberDialog
          studio={studio}
          member={opened}
          matrix={matrix}
          onClose={() => setOpened(null)}
          onEdit={() => {
            setEditing(opened);
            setOpened(null);
          }}
          onOffboard={() => {
            setLeaving(opened);
            setOpened(null);
          }}
          onLeave={() => leave(opened)}
        />
      )}
      {leaving && (
        <OffboardDialog
          studio={studio}
          member={leaving}
          onClose={() => setLeaving(null)}
          onDone={() => {
            notify("info", `Salida segura aplicada: ${leaving.name} ya no tiene acceso`);
            setLeaving(null);
            setReload((n) => n + 1);
          }}
        />
      )}
      {reviewing && review && (
        <ReviewDialog
          studio={studio}
          review={review}
          members={members ?? []}
          onClose={() => setReviewing(false)}
          onChanged={() => setReload((n) => n + 1)}
          onEdit={(m) => {
            setReviewing(false);
            setEditing(m);
          }}
          notify={notify}
        />
      )}
      {showInvitations && (
        <InvitationsDialog invitations={invitations ?? []} matrix={matrix} onRevoke={revoke} onClose={() => setShowInvitations(false)} />
      )}
      {showCleanup && (
        <Modal title="Simulador de limpieza" onClose={() => setShowCleanup(false)}>
          <CleanupSimulator studio={studio} notify={notify} onChanged={() => setReload((n) => n + 1)} />
        </Modal>
      )}
      {showMatrix && matrix && (
        <Modal title="Matriz de permisos" onClose={() => setShowMatrix(false)}>
          <PermissionMatrix matrix={matrix} mine={role} limited={Boolean(studio.game_ids)} />
        </Modal>
      )}
    </section>
  );
}

/** La pantalla ocupa justo el alto de la ventana (como la imagen asentada): cada columna se desplaza por su cuenta. */
function useFitHeight() {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const top = el.getBoundingClientRect().top + window.scrollY;
      el.style.setProperty("--team-h", `${Math.max(600, window.innerHeight - top - 18)}px`);
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  return ref;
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
  const [email, setEmail] = useState("");
  const [task, setTask] = useState("");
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
          task: task.trim() || undefined,
          email: email.trim() || undefined,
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
        <label>
          Email (opcional: GMS le manda el enlace)
          <input
            type="email"
            value={email}
            maxLength={254}
            placeholder="laura@estudio.com"
            onChange={(e) => setEmail(e.target.value)}
            disabled={studio.slug === "demo"}
          />
          {studio.slug === "demo" && <span className="hint">En la demo no se envía correo: copia el enlace.</span>}
        </label>
        <AccessFields games={games} matrix={matrix} role={role} value={access} onChange={setAccess} />
        <label>
          Encargo (lo verá en su kit de bienvenida)
          <input value={task} maxLength={160} placeholder="Animaciones del jefe final" onChange={(e) => setTask(e.target.value)} />
        </label>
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
        {invitation.email_status === "sent" && (
          <div className="notice">Enviado por correo a {invitation.sent_to}. También puedes copiar el enlace.</div>
        )}
        {invitation.email_status === "failed" && (
          <div className="notice problem">No se pudo enviar el correo: copia el enlace y mándalo tú.</div>
        )}
        {invitation.email_status === "disabled" && (
          <div className="notice">Este servidor no tiene correo configurado: copia el enlace y mándalo tú.</div>
        )}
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
  const [title, setTitle] = useState(member.title ?? "");
  const [task, setTask] = useState(member.task ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSaved(
        await teamApi.updateMember(studio.id, member.user_id, {
          // Solo lo que cambió (vacío = sin puesto o sin encargo)
          ...(title.trim() !== (member.title ?? "") ? { title: title.trim() || null } : {}),
          ...(task.trim() !== (member.task ?? "") ? { task: task.trim() || null } : {}),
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
        <label>
          Puesto (lo que se ve junto a su nombre)
          <input value={title} maxLength={60} placeholder="Artista 3D" onChange={(e) => setTitle(e.target.value)} />
        </label>
        <AccessFields games={games} matrix={matrix} role={role} value={access} onChange={setAccess} />
        <label>
          Encargo
          <input value={task} maxLength={160} placeholder="Animaciones del jefe final" onChange={(e) => setTask(e.target.value)} />
        </label>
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

