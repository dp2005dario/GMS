import { useEffect, useState } from "react";

import type { GameHandle } from "./shared/types";

const SPEEDS = [0.25, 0.5, 1, 2, 4];

/** Controles de la repetición: reproducir/pausar, fotograma a fotograma, velocidad y línea de tiempo. */
export function ReplayBar({ handle, title }: { handle: GameHandle | null; title: string }) {
  const player = handle?.player ?? null;
  const [, tick] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 100);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!player) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === " ") (e.preventDefault(), (player.playing = !player.playing));
      if (e.key === "ArrowRight") (e.preventDefault(), (player.playing = false), player.stepOnce());
      if (e.key === "ArrowLeft") (e.preventDefault(), (player.playing = false), player.seek(player.position - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [player]);

  if (!player) return <div className="replay-bar">Preparando la repetición…</div>;
  const restart = () => {
    player.seek(0);
    player.playing = true;
  };
  return (
    <div className="replay-bar">
      <div className="replay-title">
        <span className="eyebrow">Repetición exacta</span>
        <strong>{title}</strong>
      </div>
      <div className="replay-controls">
        <button onClick={restart} title="Desde el principio">⏮</button>
        <button onClick={() => (player.playing = false, player.seek(player.position - 1))} title="Fotograma anterior (←)">
          ◀▮
        </button>
        <button
          className="replay-play"
          onClick={() => (player.ended ? restart() : (player.playing = !player.playing))}
          title="Reproducir / pausa (espacio)"
        >
          {player.playing ? "❚❚" : "▶"}
        </button>
        <button onClick={() => (player.playing = false, player.stepOnce())} title="Fotograma siguiente (→)">
          ▮▶
        </button>
        <div className="replay-speeds">
          {SPEEDS.map((s) => (
            <button key={s} className={player.speed === s ? "active" : ""} onClick={() => (player.speed = s)}>
              {s}×
            </button>
          ))}
        </div>
      </div>
      <input
        className="replay-timeline"
        type="range"
        min={0}
        max={player.total}
        value={player.position}
        onChange={(e) => {
          player.playing = false;
          player.seek(Number(e.target.value));
        }}
        aria-label="Línea de tiempo"
      />
      <div className="replay-meta">
        <span className="mono">
          fotograma {player.position} / {player.total} · {(player.position / 60).toFixed(2)} s
        </span>
        {player.verified === true && <span className="replay-ok">✓ Estado final idéntico al del jugador</span>}
        {player.incompatible && player.verified !== true && (
          <span className="replay-bad">Grabada con otra versión de la simulación (v{player.replay.v}): puede no coincidir</span>
        )}
        {!player.incompatible && player.verified === false && (
          <span className="replay-bad">✗ El estado final no coincide: el juego ya no se comporta igual que cuando se grabó</span>
        )}
        {player.verified === null && !player.incompatible && <span className="muted">Al llegar al final se comprueba la huella del estado</span>}
      </div>
    </div>
  );
}
