import { useEffect, useRef, useState } from "react";

import type { Me, Studio } from "../api";
import { logout } from "../auth";
import { relativeTime } from "../format";
import { badge, shortcutLabel, type Notice } from "../shell";
import { accessLabel } from "../team";
import { Avatar } from "./Avatar";
import { BellIcon, ChevronIcon, GearIcon, SearchIcon } from "./Icons";

export type Env = "dev" | "qa" | "prod";

type Props = {
  me: Me | null;
  studio: Studio | null;
  studios: Studio[];
  env: Env;
  notices: Notice[];
  onEnv: (env: Env) => void;
  onStudio: (studio: Studio) => void;
  onSearch: () => void;
  onSettings: () => void;
  onProfile: () => void;
  onReadNotices: () => void;
};

/** Barra superior común a todas las pantallas de la app (ver «El marco común» en docs/fase-6.md). */
export function Topbar(props: Props) {
  const { me, studio, studios, env, notices, onEnv, onStudio, onSearch, onSettings, onProfile, onReadNotices } = props;
  const [open, setOpen] = useState<"studio" | "user" | "notices" | null>(null);
  const right = useRef<HTMLDivElement>(null);
  const left = useRef<HTMLDivElement>(null);
  const counter = badge(notices);

  // Los menús se cierran al hacer clic fuera o con Esc
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === "Escape") setOpen(null);
      } else if (!right.current?.contains(e.target as Node) && !left.current?.contains(e.target as Node)) setOpen(null);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const toggle = (menu: typeof open) => setOpen((current) => (current === menu ? null : menu));

  return (
    <header className="topbar">
      <div className="topbar-left" ref={left}>
        <img src="/favicon.svg" alt="GMS" className="logo" />
        <div className="studio-switch">
          <button
            className="studio-name"
            onClick={() => toggle("studio")}
            disabled={studios.length < 2}
            aria-haspopup={studios.length > 1 ? "menu" : undefined}
          >
            <span className="brand">GMS</span>
            <span className="sep">·</span>
            {studio?.name ?? "Sin estudio"}
            {studios.length > 1 && <ChevronIcon />}
          </button>
          {open === "studio" && (
            <div className="menu">
              {studios.map((s) => (
                <button
                  key={s.id}
                  className={s.id === studio?.id ? "active" : ""}
                  onClick={() => {
                    onStudio(s);
                    setOpen(null);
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
          <kbd>{shortcutLabel("K", navigator.platform)}</kbd>
        </button>
      </div>

      <div className="topbar-right" ref={right}>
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
        <div className="notices">
          <button
            className="icon-button"
            aria-label={counter ? `Avisos: ${counter.count} sin leer` : "Avisos"}
            title="Avisos"
            aria-expanded={open === "notices"}
            onClick={() => {
              toggle("notices");
              if (open !== "notices") onReadNotices();
            }}
          >
            <BellIcon />
            {counter && <span className={`badge ${counter.tone}`} aria-hidden />}
          </button>
          {open === "notices" && (
            <div className="menu menu-right notices-menu" role="dialog" aria-label="Avisos">
              <div className="menu-header">Avisos de esta sesión</div>
              {notices.length === 0 && <p className="notices-empty">Nada nuevo. Aquí aparecerá lo que pase en el estudio.</p>}
              <ul>
                {notices.map((n) => (
                  <li key={n.id} className={n.read ? "" : "unread"}>
                    <span className={`status ${n.tone}`}>
                      <span className="dot" />
                    </span>
                    <span className="notice-text">{n.text}</span>
                    <span className="notice-time">{relativeTime(n.at)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <button className="icon-button" aria-label="Ajustes del estudio" title="Ajustes del estudio" onClick={onSettings} disabled={!studio}>
          <GearIcon />
        </button>
        <div className="user">
          <button className="user-button" onClick={() => toggle("user")} aria-haspopup="menu" aria-expanded={open === "user"}>
            <Avatar name={me?.display_name ?? "·"} photo={me?.avatar_url} />
            <span className="user-text">
              <span className="user-name">{me?.display_name ?? "…"}</span>
              <span className="user-version">v{__APP_VERSION__}</span>
            </span>
          </button>
          {open === "user" && (
            <div className="menu menu-right">
              <div className="menu-header">{me?.email}</div>
              <button onClick={() => (setOpen(null), onProfile())}>Mi perfil</button>
              <button onClick={() => logout()}>Cerrar sesión</button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
