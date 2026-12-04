import { useEffect, useRef, useState } from "react";

import { Recorder, ReplayPlayer, q, type Replay } from "../shared/replay";
import { PERF_EVERY_S, type BugCapture, type GameHandle, type LiveGame } from "../shared/types";
import { EngineSound } from "./audio";
import { PLAYER_CAR_CREDIT, RacingRenderer } from "./render";
import { LAPS, Race, RACING_DEFAULTS, STEP, maxSpeed, type Controls, type RacingConfig } from "./sim";
import { SAMPLES, TRACK, at } from "./track";

export const RACING_LABELS: Record<keyof RacingConfig, string> = {
  top_speed: "Velocidad máxima",
  boost_power: "Potencia del turbo",
  rival_count: "Rivales",
  rival_skill: "Nivel de los rivales",
  infinite_boost: "Turbo infinito",
};

type Hud = {
  speed: number;
  position: number;
  total: number;
  lap: number;
  boost: number;
  time: number;
  countdown: number;
  phase: Race["phase"];
  results: { name: string; id: number }[];
  topSpeed: number;
  infinite: boolean;
};

const NAMES = ["Tú", "Nova", "Kairo", "Vex", "Luma", "Orion", "Zed", "Iris", "Raya", "Blitz"];

export function RacingGame({ config, seed, preview, replay, onHandle, onEvent }: LiveGame<RacingConfig>) {
  const eventRef = useRef(onEvent);
  eventRef.current = onEvent;
  const canvas = useRef<HTMLCanvasElement>(null);
  const minimap = useRef<HTMLCanvasElement>(null);
  const configRef = useRef(config);
  configRef.current = config;
  const sound = useRef(new EngineSound());
  const [soundOn, setSoundOn] = useState(false);
  const [hud, setHud] = useState<Hud | null>(null);
  const [nextRace, setNextRace] = useState<number | null>(null);

  const [madA14, setMadA14] = useState(false);
  useEffect(() => {
    const player = replay
      ? new ReplayPlayer(replay as Replay<Controls, RacingConfig>, Race.restore, STEP)
      : null;
    let race = player ? player.sim : new Race(seed, { ...RACING_DEFAULTS, ...configRef.current });
    let recorder = new Recorder<Controls, RacingConfig>("racing", seed);
    let captures: ((c: BugCapture) => void)[] = [];
    let fps = 60;
    let perfClock = 0;
    const handle: GameHandle = {
      capture: () => new Promise((resolve) => captures.push(resolve)),
      player: player as GameHandle["player"],
    };
    onHandle?.(handle);
    const renderer = new RacingRenderer(canvas.current!);
    const keys = new Set<string>();
    let lastInput = -Infinity;
    let finishedFrames = 0;
    let raceNumber = 0;

    const down = (e: KeyboardEvent) => {
      if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(e.key.toLowerCase())) e.preventDefault();
      keys.add(e.key.toLowerCase());
      lastInput = performance.now();
    };
    const up = (e: KeyboardEvent) => keys.delete(e.key.toLowerCase());
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    const onResize = () => renderer.resize();
    window.addEventListener("resize", onResize);

    const controls = (): Controls => {
      // Sin tocar el teclado durante 4 s conduce el piloto automático (la vista previa siempre está viva)
      if (preview || performance.now() - lastInput > 4000) {
        const auto = race.ai(race.player, 1);
        return { throttle: q(auto.throttle), steer: q(auto.steer), drift: false, boost: auto.boost };
      }
      const has = (...k: string[]) => k.some((x) => keys.has(x));
      return {
        throttle: (has("w", "arrowup") ? 1 : 0) - (has("s", "arrowdown") ? 1 : 0),
        steer: (has("d", "arrowright") ? 1 : 0) - (has("a", "arrowleft") ? 1 : 0),
        drift: has(" "),
        boost: has("shift"),
      };
    };

    let raf = 0;
    let lastHud = -Infinity;
    let previous = performance.now();
    let accumulator = 0;
    const loop = (now: number) => {
      const dt = Math.min((now - previous) / 1000, 0.1);
      previous = now;
      fps = fps * 0.95 + (dt > 0 ? 1 / dt : 60) * 0.05;
      if (player) {
        // Repetición: la entrada y la configuración salen de la grabación, no del teclado ni de GMS
        player.advance(dt);
        race = player.sim;
      } else {
        accumulator += dt;
        race.config = { ...RACING_DEFAULTS, ...configRef.current };
        while (accumulator >= STEP) {
          const input = controls();
          recorder.beforeStep(race, input);
          race.step(input);
          accumulator -= STEP;
          for (const ev of race.events) {
            const me = race.player;
            if (ev === "lap") eventRef.current?.("lap", me.lap - 1);
            if (ev === "wall") eventRef.current?.("wall_hit");
            if (ev === "finish") {
              const position = race.standings().findIndex((c) => c.id === me.id) + 1;
              eventRef.current?.("race_finish", position, { seconds: Math.round(race.frame * STEP), rivals: race.cars.length - 1 });
            }
          }
        }
        perfClock += dt;
        if (perfClock >= PERF_EVERY_S) {
          perfClock = 0;
          eventRef.current?.("perf", Math.round(fps * 10) / 10);
        }
      }
      // Fin de carrera: resultados y nueva carrera a los 8 s (con otra semilla)
      if (race.phase === "finished" && !player) {
        finishedFrames++;
        const left = Math.ceil(8 - finishedFrames * dt);
        setNextRace(left);
        if (finishedFrames * dt > 8) {
          raceNumber++;
          race = new Race(seed + raceNumber, { ...RACING_DEFAULTS, ...configRef.current });
          recorder = new Recorder<Controls, RacingConfig>("racing", seed + raceNumber);
          finishedFrames = 0;
          setNextRace(null);
        }
      }
      renderer.draw(race, dt, now / 1000);
      if (captures.length > 0) {
        // Justo después de dibujar: el lienzo WebGL todavía conserva la imagen de este fotograma
        const pending = captures;
        captures = [];
        const shot = player ? null : recorder.export(race);
        canvas.current!.toBlob(
          (blob) => pending.forEach((resolve) => resolve({ replay: shot, screenshot: blob, fps: Math.round(fps) })),
          "image/jpeg",
          0.85,
        );
      }
      sound.current.update(race.player.speed, maxSpeed(race.config, 1), race.player.boosting);
      if (race.frame - lastHud >= 4 || race.frame < lastHud) {
        lastHud = race.frame;
        const standings = race.standings();
        setHud({
          speed: Math.max(0, race.player.speed * 3.6),
          position: standings.findIndex((c) => c.id === 0) + 1,
          total: race.cars.length,
          lap: Math.min(Math.max(race.player.lap, 1), LAPS),
          boost: race.player.boost,
          time: Math.max(0, race.frame * STEP - 3),
          countdown: race.countdown,
          phase: race.phase,
          results: standings.map((c) => ({ name: NAMES[c.id] ?? `Rival ${c.id}`, id: c.id })),
          topSpeed: race.config.top_speed,
          infinite: race.config.infinite_boost,
        });
        drawMinimap(minimap.current, race);
      }
      raf = requestAnimationFrame(loop);
    };
    renderer.ready.then(() => {
      setMadA14(renderer.playerCarIsMadA14);
      raf = requestAnimationFrame(loop);
    });

    return () => {
      onHandle?.(null);
      cancelAnimationFrame(raf);
      renderer.dispose();
      sound.current.dispose();
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("resize", onResize);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed, preview, replay]);

  if (!hud) {
    return (
      <div className="race">
        <canvas ref={canvas} />
        <canvas ref={minimap} className="minimap" width={180} height={180} />
        <div className="race-loading">Cargando coches…</div>
      </div>
    );
  }

  const speedPct = Math.min(hud.speed / (hud.topSpeed * 1.35), 1);
  return (
    <div className="race">
      <canvas ref={canvas} />
      <div className="race-top-left">
        <div className="race-position">
          {hud.position}
          <sup>º</sup>
          <span>/{hud.total}</span>
        </div>
        <div className="race-lap">
          Vuelta {hud.lap}/{LAPS} · {formatTime(hud.time)}
        </div>
      </div>

      {hud.phase === "countdown" && (
        <div className="race-countdown" key={Math.ceil(hud.countdown)}>
          {Math.ceil(hud.countdown) || "¡YA!"}
        </div>
      )}

      <div className="race-gauge">
        <svg viewBox="0 0 200 120">
          <path d="M20 110 A80 80 0 0 1 180 110" className="gauge-track" />
          <path d="M20 110 A80 80 0 0 1 180 110" className="gauge-fill" style={{ strokeDasharray: `${speedPct * 251} 251` }} />
        </svg>
        <div className="gauge-value">
          {Math.round(hud.speed)}
          <span>km/h</span>
        </div>
        <div className={`boost-bar ${hud.infinite ? "infinite" : ""}`}>
          <span style={{ width: `${hud.boost * 100}%` }} />
          <label>{hud.infinite ? "TURBO ∞" : "TURBO"}</label>
        </div>
      </div>

      <canvas ref={minimap} className="minimap" width={180} height={180} />

      {madA14 && (
        // CC BY-NC 4.0: citar al autor y decir que se ha modificado (aquí, optimizado por el museo de GMS)
        <a className="race-credit" href={PLAYER_CAR_CREDIT.url} target="_blank" rel="noreferrer">
          Tu coche: «{PLAYER_CAR_CREDIT.model}» de {PLAYER_CAR_CREDIT.author} · {PLAYER_CAR_CREDIT.license} · optimizado con GMS
        </a>
      )}

      {hud.phase === "finished" && (
        <div className="race-results">
          <span className="eyebrow">Resultados · {formatTime(hud.time)}</span>
          <ol>
            {hud.results.map((r, i) => (
              <li key={r.id} className={r.id === 0 ? "me" : ""}>
                <span>{i + 1}º</span> {r.name}
              </li>
            ))}
          </ol>
          {nextRace !== null && <p className="muted">Siguiente carrera en {nextRace}…</p>}
        </div>
      )}

      {!preview && !replay && (
        <>
          <button
            className="race-sound"
            onClick={() => sound.current.enable().then(() => setSoundOn(true))}
            disabled={soundOn}
          >
            {soundOn ? "🔊 Sonido activado" : "🔈 Activar sonido"}
          </button>
          <div className="race-help">
            W/↑ acelerar · S/↓ frenar · A/D girar · <b>ESPACIO</b> derrapar (carga turbo) · <b>SHIFT</b> turbo · sin tocar nada, conduce solo
          </div>
        </>
      )}
    </div>
  );
}

function drawMinimap(canvas: HTMLCanvasElement | null, race: Race) {
  const g = canvas?.getContext("2d");
  if (!canvas || !g) return;
  const xs = TRACK.points.map((p) => p.x);
  const zs = TRACK.points.map((p) => p.z);
  const [minX, maxX, minZ, maxZ] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const scale = (canvas.width - 24) / Math.max(maxX - minX, maxZ - minZ);
  const tx = (x: number) => canvas.width - 12 - (x - minX) * scale;
  const tz = (z: number) => canvas.height - 12 - (z - minZ) * scale;
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.lineWidth = 5;
  g.strokeStyle = "rgba(167,175,191,0.35)";
  g.beginPath();
  for (let i = 0; i <= SAMPLES; i += 4) {
    const p = at(i);
    if (i === 0) g.moveTo(tx(p.x), tz(p.z));
    else g.lineTo(tx(p.x), tz(p.z));
  }
  g.closePath();
  g.stroke();
  for (const car of [...race.cars].reverse()) {
    g.fillStyle = car.id === 0 ? "#5CC8FF" : "#8B7BFF";
    g.beginPath();
    g.arc(tx(car.x), tz(car.z), car.id === 0 ? 5 : 3.5, 0, Math.PI * 2);
    g.fill();
  }
}

function formatTime(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = (seconds % 60).toFixed(1).padStart(4, "0");
  return `${m}:${s}`;
}
