import { useEffect, useRef, useState } from "react";

import { Sfx } from "../shared/sfx";
import { Recorder, ReplayPlayer, q, type Replay } from "../shared/replay";
import { PERF_EVERY_S, type BugCapture, type GameHandle, type LiveGame } from "../shared/types";
import { DungeonRenderer } from "./render";
import { DUNGEON_DEFAULTS, Dungeon, STEP, type DungeonConfig, type HeroInput } from "./sim";

export const DUNGEON_LABELS: Record<keyof DungeonConfig, string> = {
  wave_size: "Esqueletos por oleada",
  enemy_speed: "Velocidad de los enemigos",
  hero_damage: "Daño del héroe",
  boss_hp: "Vida del jefe",
  god_mode: "Modo dios",
};

type Hud = {
  hp: number;
  wave: number;
  kills: number;
  combo: number;
  boss: { hp: number; max: number } | null;
  banner: string | null;
  dead: boolean;
  enemies: number;
  god: boolean;
};

export function DungeonGame({ config, seed, preview, replay, onHandle, onEvent }: LiveGame<DungeonConfig>) {
  const eventRef = useRef(onEvent);
  eventRef.current = onEvent;
  const canvas = useRef<HTMLCanvasElement>(null);
  const configRef = useRef(config);
  configRef.current = config;
  const sfx = useRef(new Sfx());
  const [soundOn, setSoundOn] = useState(false);
  const [hud, setHud] = useState<Hud | null>(null);

  useEffect(() => {
    const player = replay
      ? new ReplayPlayer(replay as Replay<HeroInput, DungeonConfig>, Dungeon.restore, STEP)
      : null;
    let game = player ? player.sim : new Dungeon(seed, { ...DUNGEON_DEFAULTS, ...configRef.current });
    const recorder = new Recorder<HeroInput, DungeonConfig>("dungeon", seed);
    let captures: ((c: BugCapture) => void)[] = [];
    let fps = 60;
    let perfClock = 0;
    const handle: GameHandle = {
      capture: () => new Promise((resolve) => captures.push(resolve)),
      player: player as GameHandle["player"],
    };
    onHandle?.(handle);
    const renderer = new DungeonRenderer(canvas.current!);
    const keys = new Set<string>();
    let mouseDown = false;
    let lastInput = -Infinity;
    let banner: { text: string; until: number } | null = null;

    const down = (e: KeyboardEvent) => {
      if ([" ", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(e.key.toLowerCase())) e.preventDefault();
      keys.add(e.key.toLowerCase());
      lastInput = performance.now();
    };
    const up = (e: KeyboardEvent) => keys.delete(e.key.toLowerCase());
    const mdown = () => ((mouseDown = true), (lastInput = performance.now()));
    const mup = () => (mouseDown = false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    canvas.current!.addEventListener("mousedown", mdown);
    window.addEventListener("mouseup", mup);
    const onResize = () => renderer.resize();
    window.addEventListener("resize", onResize);

    // La cámara mira desde el sur: «arriba» en pantalla es -z en el mundo
    const input = (): HeroInput => {
      if (preview || performance.now() - lastInput > 5000) {
        const auto = game.autopilot();
        return { ...auto, x: q(auto.x), z: q(auto.z) };
      }
      const has = (...k: string[]) => k.some((x) => keys.has(x));
      return {
        x: (has("d", "arrowright") ? 1 : 0) - (has("a", "arrowleft") ? 1 : 0),
        z: (has("s", "arrowdown") ? 1 : 0) - (has("w", "arrowup") ? 1 : 0),
        attack: has("j", "k", "enter") || mouseDown,
        dodge: has(" ", "shift", "l"),
      };
    };

    let raf = 0;
    let previous = performance.now();
    let accumulator = 0;
    let lastHud = 0;
    const loop = (now: number) => {
      const dt = Math.min((now - previous) / 1000, 0.1);
      previous = now;
      fps = fps * 0.95 + (dt > 0 ? 1 / dt : 60) * 0.05;
      const frames: string[][] = [];
      if (player) {
        // Repetición: la entrada y la configuración salen de la grabación, no del teclado ni de GMS
        const before = player.sim.frame;
        player.advance(dt);
        game = player.sim;
        if (game.frame === before + 1) frames.push(game.events);
      } else {
        accumulator += dt;
        game.config = { ...DUNGEON_DEFAULTS, ...configRef.current };
        while (accumulator >= STEP) {
          const next = input();
          recorder.beforeStep(game, next);
          game.step(next);
          accumulator -= STEP;
          frames.push(game.events);
          for (const ev of game.events) {
            if (ev === "wave" || ev === "boss") eventRef.current?.("wave", game.wave, { boss: ev === "boss" });
            if (ev === "hero-dead") eventRef.current?.("death", game.wave);
            if (ev === "boss-dead") eventRef.current?.("boss_defeated", game.wave);
          }
        }
        perfClock += dt;
        if (perfClock >= PERF_EVERY_S) {
          perfClock = 0;
          eventRef.current?.("perf", Math.round(fps * 10) / 10);
        }
      }
      for (const events of frames) {
        for (const ev of events) {
          const s = sfx.current;
          if (ev.startsWith("swing")) s.whoosh(ev === "swing2" ? 0.8 : 1.1);
          if (ev === "hit") s.thump(1.2, 0.25);
          if (ev === "heavy-hit") s.thump(0.8, 0.45);
          if (ev === "dodge") s.whoosh(0.6, 0.12);
          if (ev === "hurt") s.thump(0.6, 0.3);
          if (ev === "slam") s.thump(0.4, 0.6);
          if (ev === "cast") s.whoosh(1.8, 0.08);
          if (ev === "wave") {
            banner = { text: `Oleada ${game.wave}`, until: now + 2200 };
            s.chime([392, 523, 659]);
          }
          if (ev === "boss") {
            banner = { text: "¡Despierta el Rey Esqueleto!", until: now + 2800 };
            s.chime([196, 233, 294], 0.12);
          }
          if (ev === "boss-dead") {
            banner = { text: "¡Rey Esqueleto derrotado!", until: now + 3000 };
            s.chime([523, 659, 784, 1046], 0.1);
          }
        }
      }
      renderer.draw(game, dt, now / 1000);
      if (captures.length > 0) {
        // Justo después de dibujar: el lienzo WebGL todavía conserva la imagen de este fotograma
        const pending = captures;
        captures = [];
        const shot = player ? null : recorder.export(game);
        canvas.current!.toBlob(
          (blob) => pending.forEach((resolve) => resolve({ replay: shot, screenshot: blob, fps: Math.round(fps) })),
          "image/jpeg",
          0.85,
        );
      }
      if (now - lastHud > 70) {
        lastHud = now;
        const boss = game.boss;
        setHud({
          hp: game.hero.hp,
          wave: game.wave,
          kills: game.kills,
          combo: game.comboHits,
          boss: boss ? { hp: Math.max(0, boss.hp), max: boss.maxHp } : null,
          banner: banner && now < banner.until ? banner.text : null,
          dead: game.hero.state === "dead",
          enemies: game.enemies.filter((e) => e.state !== "dead").length,
          god: game.config.god_mode,
        });
      }
      raf = requestAnimationFrame(loop);
    };
    renderer.ready.then(() => (raf = requestAnimationFrame(loop)));

    return () => {
      onHandle?.(null);
      cancelAnimationFrame(raf);
      renderer.dispose();
      sfx.current.dispose();
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("mouseup", mup);
      window.removeEventListener("resize", onResize);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed, preview, replay]);

  return (
    <div className="crypt">
      <canvas ref={canvas} />
      <div className="crypt-vignette" />
      {!hud ? (
        <div className="race-loading">Abriendo la cripta…</div>
      ) : (
        <>
          <div className="crypt-hero">
            <div className="crypt-portrait">⚔</div>
            <div className="crypt-hero-info">
              <strong>Caballero</strong>
              <div className={`crypt-hp ${hud.god ? "god" : ""}`}>
                <span style={{ width: `${hud.hp}%` }} />
                <label>{hud.god ? "MODO DIOS" : `${Math.ceil(hud.hp)} / 100`}</label>
              </div>
            </div>
          </div>
          <div className="crypt-stats">
            <span>Oleada <b>{hud.wave}</b></span>
            <span>Bajas <b>{hud.kills}</b></span>
            <span>Enemigos <b>{hud.enemies}</b></span>
          </div>
          {hud.combo >= 3 && (
            <div className="crypt-combo" key={hud.combo}>
              {hud.combo}
              <span>combo</span>
            </div>
          )}
          {hud.boss && (
            <div className="crypt-boss">
              <span>Rey Esqueleto</span>
              <div className="crypt-boss-bar">
                <span style={{ width: `${(hud.boss.hp / hud.boss.max) * 100}%` }} />
              </div>
            </div>
          )}
          {hud.banner && <div className="crypt-banner" key={hud.banner}>{hud.banner}</div>}
          {hud.dead && <div className="crypt-banner dead">Has caído… vuelves en un instante</div>}
          {!preview && (
            <>
              <button className="race-sound" onClick={() => sfx.current.enable().then(() => setSoundOn(true))} disabled={soundOn}>
                {soundOn ? "🔊 Sonido activado" : "🔈 Activar sonido"}
              </button>
              <div className="race-help">
                WASD moverse · <b>J</b> o clic atacar (encadena 3 golpes) · <b>ESPACIO</b> esquivar · sin tocar nada, lucha solo
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
