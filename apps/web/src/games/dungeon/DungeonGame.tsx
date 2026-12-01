import { useEffect, useRef, useState } from "react";

import { Sfx } from "../shared/sfx";
import type { LiveGame } from "../shared/types";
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
};

export function DungeonGame({ config, seed, preview }: LiveGame<DungeonConfig>) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const configRef = useRef(config);
  configRef.current = config;
  const sfx = useRef(new Sfx());
  const [soundOn, setSoundOn] = useState(false);
  const [hud, setHud] = useState<Hud | null>(null);

  useEffect(() => {
    const game = new Dungeon(seed, { ...DUNGEON_DEFAULTS, ...configRef.current });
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
      if (preview || performance.now() - lastInput > 5000) return game.autopilot();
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
      accumulator += dt;
      game.config = { ...DUNGEON_DEFAULTS, ...configRef.current };
      while (accumulator >= STEP) {
        game.step(input());
        accumulator -= STEP;
        for (const ev of game.events) {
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
        });
      }
      raf = requestAnimationFrame(loop);
    };
    renderer.ready.then(() => (raf = requestAnimationFrame(loop)));

    return () => {
      cancelAnimationFrame(raf);
      renderer.dispose();
      sfx.current.dispose();
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("mouseup", mup);
      window.removeEventListener("resize", onResize);
    };
  }, [seed, preview]);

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
              <div className={`crypt-hp ${config.god_mode ? "god" : ""}`}>
                <span style={{ width: `${hud.hp}%` }} />
                <label>{config.god_mode ? "MODO DIOS" : `${Math.ceil(hud.hp)} / 100`}</label>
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
