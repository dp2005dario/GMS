import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

import type { ScreenIcon } from "../shell";
import { AlertIcon, ChevronIcon, CityIcon, CubeIcon, GamepadIcon, LayersIcon, RocketIcon, TeamIcon } from "./Icons";

const ICONS: Record<ScreenIcon | "team", () => ReactNode> = {
  pipeline: () => <LayersIcon size={40} />,
  rocket: () => <RocketIcon size={40} />,
  gamepad: () => <GamepadIcon size={40} />,
  bug: () => <AlertIcon size={40} />,
  city: () => <CityIcon size={40} />,
  cube: () => <CubeIcon size={40} />,
  team: () => <TeamIcon size={40} />,
};

export type ScreenLink = { key: string; title: string; subtitle: string; to: string };

/**
 * Cabecera de cada pantalla, como en las imágenes asentadas: tarjeta de cristal con icono, título y subtítulo.
 * Si recibe `screens`, la tarjeta abre el menú para cambiar de pantalla (las imágenes no tienen pestañas).
 */
export function ScreenHeader({
  icon,
  title,
  subtitle,
  screens,
  current,
  center,
  right,
}: {
  icon: ScreenIcon | "team";
  title: string;
  subtitle: ReactNode;
  screens?: ScreenLink[];
  current?: string;
  center?: ReactNode;
  right?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const card = (
    <>
      <span className="shell-screen-icon" aria-hidden>
        {ICONS[icon]()}
      </span>
      <span className="shell-screen-text">
        <span className="shell-screen-title">
          {title}
          {screens && <ChevronIcon size={16} />}
        </span>
        <span className="shell-screen-subtitle">{subtitle}</span>
      </span>
    </>
  );

  return (
    <header className="shell-screen-header">
      <div className="shell-screen-switch" ref={box}>
        {screens ? (
          <button
            className="shell-screen"
            aria-haspopup="menu"
            aria-expanded={open}
            title="Cambiar de pantalla"
            onClick={() => setOpen((v) => !v)}
          >
            {card}
          </button>
        ) : (
          <div className="shell-screen">{card}</div>
        )}
        {open && screens && (
          <nav className="menu shell-screen-menu" aria-label="Pantallas del juego">
            {screens.map((s) => (
              <Link
                key={s.key}
                to={s.to}
                className={s.key === current ? "active" : ""}
                aria-current={s.key === current ? "page" : undefined}
                onClick={() => setOpen(false)}
              >
                <span>{s.title}</span>
                <span className="muted">{s.subtitle}</span>
              </Link>
            ))}
          </nav>
        )}
      </div>
      {center && <div className="shell-screen-center">{center}</div>}
      {right && <div className="shell-screen-right">{right}</div>}
    </header>
  );
}
