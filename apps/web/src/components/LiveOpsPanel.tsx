import { useCallback, useEffect, useMemo, useState } from "react";

import { api, type ConfigValues, type ConfigVersion, type EnvironmentConfig, type Game, type Me, type Parameter, type Studio } from "../api";
import { relativeTime } from "../format";
import { TEMPLATES, approvalReasons, inCorridor, stepFor } from "../liveops";
import { can } from "../permissions";

type Props = {
  studio: Studio;
  game: Game;
  env: "dev" | "qa" | "prod";
  me: Me | null;
  refreshKey: number;
  notify: (tone: "stable" | "growing" | "problem" | "info", text: string) => void;
};

export function LiveOpsPanel({ studio, game, env, me, refreshKey, notify }: Props) {
  const [config, setConfig] = useState<EnvironmentConfig | null>(null);
  const [history, setHistory] = useState<ConfigVersion[]>([]);
  const [draft, setDraft] = useState<ConfigValues>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const canManage = can(studio, "liveops.approve");
  const canOperate = can(studio, "liveops.change");
  const canKeys = can(studio, "liveops.keys");

  const load = useCallback(async () => {
    const [c, h] = await Promise.all([
      api.config(studio.id, game.id, env),
      api.configHistory(studio.id, game.id, env),
    ]);
    setConfig(c);
    setHistory(h);
  }, [studio.id, game.id, env]);

  useEffect(() => {
    setConfig(null);
    setDraft({});
    load().catch((e) => setError(e.message));
  }, [load]);
  useEffect(() => {
    if (refreshKey) load().catch(() => undefined);
  }, [refreshKey, load]);

  // Clave de vista previa para la arena embebida (se crea una vez por juego y entorno y se guarda en la sesión).
  useEffect(() => {
    const storageKey = `gms.preview.${game.id}.${env}`;
    const stored = safeSession(() => sessionStorage.getItem(storageKey));
    if (stored) return setPreviewKey(stored);
    if (!canKeys) return setPreviewKey(null);
    api
      .createKey(studio.id, game.id, env, "Vista previa del panel")
      .then(({ key }) => {
        safeSession(() => sessionStorage.setItem(storageKey, key));
        setPreviewKey(key);
      })
      .catch(() => setPreviewKey(null));
  }, [studio.id, game.id, env, canKeys]);

  const values = config?.values ?? {};
  const edited = useMemo(() => Object.fromEntries(Object.entries(draft).filter(([k, v]) => values[k] !== v)), [draft, values]);
  const reasons = config ? approvalReasons(config.parameters, values, { ...values, ...edited }) : [];
  const previousActive = history.find((v) => v.status === "superseded");

  async function apply() {
    setBusy(true);
    setError(null);
    try {
      const version = await api.changeConfig(studio.id, game.id, env, edited, reason.trim() || undefined);
      notify(
        version.status === "active" ? "stable" : "info",
        version.status === "active"
          ? `Configuración v${version.number} activa en ${env}`
          : `v${version.number} enviada: falta la segunda llave`,
      );
      setDraft({});
      setReason("");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function act(action: () => Promise<ConfigVersion>, message: (v: ConfigVersion) => string) {
    setError(null);
    try {
      const version = await action();
      notify("stable", message(version));
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (!config) return <div className="splash inline">{error ?? "Cargando LiveOps…"}</div>;

  const useTemplate = (name: keyof typeof TEMPLATES) =>
    api
      .defineParameters(studio.id, game.id, TEMPLATES[name].parameters)
      .then(() => (notify("growing", `Plantilla «${TEMPLATES[name].label}» aplicada`), load()))
      .catch((e) => setError(e.message));

  const knownKeys = new Set(Object.values(TEMPLATES).flatMap((t) => t.parameters.map((p) => p.key)));
  const outdated = config.parameters.length > 0 && !config.parameters.some((p) => knownKeys.has(p.key));

  if (config.parameters.length === 0 || outdated) {
    return (
      <div className="empty">
        <h2>{outdated ? `Los valores en vivo de ${game.name} no corresponden a ninguna demo` : `${game.name} aún no tiene valores en vivo`}</h2>
        <p>Elige una demo: GMS crea sus parámetros con límites y corredor seguro, y el juego se conecta solo.</p>
        {canManage ? (
          <div className="template-picker">
            {(Object.keys(TEMPLATES) as (keyof typeof TEMPLATES)[]).map((name) => (
              <button key={name} className="template" onClick={() => useTemplate(name)}>
                <strong>{TEMPLATES[name].label}</strong>
                <span>{TEMPLATES[name].description}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="muted">Pide a un administrador del estudio que los configure.</p>
        )}
        {error && <div className="notice problem">{error}</div>}
      </div>
    );
  }

  return (
    <div className="liveops">
      <section className="preview">
        <div className="preview-head">
          <span className="eyebrow">Demo en vivo · {env}</span>
          {previewKey && (
            <a className="ghost-button" href={`/play#key=${previewKey}`} target="_blank" rel="noreferrer">
              Jugar a pantalla completa ↗
            </a>
          )}
        </div>
        {previewKey ? (
          <iframe title="Demo en vivo" src={`/play?preview=1#key=${previewKey}`} allow="microphone; fullscreen" />
        ) : (
          <div className="preview-empty">La vista previa necesita una clave del entorno (solo administradores).</div>
        )}
      </section>

      <section className="controls">
        <div className="controls-head">
          <div>
            <span className="eyebrow">Configuración en vivo</span>
            <h2>{config.active ? `Versión ${config.active.number}` : "Valores por defecto"}</h2>
          </div>
          {canOperate && previousActive && (
            <button
              className="revert-button"
              onClick={() =>
                act(
                  () => api.revertConfig(studio.id, game.id, env, previousActive.number),
                  (v) => `Revertida a la v${previousActive.number} (ahora v${v.number})`,
                )
              }
            >
              Revertir configuración
            </button>
          )}
        </div>

        <div className="dials">
          {config.parameters.map((p) => (
            <Dial
              key={p.key}
              parameter={p}
              live={values[p.key]}
              value={draft[p.key] ?? values[p.key]}
              disabled={!canOperate}
              onChange={(v) => setDraft((d) => ({ ...d, [p.key]: v }))}
            />
          ))}
        </div>

        {Object.keys(edited).length > 0 && (
          <div className="apply-bar">
            {reasons.length > 0 && (
              <>
                <div className="notice warn">Doble llave: {reasons.join(" · ")}. Otra persona tendrá que aprobarlo.</div>
                <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Motivo del cambio (obligatorio)" />
              </>
            )}
            <div className="form-actions">
              <button className="secondary" onClick={() => setDraft({})}>
                Descartar
              </button>
              <button className="primary" disabled={busy || (reasons.length > 0 && !reason.trim())} onClick={apply}>
                {busy ? "Aplicando…" : reasons.length > 0 ? "Pedir aprobación" : `Aplicar en ${env}`}
              </button>
            </div>
          </div>
        )}
        {error && <div className="notice problem">{error}</div>}

        {config.pending.length > 0 && (
          <div className="pending">
            <span className="eyebrow">Esperando segunda llave</span>
            {config.pending.map((v) => (
              <div key={v.id} className="pending-item">
                <div>
                  <strong>v{v.number}</strong> <Changes version={v} parameters={config.parameters} />
                  <p className="muted">{v.reason}</p>
                </div>
                {canManage && (
                  <div className="pending-actions">
                    <button className="ghost-button" onClick={() => act(() => api.rejectConfig(studio.id, game.id, v.id), (x) => `v${x.number} rechazada`)}>
                      Rechazar
                    </button>
                    <button
                      className="primary small"
                      disabled={v.created_by === me?.id}
                      title={v.created_by === me?.id ? "La doble llave exige que apruebe otra persona" : undefined}
                      onClick={() => act(() => api.approveConfig(studio.id, game.id, v.id), (x) => `v${x.number} aprobada y activa`)}
                    >
                      Aprobar
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="history">
          <span className="eyebrow">Historial</span>
          {history.length === 0 && <p className="muted">Sin cambios todavía: el juego usa los valores por defecto.</p>}
          {history.map((v) => (
            <div key={v.id} className={`history-item ${v.status}`}>
              <span className="mono strong">v{v.number}</span>
              <span className="history-changes">
                <Changes version={v} parameters={config.parameters} />
              </span>
              <span className={`badge ${v.status}`}>{STATUS[v.status]}</span>
              <span className="muted">{relativeTime(v.created_at)}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

const STATUS: Record<ConfigVersion["status"], string> = {
  active: "activa",
  pending: "pendiente",
  superseded: "anterior",
  rejected: "rechazada",
};

function Changes({ version, parameters }: { version: ConfigVersion; parameters: Parameter[] }) {
  const label = (k: string) => parameters.find((p) => p.key === k)?.label ?? k;
  return (
    <>
      {Object.entries(version.changes).map(([k, c]) => (
        <span key={k} className="change">
          {label(k)}: {fmt(c.from)} → <strong>{fmt(c.to)}</strong>
        </span>
      ))}
    </>
  );
}

function Dial({
  parameter: p,
  live,
  value,
  disabled,
  onChange,
}: {
  parameter: Parameter;
  live: number | boolean;
  value: number | boolean;
  disabled: boolean;
  onChange: (v: number | boolean) => void;
}) {
  const changed = value !== live;
  if (p.type === "boolean") {
    return (
      <div className={`dial ${changed ? "changed" : ""}`}>
        <div className="dial-head">
          <span>{p.label}</span>
          {p.critical && <span className="badge critical">Doble llave</span>}
        </div>
        <button
          className={`switch ${value ? "on" : ""}`}
          role="switch"
          aria-checked={Boolean(value)}
          disabled={disabled}
          onClick={() => onChange(!value)}
        >
          <span className="knob" />
          {value ? "Activado" : "Desactivado"}
        </button>
      </div>
    );
  }
  const min = p.min_value ?? 0;
  const max = p.max_value ?? 100;
  const pct = (v: number) => ((v - min) / (max - min)) * 100;
  const numeric = value as number;
  const safe = inCorridor(p, numeric);
  return (
    <div className={`dial ${changed ? "changed" : ""} ${safe ? "" : "danger"}`}>
      <div className="dial-head">
        <span>{p.label}</span>
        <span className="dial-value mono">
          {changed && <span className="muted">{fmt(live)} → </span>}
          {fmt(numeric)}
          {p.unit ? ` ${p.unit}` : ""}
        </span>
      </div>
      <div className="track">
        {p.safe_min !== null && p.safe_max !== null && (
          <span className="corridor" style={{ left: `${pct(p.safe_min)}%`, width: `${pct(p.safe_max) - pct(p.safe_min)}%` }} />
        )}
        <span className="live-marker" style={{ left: `${pct(live as number)}%` }} title={`En vivo: ${fmt(live)}`} />
        <input
          type="range"
          min={min}
          max={max}
          step={stepFor(p)}
          value={numeric}
          disabled={disabled}
          onChange={(e) => onChange(Number(e.target.value))}
          aria-label={p.label}
        />
      </div>
      <div className="dial-foot muted">
        <span>{fmt(min)}</span>
        {!safe ? <span className="danger-text">Fuera del corredor seguro</span> : <span>corredor {fmt(p.safe_min ?? min)}–{fmt(p.safe_max ?? max)}</span>}
        <span>{fmt(max)}</span>
      </div>
    </div>
  );
}

function fmt(v: number | boolean | null | undefined): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return v ? "sí" : "no";
  return String(Math.round(v * 100) / 100);
}

function safeSession<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch {
    return null;
  }
}
