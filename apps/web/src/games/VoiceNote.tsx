import { useEffect, useRef, useState } from "react";

export const MAX_VOICE_S = 60;

export type Voice = { blob: Blob; seconds: number };

/**
 * Nota de voz para el reporte: el jugador cuenta lo que ha pasado en vez de escribirlo.
 * Se graba en el navegador (MediaRecorder, Opus) y GMS la transcribe después con Whisper.
 */
export function VoiceNote({ value, onChange }: { value: Voice | null; onChange: (v: Voice | null) => void }) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (!value) return setUrl(null);
    const next = URL.createObjectURL(value.blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [value]);

  useEffect(() => () => stop(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Este navegador no permite grabar audio");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const mime = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported(m));
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined);
      const chunks: Blob[] = [];
      const began = performance.now();
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const seconds = Math.round((performance.now() - began) / 100) / 10;
        if (seconds >= 0.5) onChange({ blob: new Blob(chunks, { type: rec.mimeType }), seconds });
        setRecording(false);
      };
      rec.start(250);
      recorder.current = rec;
      setRecording(true);
      setElapsed(0);
      timer.current = window.setInterval(() => {
        const s = (performance.now() - began) / 1000;
        setElapsed(s);
        if (s >= MAX_VOICE_S) stop();
      }, 200);
    } catch {
      setError("No se pudo usar el micrófono (¿permiso denegado?)");
    }
  };

  function stop() {
    if (timer.current) window.clearInterval(timer.current);
    timer.current = null;
    if (recorder.current?.state === "recording") recorder.current.stop();
    recorder.current = null;
  }

  return (
    <div className="voice-note">
      {recording ? (
        <button type="button" className="voice-rec recording" onClick={stop}>
          <span className="rec-dot" /> Grabando… {elapsed.toFixed(0)} s / {MAX_VOICE_S} · Parar
        </button>
      ) : value && url ? (
        <>
          <audio src={url} controls />
          <button type="button" className="ghost-button" onClick={() => onChange(null)}>
            Borrar
          </button>
        </>
      ) : (
        <button type="button" className="voice-rec" onClick={start}>
          <MicIcon /> Añadir nota de voz <span className="muted">(se transcribe sola)</span>
        </button>
      )}
      {error && <span className="form-error">{error}</span>}
    </div>
  );
}

function MicIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}
