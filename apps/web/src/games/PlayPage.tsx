import { GMS } from "@gms/sdk";
import { useEffect, useState } from "react";

import { DUNGEON_LABELS, DungeonGame } from "./dungeon/DungeonGame";
import { DUNGEON_DEFAULTS, type DungeonConfig } from "./dungeon/sim";
import { RACING_LABELS, RacingGame } from "./racing/RacingGame";
import { RACING_DEFAULTS, type RacingConfig } from "./racing/sim";

type Values = Record<string, number | boolean>;
type Status = { version: number; env: string; online: boolean };

/** Detecta qué demo cargar por los parámetros que define GMS (o por ?demo=). */
type Demo = "racing" | "dungeon";
function detectDemo(values: Values): Demo | null {
  if ("boss_hp" in values) return "dungeon";
  if ("top_speed" in values) return "racing";
  return null;
}

const LABELS: Record<string, string> = { ...RACING_LABELS, ...DUNGEON_LABELS };

/**
 * Anfitrión de las demos: conecta con GMS mediante el SDK y pasa la configuración en vivo al juego.
 * La clave va en el fragmento de la URL (#key=…): el navegador nunca lo envía al servidor ni a los logs.
 */
export default function PlayPage() {
  const query = new URLSearchParams(window.location.search);
  const preview = query.get("preview") === "1";
  const seed = Number(query.get("seed") ?? 20261201);
  const [values, setValues] = useState<Values>({});
  const [status, setStatus] = useState<Status | null>(null);
  const [flash, setFlash] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const key = new URLSearchParams(window.location.hash.slice(1)).get("key");
    if (!key) {
      setError("Falta la clave del entorno. Abre la demo desde LiveOps → «Abrir demo».");
      return;
    }
    const env = key.split("_")[1] ?? "?";
    const gms = new GMS({ key, intervalMs: 1500 });
    let first = true;
    gms.onChange((next, version, changed) => {
      setValues((before) => {
        if (!first) {
          setFlash(changed.map((k) => `${LABELS[k] ?? k}: ${fmt(before[k])} → ${fmt(next[k])}`));
          window.setTimeout(() => setFlash([]), 4500);
        }
        first = false;
        return { ...next };
      });
      setStatus({ version, env, online: true });
    });
    gms.start().then(() => setStatus({ version: gms.currentVersion, env, online: gms.online }));
    const timer = window.setInterval(() => setStatus((s) => (s ? { ...s, online: gms.online } : s)), 3000);
    return () => {
      gms.stop();
      window.clearInterval(timer);
    };
  }, []);

  if (error) return <div className="play-error">{error}</div>;
  const demo = (query.get("demo") as Demo | null) ?? detectDemo(values) ?? (status ? "racing" : null);

  return (
    <div className={`play ${preview ? "is-preview" : ""}`}>
      {demo === "dungeon" && (
        <DungeonGame config={{ ...DUNGEON_DEFAULTS, ...(values as Partial<DungeonConfig>) }} seed={seed} preview={preview} />
      )}
      {demo === "racing" && (
        <RacingGame config={{ ...RACING_DEFAULTS, ...(values as Partial<RacingConfig>) }} seed={seed} preview={preview} />
      )}
      <div className="play-status">
        <span className={`live-dot ${status?.online === false ? "down" : ""}`} />
        GMS ·{" "}
        {!status
          ? "conectando…"
          : status.version < 0
            ? "sin conexión · valores por defecto"
            : `config v${status.version} · ${status.env}`}
      </div>
      {flash.length > 0 && (
        <div className="play-flash">
          <strong>LiveOps · en vivo</strong>
          {flash.map((line) => (
            <span key={line}>{line}</span>
          ))}
        </div>
      )}
    </div>
  );
}

const fmt = (v: number | boolean | undefined) =>
  v === undefined ? "—" : typeof v === "boolean" ? (v ? "sí" : "no") : String(Math.round(v * 100) / 100);
