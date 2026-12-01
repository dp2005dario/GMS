import { useEffect, useRef, useState } from "react";

import type { LiveGame } from "../shared/types";
import { EngineSound } from "./audio";
import { RacingRenderer } from "./render";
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
};

const NAMES = ["Tú", "Nova", "Kairo", "Vex", "Luma", "Orion", "Zed", "Iris", "Raya", "Blitz"];

export function RacingGame({ config, seed, preview }: LiveGame<RacingConfig>) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const minimap = useRef<HTMLCanvasElement>(null);
  const configRef = useRef(config);
  configRef.current = config;
  const sound = useRef(new EngineSound());
  const [soundOn, setSoundOn] = useState(false);
  const [hud, setHud] = useState<Hud | null>(null);
  const [nextRace, setNextRace] = useState<number | null>(null);

  useEffect(() => {
    let race = new Race(seed, { ...RACING_DEFAULTS, ...configRef.current });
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
        return { ...auto, drift: false };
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
      accumulator += dt;
      race.config = { ...RACING_DEFAULTS, ...configRef.current };
      while (accumulator >= STEP) {
        race.step(controls());
        accumulator -= STEP;
      }
      // Fin de carrera: resultados y nueva carrera a los 8 s (con otra semilla)
      if (race.phase === "finished") {
        finishedFrames++;
        const left = Math.ceil(8 - finishedFrames * dt);
        setNextRace(left);
        if (finishedFrames * dt > 8) {
          raceNumber++;
          race = new Race(seed + raceNumber, { ...RACING_DEFAULTS, ...configRef.current });
          finishedFrames = 0;
          setNextRace(null);
        }
      }
      renderer.draw(race, dt, now / 1000);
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
        });
        drawMinimap(minimap.current, race);
      }
      raf = requestAnimationFrame(loop);
    };
    renderer.ready.then(() => (raf = requestAnimationFrame(loop)));

    return () => {
      cancelAnimationFrame(raf);
      renderer.dispose();
      sound.current.dispose();
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("resize", onResize);
    };
  }, [seed, preview]);

  if (!hud) {
    return (
      <div className="race">
        <canvas ref={canvas} />
        <canvas ref={minimap} className="minimap" width={180} height={180} />
        <div className="race-loading">Cargando coches…</div>
      </div>
    );
  }

  const speedPct = Math.min(hud.speed / (config.top_speed * 1.35), 1);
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
        <div className={`boost-bar ${config.infinite_boost ? "infinite" : ""}`}>
          <span style={{ width: `${hud.boost * 100}%` }} />
          <label>{config.infinite_boost ? "TURBO ∞" : "TURBO"}</label>
        </div>
      </div>

      <canvas ref={minimap} className="minimap" width={180} height={180} />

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

      {!preview && (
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
