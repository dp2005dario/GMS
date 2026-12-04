import { useCallback, useEffect, useState } from "react";

import {
  api,
  type Build,
  type DeployOverview,
  type Game,
  type Rollout,
  type RolloutHealth,
  type Studio,
  type VersionHealth,
} from "../api";
import { relativeTime } from "../format";
import type { Platform } from "../platforms";
import { PlatformLogo } from "./PlatformLogo";
import { can } from "../permissions";

const PRESETS = [
  { id: "normal", label: "Normal · 10 → 50 → 100 %", stages: [10, 50, 100] },
  { id: "prudente", label: "Prudente · 5 → 25 → 50 → 100 % (para juegos con muchos jugadores)", stages: [5, 25, 50, 100] },
  { id: "rapido", label: "Rápido · 25 → 100 %", stages: [25, 100] },
];
const BAKES = [
  { seconds: 90, label: "90 s (demo)" },
  { seconds: 300, label: "5 min" },
  { seconds: 1800, label: "30 min" },
  { seconds: 7200, label: "2 h" },
];
const STATUS: Record<Rollout["status"], string> = {
  awaiting: "Esperando la segunda llave",
  running: "En curso",
  paused: "En pausa",
  completed: "Completado",
  rolled_back: "Revertido",
  cancelled: "Cancelado",
};

type Props = {
  studio: Studio;
  game: Game;
  env: string;
  refreshKey: number;
  notify: (tone: "stable" | "problem" | "info" | "growing", text: string) => void;
};

/** Despliegues graduales: qué versión juega cada plataforma y lanzamientos con reversión automática. */
export function DeploysPanel({ studio, game, env, refreshKey, notify }: Props) {
  const [data, setData] = useState<DeployOverview | null>(null);
  const [builds, setBuilds] = useState<Build[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [launching, setLaunching] = useState<Platform | null>(null);

  const load = useCallback(() => {
    api
      .deploys(studio.id, game.id, env)
      .then((d) => (setData(d), setError(null)))
      .catch((e) => setError(e.message));
  }, [studio.id, game.id, env]);

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 5000);
    return () => window.clearInterval(timer);
  }, [load, refreshKey]);

  useEffect(() => {
    api.builds(studio.id, game.id).then(setBuilds).catch(() => setBuilds([]));
  }, [studio.id, game.id, refreshKey]);

  const act = async (rollout: Rollout, action: "pause" | "resume" | "promote" | "rollback") => {
    try {
      const r = await api.rolloutAction(studio.id, game.id, env, rollout.id, action);
      const verb = { pause: "pausado", resume: "reanudado", promote: `al ${r.percent} %`, rollback: "revertido" }[action];
      notify(action === "rollback" ? "problem" : "stable", `Lanzamiento de v${r.build.label}: ${verb}`);
      load();
    } catch (e) {
      notify("problem", (e as Error).message);
    }
  };

  const canOperate = can(studio, "deploys.operate");
  if (error) return <p className="status problem">{error}</p>;
  if (!data) return <p className="muted">Cargando despliegues…</p>;
  return (
    <div className="deploys">
      <p className="muted deploys-intro">
        Cada lanzamiento llega primero a un pequeño % de jugadores. GMS compara en directo la versión nueva con la estable
        (errores por jugador y FPS) y <strong>la revierte sola</strong> si va peor; si va bien, avanza de etapa.
      </p>
      {data.platforms.map(({ platform, stable, rollout }) => (
        <section key={platform} className="deploy-card">
          <header>
            <PlatformLogo platform={platform} size={20} />
            <div>
              <span className="eyebrow">Versión estable en {env}</span>
              <strong className="mono">{stable ? `v${stable.label}` : "sin publicar"}</strong>
            </div>
            {!rollout && canOperate && (
              <button className="primary small" onClick={() => setLaunching(launching === platform ? null : platform)}>
                {stable ? "Lanzar versión nueva" : "Publicar primera versión"}
              </button>
            )}
          </header>
          {launching === platform && !rollout && (
            <LaunchForm
              builds={builds.filter((b) => b.platform === platform && b.status === "uploaded" && b.id !== stable?.id)}
              first={!stable}
              onCancel={() => setLaunching(null)}
              onLaunch={async (body) => {
                try {
                  const r = await api.startRollout(studio.id, game.id, env, body);
                  notify("growing", r.status === "completed" ? `v${r.build.label} publicada` : `Lanzando v${r.build.label} al ${r.percent} %`);
                  setLaunching(null);
                  load();
                } catch (e) {
                  notify("problem", (e as Error).message);
                }
              }}
            />
          )}
          {rollout && (
            <RolloutView studio={studio} game={game} env={env} rollout={rollout} canOperate={canOperate} onAction={act} />
          )}
        </section>
      ))}
      {data.history.length > 0 && (
        <section className="deploy-history">
          <h3>Lanzamientos anteriores</h3>
          {data.history.map((r) => (
            <div key={r.id} className={`history-row ${r.status}`}>
              <PlatformLogo platform={r.platform} size={14} muted />
              <span className="mono">v{r.build.label}</span>
              <span className={`badge deploy-${r.status}`}>{STATUS[r.status]}</span>
              <span className="muted history-reason">{r.reason ?? ""}</span>
              <span className="muted">{relativeTime(r.finished_at ?? r.created_at)}</span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

function LaunchForm({
  builds,
  first,
  onCancel,
  onLaunch,
}: {
  builds: Build[];
  first: boolean;
  onCancel: () => void;
  onLaunch: (body: { build_number: number; stages: number[]; bake_seconds: number; reason?: string }) => void;
}) {
  const [number, setNumber] = useState<number | null>(builds[0]?.number ?? null);
  const [preset, setPreset] = useState(PRESETS[0].id);
  const [bake, setBake] = useState(BAKES[0].seconds);
  const [reason, setReason] = useState("");
  if (builds.length === 0) return <p className="muted">No hay builds subidas de esta plataforma para lanzar.</p>;
  return (
    <form
      className="launch-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (number) onLaunch({ build_number: number, stages: PRESETS.find((p) => p.id === preset)!.stages, bake_seconds: bake, reason: reason || undefined });
      }}
    >
      <label>
        Build
        <select value={number ?? ""} onChange={(e) => setNumber(Number(e.target.value))}>
          {builds.map((b) => (
            <option key={b.id} value={b.number}>
              #{b.number} · v{b.version ?? "?"} · {relativeTime(b.created_at)}
            </option>
          ))}
        </select>
      </label>
      {!first && (
        <>
          <label>
            Etapas
            <select value={preset} onChange={(e) => setPreset(e.target.value)}>
              {PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Espera mínima en cada etapa
            <select value={bake} onChange={(e) => setBake(Number(e.target.value))}>
              {BAKES.map((b) => (
                <option key={b.seconds} value={b.seconds}>
                  {b.label}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      <label className="wide">
        Motivo <span className="muted">(opcional)</span>
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="Ej.: arreglo del muro de la curva 3" />
      </label>
      {first && <p className="muted wide">Es la primera versión de esta plataforma: se publica directamente para todos.</p>}
      <div className="form-actions wide">
        <button type="button" className="ghost-button" onClick={onCancel}>
          Cancelar
        </button>
        <button className="primary">{first ? "Publicar" : "Empezar lanzamiento"}</button>
      </div>
    </form>
  );
}

function RolloutView({
  studio,
  game,
  env,
  rollout,
  canOperate,
  onAction,
}: {
  studio: Studio;
  game: Game;
  env: string;
  rollout: Rollout;
  canOperate: boolean;
  onAction: (r: Rollout, action: "pause" | "resume" | "promote" | "rollback") => void;
}) {
  const [health, setHealth] = useState<RolloutHealth | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .rolloutHealth(studio.id, game.id, env, rollout.id)
        .then((h) => alive && setHealth(h))
        .catch(() => undefined);
    load();
    const timer = window.setInterval(() => (load(), setNow(Date.now())), 3000);
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.clearInterval(clock);
    };
  }, [studio.id, game.id, env, rollout.id]);

  if (rollout.status === "awaiting") {
    return (
      <div className="rollout">
        <span className="eyebrow">Lanzamiento esperando la segunda llave · v{rollout.build.label}</span>
        <p className="muted">
          {rollout.created_by ? `${rollout.created_by} pidió publicarla. ` : ""}El guardián de producción pide que otra
          persona lo apruebe antes de llegar a ningún jugador. Se aprueba o se rechaza en{" "}
          <a href={`/${studio.slug}/equipo`}>Equipo → Guardián de producción</a>.
        </p>
      </div>
    );
  }
  const elapsed = (now - new Date(rollout.stage_started_at).getTime()) / 1000;
  const left = Math.max(0, rollout.bake_seconds - elapsed);
  const last = rollout.stage >= rollout.stages.length - 1;
  const verdict = health?.verdict;
  return (
    <div className="rollout">
      <div className="rollout-head">
        <div>
          <span className="eyebrow">
            Lanzamiento {STATUS[rollout.status].toLowerCase()} · v{rollout.build.label}
          </span>
          <div className="rollout-percent">
            {rollout.percent}
            <span>% de los jugadores</span>
          </div>
        </div>
        {canOperate && (
          <div className="rollout-actions">
            {rollout.status === "running" ? (
              <button className="ghost-button" onClick={() => onAction(rollout, "pause")}>
                Pausar
              </button>
            ) : (
              <button className="ghost-button" onClick={() => onAction(rollout, "resume")}>
                Reanudar
              </button>
            )}
            {can(studio, "deploys.promote") && (
              <button className="ghost-button" onClick={() => onAction(rollout, "promote")}>
                {last ? "Completar ya" : "Siguiente etapa ya"}
              </button>
            )}
            <button className="danger" onClick={() => onAction(rollout, "rollback")}>
              Revertir
            </button>
          </div>
        )}
      </div>

      <ol className="stages">
        {rollout.stages.map((p, i) => (
          <li key={p} className={i < rollout.stage ? "done" : i === rollout.stage ? "current" : ""}>
            <span>{p} %</span>
          </li>
        ))}
      </ol>
      <p className="muted rollout-clock">
        {rollout.status === "paused"
          ? "En pausa: no avanza ni se revierte solo."
          : verdict === "insufficient"
            ? "Esperando a tener suficientes jugadores en la versión nueva para juzgarla…"
            : left > 0
              ? `Observando esta etapa: ${formatSeconds(left)} para ${last ? "completar" : "avanzar"} si sigue sana.`
              : `Espera cumplida: ${last ? "se completará" : "avanzará"} en la próxima comprobación si sigue sana.`}
      </p>

      {health && (
        <div className="health-compare">
          <HealthColumn title={`Nueva · v${rollout.build.label}`} h={health.canary} highlight={verdict} />
          <HealthColumn title={rollout.baseline ? `Estable · v${rollout.baseline.label}` : "Estable"} h={health.baseline} />
          <div className={`verdict verdict-${verdict}`}>
            {verdict === "healthy" && "✓ Sana: va igual o mejor que la estable"}
            {verdict === "unhealthy" && "✗ Peor que la estable: se revertirá en la próxima comprobación"}
            {verdict === "insufficient" && "… Aún no hay datos suficientes"}
            {health.reasons.map((r) => (
              <span key={r}>{r}</span>
            ))}
          </div>
        </div>
      )}

      {rollout.checks && rollout.checks.length > 0 && (
        <details className="checks">
          <summary>Comprobaciones automáticas ({rollout.checks.length})</summary>
          <ul>
            {rollout.checks.slice(0, 15).map((c) => (
              <li key={c.at}>
                <span className="mono muted">{new Date(c.at).toLocaleTimeString("es")}</span>
                <span className={`verdict-dot verdict-${c.verdict}`} />
                {c.percent} % · {c.canary.sessions} jugadores · {fmtRate(c.canary.error_rate)} errores/jugador
                {c.action !== "none" && <strong> → {ACTIONS[c.action]}</strong>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

const ACTIONS = { advance: "avanza", complete: "completado", rollback: "revertido", none: "" };

function HealthColumn({ title, h, highlight }: { title: string; h: VersionHealth | null; highlight?: string }) {
  return (
    <div className={`health-col ${highlight === "unhealthy" ? "bad" : ""}`}>
      <span className="eyebrow">{title}</span>
      {h ? (
        <dl>
          <dt>Jugadores</dt>
          <dd>{h.sessions.toLocaleString("es")}</dd>
          <dt>Errores por jugador</dt>
          <dd>{fmtRate(h.error_rate)}</dd>
          <dt>FPS medios</dt>
          <dd>{h.fps ?? "—"}</dd>
        </dl>
      ) : (
        <p className="muted">Sin versión anterior con la que comparar</p>
      )}
    </div>
  );
}

const fmtRate = (r: number | null) => (r === null ? "—" : r.toFixed(3));
const formatSeconds = (s: number) => (s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.round(s)} s`);
