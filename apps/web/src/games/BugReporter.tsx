import { useEffect, useState } from "react";

import type { BugCapture, GameHandle } from "./shared/types";
import { VoiceNote, type Voice } from "./VoiceNote";

const SEVERITIES = [
  { id: "low", label: "Baja" },
  { id: "medium", label: "Media" },
  { id: "high", label: "Alta" },
  { id: "critical", label: "Crítica" },
] as const;

type Sent = { number: number } | null;

/**
 * Botón «Reportar bug» dentro del juego (o tecla F8). Al pulsarlo se captura AL MOMENTO la repetición
 * exacta de los últimos segundos y una imagen del fotograma; luego el jugador escribe qué ha pasado.
 */
export function BugReporter({
  handle,
  apiKey,
  configVersion,
  compact,
}: {
  handle: GameHandle | null;
  apiKey: string;
  configVersion: number | null;
  compact: boolean;
}) {
  const [capture, setCapture] = useState<BugCapture | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [severity, setSeverity] = useState<(typeof SEVERITIES)[number]["id"]>("medium");
  const [reporter, setReporter] = useState(() => localStorage.getItem("gms.reporter") ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent>(null);
  const [voice, setVoice] = useState<Voice | null>(null);

  const open = async () => {
    if (!handle || capture) return;
    const c = await handle.capture();
    setCapture(c);
    setPreview(c.screenshot ? URL.createObjectURL(c.screenshot) : null);
    setSent(null);
    setError(null);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F8") {
        e.preventDefault();
        void open();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const close = () => {
    if (preview) URL.revokeObjectURL(preview);
    setCapture(null);
    setPreview(null);
    setTitle("");
    setDescription("");
    setVoice(null);
  };

  const submit = async () => {
    if (!capture?.replay) return;
    setBusy(true);
    setError(null);
    localStorage.setItem("gms.reporter", reporter);
    try {
      const response = await fetch("/api/v1/runtime/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-GMS-Key": apiKey },
        body: JSON.stringify({
          title: title.trim().length >= 3 ? title : "Nota de voz",
          description: description || null,
          severity,
          reporter: reporter || null,
          config_version: configVersion,
          replay: capture.replay,
          screenshot: capture.screenshot ? await toBase64(capture.screenshot) : null,
          voice: voice ? await toBase64(voice.blob) : null,
          voice_seconds: voice?.seconds ?? null,
          client: {
            browser: navigator.userAgent.slice(0, 160),
            screen: `${window.screen.width}×${window.screen.height}`,
            viewport: `${window.innerWidth}×${window.innerHeight}`,
            fps: capture.fps,
            language: navigator.language,
          },
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof payload.detail === "string" ? payload.detail : "No se pudo enviar");
      close();
      setSent({ number: payload.number });
      window.setTimeout(() => setSent(null), 5000);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const seconds = capture?.replay ? Math.round((capture.replay.endFrame - capture.replay.startFrame) / 60) : 0;
  return (
    <>
      <button className={`bug-button ${compact ? "compact" : ""}`} onClick={open} disabled={!handle} title="Reportar bug (F8)">
        <BugIcon /> {!compact && <span>Reportar bug</span>} {!compact && <kbd>F8</kbd>}
      </button>
      {sent && <div className="bug-sent">Reporte #{sent.number} enviado · el estudio ya lo tiene con la repetición</div>}
      {capture && (
        <div className="bug-overlay" onKeyDown={(e) => e.stopPropagation()}>
          <form
            className="bug-dialog"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <header>
              <BugIcon />
              <div>
                <h2>Reportar bug</h2>
                <p>Se adjunta la repetición exacta de los últimos {seconds} s y esta imagen.</p>
              </div>
            </header>
            {preview && <img src={preview} alt="Captura del momento del reporte" />}
            <label>
              Qué ha pasado
              <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="Ej.: el coche atraviesa el muro en la curva 3" required={!voice} minLength={3} />
            </label>
            <label>
              Detalles <span className="muted">(opcional)</span>
              <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} rows={3} placeholder="Qué esperabas que pasara, qué hiciste justo antes…" />
            </label>
            <VoiceNote value={voice} onChange={setVoice} />
            <div className="bug-row">
              <fieldset>
                <legend>Gravedad</legend>
                <div className="segmented">
                  {SEVERITIES.map((s) => (
                    <button type="button" key={s.id} className={`${severity === s.id ? "active" : ""} sev-${s.id}`} onClick={() => setSeverity(s.id)}>
                      {s.label}
                    </button>
                  ))}
                </div>
              </fieldset>
              <label>
                Tu nombre <span className="muted">(opcional)</span>
                <input value={reporter} onChange={(e) => setReporter(e.target.value)} maxLength={60} placeholder="Noelia (QA)" />
              </label>
            </div>
            {error && <p className="form-error">{error}</p>}
            <div className="form-actions">
              <button type="button" className="ghost-button" onClick={close}>
                Cancelar
              </button>
              <button className="primary" disabled={busy || (title.trim().length < 3 && !voice) || !capture.replay}>
                {busy ? "Enviando…" : "Enviar reporte"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function BugIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <path d="M8 6a4 4 0 0 1 8 0M6 10h12v4a6 6 0 0 1-12 0zM12 10v10M3 13h3M18 13h3M4 7l3 2M20 7l-3 2M4 20l3-2M20 20l-3-2" />
    </svg>
  );
}
