import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

import type { Game, Studio } from "../api";
import { MoreIcon } from "./Icons";
import { PlatformLogo } from "./PlatformLogo";
import { can } from "../permissions";

export type GameTab = "builds" | "deploys" | "liveops" | "qa" | "telemetry" | "assets";

/** Cabecera común de un juego: tarjeta de título, pestañas y acciones. */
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
  return (
    <section className="panel">
      <div className="panel-header">
        <div className="title-card">
          <h1>{game.name}</h1>
          <p className="title-meta">
            {game.engine && <span>{game.engine.charAt(0).toUpperCase() + game.engine.slice(1)}</span>}
            {game.platforms.map((p) => (
              <PlatformLogo key={p} platform={p} size={14} />
            ))}
          </p>
        </div>
        <nav className="game-tabs" aria-label="Secciones del juego">
          <Link className={tab === "builds" ? "active" : ""} to={`${base}/builds`}>
            Builds
          </Link>
          <Link className={tab === "deploys" ? "active" : ""} to={`${base}/deploys`}>
            Despliegues
          </Link>
          <Link className={tab === "liveops" ? "active" : ""} to={`${base}/liveops`}>
            LiveOps
          </Link>
          <Link className={tab === "qa" ? "active" : ""} to={`${base}/qa`}>
            QA
          </Link>
          <Link className={tab === "telemetry" ? "active" : ""} to={`${base}/telemetry`}>
            Telemetría
          </Link>
          <Link className={tab === "assets" ? "active" : ""} to={`${base}/assets`}>
            Assets
          </Link>
        </nav>
        {canManage && (
          <div className="more">
            <button className="icon-button" aria-label="Más acciones" onClick={() => setMenu((v) => !v)}>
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
          </div>
        )}
      </div>
      {children}
    </section>
  );
}
