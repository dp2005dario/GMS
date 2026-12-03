import { GMS } from "@gms/sdk";
import { useEffect, useState } from "react";

import { api } from "../api";
import { BugReporter } from "./BugReporter";
import { DUNGEON_LABELS, DungeonGame } from "./dungeon/DungeonGame";
import { DUNGEON_DEFAULTS, type DungeonConfig } from "./dungeon/sim";
import { RACING_LABELS, RacingGame } from "./racing/RacingGame";
import { RACING_DEFAULTS, type RacingConfig } from "./racing/sim";
import { ReplayBar } from "./ReplayBar";
import type { Replay } from "./shared/replay";
import type { GameHandle } from "./shared/types";

type Values = Record<string, number | boolean>;
type Status = { version: number; env: string; online: boolean };
type Build = { label: string; channel: "stable" | "canary" } | null;

/** Detecta qué demo cargar por los parámetros que define GMS (o por ?demo=). */
type Demo = "racing" | "dungeon";
function detectDemo(values: Values): Demo | null {
  if ("boss_hp" in values) return "dungeon";
  if ("top_speed" in values) return "racing";
  return null;
}

const LABELS: Record<string, string> = { ...RACING_LABELS, ...DUNGEON_LABELS };

export default function PlayPage() {
  const query = new URLSearchParams(window.location.search);
  return query.get("replay") ? <ReplayView query={query} /> : <LiveView query={query} />;
}

/**
 * Anfitrión de las demos: conecta con GMS mediante el SDK y pasa la configuración en vivo al juego.
 * La clave va en el fragmento de la URL (#key=…): el navegador nunca lo envía al servidor ni a los logs.
 */
function LiveView({ query }: { query: URLSearchParams }) {
  const preview = query.get("preview") === "1";
  const seed = Number(query.get("seed") ?? 20261201);
  const [key, setKey] = useState<string | null>(null);
  const [values, setValues] = useState<Values>({});
  const [status, setStatus] = useState<Status | null>(null);
  const [flash, setFlash] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [handle, setHandle] = useState<GameHandle | null>(null);
  const [gms, setGms] = useState<GMS | null>(null);
  const [build, setBuild] = useState<Build>(null);

  useEffect(() => {
    const key = new URLSearchParams(window.location.hash.slice(1)).get("key");
    if (!key) {
      setError("Falta la clave del entorno. Abre la demo desde LiveOps → «Abrir demo».");
      return;
    }
    setKey(key);
    const env = key.split("_")[1] ?? "?";
    // La vista previa de LiveOps no cuenta como jugador: sin telemetría
    const gms = new GMS({ key, intervalMs: 1500, telemetry: !preview });
    setGms(gms);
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
    // Qué versión le toca a este jugador (la estable o la de un lanzamiento gradual en curso)
    gms.release("web").then((info) => info && setBuild({ label: info.telemetry_version, channel: info.channel }));
    const timer = window.setInterval(() => setStatus((s) => (s ? { ...s, online: gms.online } : s)), 3000);
    return () => {
      gms.stop();
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const track = gms?.telemetry ? gms.track.bind(gms) : undefined;

  if (error) return <div className="play-error">{error}</div>;
  const demo = (query.get("demo") as Demo | null) ?? detectDemo(values) ?? (status ? "racing" : null);

  return (
    <div className={`play ${preview ? "is-preview" : ""}`}>
      {demo === "dungeon" && (
        <DungeonGame
          config={{ ...DUNGEON_DEFAULTS, ...(values as Partial<DungeonConfig>) }}
          seed={seed}
          preview={preview}
          onHandle={setHandle}
          onEvent={track}
        />
      )}
      {demo === "racing" && (
        <RacingGame
          config={{ ...RACING_DEFAULTS, ...(values as Partial<RacingConfig>) }}
          seed={seed}
          preview={preview}
          onHandle={setHandle}
          onEvent={track}
        />
      )}
      <div className="play-status">
        <span className={`live-dot ${status?.online === false ? "down" : ""}`} />
        GMS ·{" "}
        {!status
          ? "conectando…"
          : status.version < 0
            ? "sin conexión · valores por defecto"
            : `config v${status.version} · ${status.env}`}
        {build && (
          <span className={`play-build ${build.channel}`}>
            {" "}
            · v{build.label}
            {build.channel === "canary" ? " · versión nueva" : ""}
          </span>
        )}
      </div>
      {key && demo && (
        <BugReporter
          handle={handle}
          apiKey={key}
          configVersion={status && status.version >= 0 ? status.version : null}
          compact={preview}
        />
      )}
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

/** Reproduce un reporte de bug: misma semilla, misma entrada, misma configuración, fotograma a fotograma. */
function ReplayView({ query }: { query: URLSearchParams }) {
  const number = Number(query.get("replay"));
  const studio = query.get("studio") ?? "";
  const game = query.get("game") ?? "";
  const [replay, setReplay] = useState<Replay | null>(null);
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [handle, setHandle] = useState<GameHandle | null>(null);

  useEffect(() => {
    Promise.all([api.report(studio, game, number), api.replay<Replay>(studio, game, number)])
      .then(([report, data]) => {
        setTitle(`#${report.number} · ${report.title}`);
        setReplay(data);
      })
      .catch((e: Error) => setError(e.message));
  }, [studio, game, number]);

  if (error) return <div className="play-error">No se pudo cargar la repetición: {error}</div>;
  if (!replay) return <div className="play-error">Cargando la repetición…</div>;
  const first = replay.configs[0]?.[1] ?? {};
  return (
    <div className="play is-replay">
      {replay.game === "dungeon" ? (
        <DungeonGame config={{ ...DUNGEON_DEFAULTS, ...(first as Partial<DungeonConfig>) }} seed={replay.seed} preview replay={replay} onHandle={setHandle} />
      ) : (
        <RacingGame config={{ ...RACING_DEFAULTS, ...(first as Partial<RacingConfig>) }} seed={replay.seed} preview replay={replay} onHandle={setHandle} />
      )}
      <ReplayBar handle={handle} title={title} />
    </div>
  );
}

const fmt = (v: number | boolean | undefined) =>
  v === undefined ? "—" : typeof v === "boolean" ? (v ? "sí" : "no") : String(Math.round(v * 100) / 100);
