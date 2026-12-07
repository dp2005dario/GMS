import { useState, type ReactNode } from "react";

import type { Game, Studio } from "../api";
import { can } from "../permissions";
import { SCREENS, screenFor } from "../shell";
import { MoreIcon } from "./Icons";
import { PlatformLogo } from "./PlatformLogo";
import { ScreenHeader } from "./ScreenHeader";

export type GameTab = "builds" | "deploys" | "liveops" | "qa" | "telemetry" | "assets";

/** Marco de las pantallas de un juego: cabecera (título, cambio de pantalla y tarjeta del juego) y contenido. */
export function GameView({
  studio,
  game,
  tab,
  onArchive,
  children,
}: {
  studio: Studio;
  game: Game;
  tab: GameTab;
  onArchive: () => void;
  children: ReactNode;
}) {
  const [menu, setMenu] = useState(false);
  const canManage = can(studio, "games.manage");
  const base = `/${studio.slug}/${game.slug}`;
  const screen = screenFor(tab);
  // El museo (pantalla 7) ocupa toda la altura, como su imagen asentada: sin cabecera (se cambia de pantalla con la
  // barra de comandos o «G + letra»)
  if (tab === "assets") return <section className="panel shell-bare">{children}</section>;
  return (
    <section className="panel">
      <ScreenHeader
        icon={screen.icon}
        title={screen.title}
        subtitle={screen.subtitle}
        current={tab}
        screens={SCREENS.map((s) => ({ key: s.tab, title: s.title, subtitle: s.subtitle, to: `${base}/${s.tab}` }))}
        right={
          <div className="game-card">
            <span className="game-card-text">
              <span className="game-card-name">{game.name}</span>
              <span className="game-card-meta">
                {game.engine && <span>{game.engine.charAt(0).toUpperCase() + game.engine.slice(1)}</span>}
                {game.platforms.map((p) => (
                  <PlatformLogo key={p} platform={p} size={14} />
                ))}
              </span>
            </span>
            {canManage && (
              <span className="more">
                <button className="icon-button" aria-label="Más acciones del juego" onClick={() => setMenu((v) => !v)}>
                  <MoreIcon />
                </button>
                {menu && (
                  <div className="menu menu-right" onMouseLeave={() => setMenu(false)}>
                    <button
                      onClick={() => {
                        setMenu(false);
                        onArchive();
                      }}
                    >
                      Archivar juego
                    </button>
                  </div>
                )}
              </span>
            )}
          </div>
        }
      />
      {children}
    </section>
  );
}
