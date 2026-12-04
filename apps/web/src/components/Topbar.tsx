import { useState } from "react";

import type { Me, Studio } from "../api";
import { logout } from "../auth";
import { initials } from "../format";
import { accessLabel } from "../team";
import { BellIcon, ChevronIcon, GearIcon, SearchIcon } from "./Icons";

export type Env = "dev" | "qa" | "prod";

type Props = {
  me: Me | null;
  studio: Studio | null;
  studios: Studio[];
  env: Env;
  onEnv: (env: Env) => void;
  onStudio: (studio: Studio) => void;
  onSearch: () => void;
};

export function Topbar({ me, studio, studios, env, onEnv, onStudio, onSearch }: Props) {
  const [studioMenu, setStudioMenu] = useState(false);
  const [userMenu, setUserMenu] = useState(false);

  return (
    <header className="topbar">
      <div className="topbar-left">
        <img src="/favicon.svg" alt="" className="logo" />
        <div className="studio-switch">
          <button className="studio-name" onClick={() => setStudioMenu((v) => !v)} disabled={studios.length < 2}>
            <span className="brand">GMS</span>
            <span className="sep">·</span>
            {studio?.name ?? "Sin estudio"}
            {studios.length > 1 && <ChevronIcon />}
          </button>
          {studioMenu && (
            <div className="menu" onMouseLeave={() => setStudioMenu(false)}>
              {studios.map((s) => (
                <button
                  key={s.id}
                  className={s.id === studio?.id ? "active" : ""}
                  onClick={() => {
                    onStudio(s);
                    setStudioMenu(false);
                  }}
                >
                  {s.name}
                  <span className="muted">{s.role}</span>
                </button>
              ))}
            </div>
          )}
          {studio && (studio.access_until || studio.game_ids) && (
            <span
              className="pass active topbar-pass"
              title="Tu acceso a este estudio es un pase de freelance: solo algunos juegos o hasta una fecha"
            >
              Pase{studio.access_until ? ` · ${accessLabel(studio.access_until)}` : ""}
            </span>
          )}
        </div>
        <button className="search" onClick={onSearch}>
          <SearchIcon />
          <span>Buscar…</span>
          <kbd>Ctrl K</kbd>
        </button>
      </div>

      <div className="topbar-right">
        <div className="env-switch" role="tablist" aria-label="Entorno">
          {(["dev", "qa", "prod"] as Env[]).map((e, i) => (
            <span key={e} className="env-item">
              {i > 0 && <span className="env-sep">/</span>}
              <button role="tab" aria-selected={env === e} className={env === e ? "active" : ""} onClick={() => onEnv(e)}>
                {env === e && <span className="dot" />}
                {e}
              </button>
            </span>
          ))}
        </div>
        <button className="icon-button" aria-label="Notificaciones" title="Notificaciones">
          <BellIcon />
        </button>
        <button className="icon-button" aria-label="Ajustes" title="Ajustes">
          <GearIcon />
        </button>
        <div className="user">
          <button className="user-button" onClick={() => setUserMenu((v) => !v)}>
            <span className="avatar">{me ? initials(me.display_name) : "··"}</span>
            <span className="user-text">
              <span className="user-name">{me?.display_name ?? "…"}</span>
              <span className="user-version">v{__APP_VERSION__}</span>
            </span>
          </button>
          {userMenu && (
            <div className="menu menu-right" onMouseLeave={() => setUserMenu(false)}>
              <div className="menu-header">{me?.email}</div>
              <button onClick={() => logout()}>Cerrar sesión</button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
