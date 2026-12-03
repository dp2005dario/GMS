import { useEffect, useState } from "react";

import { api, type BugReport, type Game, type Studio } from "../api";
import { relativeTime } from "../format";
import { CopyIcon } from "./Icons";

const SEVERITY: Record<BugReport["severity"], string> = { low: "Baja", medium: "Media", high: "Alta", critical: "Crítica" };
const STATUS: Record<BugReport["status"], string> = { open: "Abierto", resolved: "Resuelto", wont_fix: "No se arreglará" };
const FILTERS = [
  { id: "open", label: "Abiertos" },
  { id: "resolved", label: "Resueltos" },
  { id: "all", label: "Todos" },
] as const;
const TRIAGERS = ["owner", "admin", "developer", "qa"];

type Props = {
  studio: Studio;
  game: Game;
  refreshKey: number;
  selected: number | null;
  onSelect: (n: number | null) => void;
  notify: (tone: "stable" | "problem" | "info" | "growing", text: string) => void;
};

/** QA: los bugs que reportan los jugadores desde el juego, con su repetición exacta. */
export function QaPanel({ studio, game, refreshKey, selected, onSelect, notify }: Props) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("open");
  const [reports, setReports] = useState<BugReport[] | null>(null);
  const [detail, setDetail] = useState<BugReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .reports(studio.id, game.id, filter === "all" ? undefined : filter === "resolved" ? "resolved" : "open")
      .then((r) => alive && (setReports(r), setError(null)))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [studio.id, game.id, filter, refreshKey]);

  useEffect(() => {
    if (selected === null && reports && reports.length > 0) onSelect(reports[0].number);
  }, [reports, selected, onSelect]);

  useEffect(() => {
    if (selected === null) return setDetail(null);
    let alive = true;
    api
      .report(studio.id, game.id, selected)
      .then((r) => alive && setDetail(r))
      .catch(() => alive && (setDetail(null), onSelect(null)));
    return () => {
      alive = false;
    };
  }, [studio.id, game.id, selected, refreshKey, onSelect]);

  const setStatus = async (status: BugReport["status"]) => {
    if (!detail) return;
    try {
      const updated = await api.updateReport(studio.id, game.id, detail.number, status);
      setDetail({ ...updated, screenshot_url: detail.screenshot_url });
      setReports((list) => list?.map((r) => (r.number === updated.number ? updated : r)) ?? null);
      notify(status === "open" ? "info" : "stable", `Reporte #${updated.number}: ${STATUS[status].toLowerCase()}`);
    } catch (e) {
      notify("problem", (e as Error).message);
    }
  };

  const canTriage = TRIAGERS.includes(studio.role ?? "");
  return (
    <div className="qa">
      <div className="qa-list">
        <div className="segmented">
          {FILTERS.map((f) => (
            <button key={f.id} className={filter === f.id ? "active" : ""} onClick={() => setFilter(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
        {error && <p className="status problem">{error}</p>}
        {reports === null && !error && <p className="muted">Cargando reportes…</p>}
        {reports?.length === 0 && (
          <div className="empty">
            <strong>{filter === "open" ? "Ningún bug abierto" : "Nada por aquí"}</strong>
            <p className="muted">
              Los jugadores reportan desde el juego con el botón <b>Reportar bug</b> o la tecla <kbd>F8</kbd>. Prueba en la demo
              de LiveOps.
            </p>
          </div>
        )}
        {reports?.map((r) => (
          <button key={r.id} className={`qa-item ${selected === r.number ? "active" : ""}`} onClick={() => onSelect(r.number)}>
            <span className={`sev sev-${r.severity}`}>{SEVERITY[r.severity]}</span>
            <span className="qa-item-main">
              <strong>
                #{r.number} · {r.title}
              </strong>
              <span className="muted">
                {r.reporter ?? "Jugador"} · {r.environment} · {relativeTime(r.created_at)}
              </span>
            </span>
            {r.transcript_status !== "none" && <span className="badge" title="Con nota de voz">🎙</span>}
            {r.status !== "open" && <span className="badge">{STATUS[r.status]}</span>}
          </button>
        ))}
      </div>

      <div className="qa-detail">
        {!detail ? (
          <div className="preview-empty">Elige un reporte para ver su repetición</div>
        ) : (
          <>
            <div className="preview">
              <div className="preview-head">
                <span className="eyebrow">Repetición · {(detail.frames / 60).toFixed(1)} s · {detail.frames} fotogramas</span>
              </div>
              <iframe
                key={detail.number}
                title={`Repetición del reporte ${detail.number}`}
                src={`/play?replay=${detail.number}&studio=${studio.id}&game=${game.id}`}
                className="replay-frame"
              />
            </div>
            <div className="qa-info">
              <div className="qa-info-head">
                <div>
                  <span className={`sev sev-${detail.severity}`}>{SEVERITY[detail.severity]}</span>
                  <h2>
                    #{detail.number} · {detail.title}
                  </h2>
                </div>
                {canTriage && (
                  <div className="qa-actions">
                    {detail.status === "open" ? (
                      <>
                        <button className="ghost-button" onClick={() => setStatus("wont_fix")}>
                          No se arreglará
                        </button>
                        <button className="primary small" onClick={() => setStatus("resolved")}>
                          Marcar resuelto
                        </button>
                      </>
                    ) : (
                      <button className="ghost-button" onClick={() => setStatus("open")}>
                        Reabrir
                      </button>
                    )}
                  </div>
                )}
              </div>
              {detail.description && <p className="qa-description">{detail.description}</p>}
              {detail.voice_url && (
                <div className="qa-voice">
                  <span className="eyebrow">
                    Nota de voz{detail.voice_seconds ? ` · ${detail.voice_seconds.toFixed(1)} s` : ""}
                  </span>
                  <audio src={detail.voice_url} controls preload="none" />
                  {detail.transcript_status === "pending" && (
                    <p className="muted transcribing">
                      <span className="live-dot" /> Whisper la está transcribiendo…
                    </p>
                  )}
                  {detail.transcript_status === "done" && (
                    <blockquote className="qa-transcript">
                      {detail.transcript}
                      <span className="muted"> — transcrito con Whisper{detail.transcript_lang ? ` (${detail.transcript_lang})` : ""}</span>
                    </blockquote>
                  )}
                  {detail.transcript_status === "failed" && (
                    <p className="status problem">No se pudo transcribir la nota (el audio sigue disponible).</p>
                  )}
                </div>
              )}
              <dl className="qa-facts">
                <dt>Estado</dt>
                <dd>{STATUS[detail.status]}</dd>
                <dt>Reportado por</dt>
                <dd>
                  {detail.reporter ?? "Jugador"} · {relativeTime(detail.created_at)}
                </dd>
                <dt>Entorno</dt>
                <dd>
                  {detail.environment}
                  {detail.config_version !== null && ` · config v${detail.config_version}`}
                </dd>
                <dt>Rendimiento</dt>
                <dd>{detail.client.fps ? `${detail.client.fps} FPS` : "—"} {detail.client.viewport && `· ${detail.client.viewport}`}</dd>
                <dt>Huella del estado</dt>
                <dd className="mono">{detail.replay_hash}</dd>
              </dl>
              {detail.screenshot_url && (
                <a href={detail.screenshot_url} target="_blank" rel="noreferrer" className="qa-shot">
                  <img src={detail.screenshot_url} alt="Captura del jugador al reportar" />
                </a>
              )}
              <div className="qa-cli">
                <span className="eyebrow">Desde la terminal</span>
                <code>gms reproduce {detail.number}</code>
                <button
                  className="icon-button"
                  aria-label="Copiar comando"
                  onClick={() => navigator.clipboard.writeText(`gms reproduce ${detail.number}`)}
                >
                  <CopyIcon />
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
