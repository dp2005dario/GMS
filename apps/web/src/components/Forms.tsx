import { useState, type FormEvent } from "react";

import { api, type Game, type Studio } from "../api";
import { PLATFORMS, PLATFORM_ORDER, type Platform } from "../platforms";
import { PlatformLogo } from "./PlatformLogo";

export function CreateStudio({ onCreated }: { onCreated: (studio: Studio) => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onCreated(await api.createStudio(name.trim()));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel onboarding" onSubmit={submit}>
      <h1>Crea tu estudio</h1>
      <p>Un estudio agrupa tus juegos, tu equipo y todo lo que pasa en producción.</p>
      <label>
        Nombre del estudio
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Estudio Cronos" autoFocus />
      </label>
      {error && <div className="notice problem">{error}</div>}
      <button className="primary" disabled={busy || name.trim().length < 2}>
        {busy ? "Creando…" : "Crear estudio"}
      </button>
    </form>
  );
}

const ENGINES = [
  ["godot", "Godot"],
  ["unity", "Unity"],
  ["unreal", "Unreal"],
  ["web", "Web"],
  ["custom", "Propio"],
] as const;

export function CreateGame({
  studio,
  onCreated,
  onCancel,
}: {
  studio: Studio;
  onCreated: (game: Game) => void;
  onCancel?: () => void;
}) {
  const [name, setName] = useState("");
  const [engine, setEngine] = useState<string>("godot");
  const [platforms, setPlatforms] = useState<Platform[]>(["steam"]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const toggle = (p: Platform) =>
    setPlatforms((current) => (current.includes(p) ? current.filter((x) => x !== p) : [...current, p]));

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onCreated(await api.createGame(studio.id, { name: name.trim(), engine, platforms }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel onboarding" onSubmit={submit}>
      <h1>Conectar juego</h1>
      <p>GMS le prepara sus entornos dev, qa y prod al instante.</p>
      <label>
        Nombre del juego
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ecos del Vacío" autoFocus />
      </label>
      <fieldset>
        <legend>Motor</legend>
        <div className="segmented">
          {ENGINES.map(([value, label]) => (
            <button type="button" key={value} className={engine === value ? "active" : ""} onClick={() => setEngine(value)}>
              {label}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Plataformas</legend>
        <div className="platform-picker">
          {PLATFORM_ORDER.map((p) => (
            <button
              type="button"
              key={p}
              className={platforms.includes(p) ? "active" : ""}
              aria-pressed={platforms.includes(p)}
              onClick={() => toggle(p)}
            >
              <PlatformLogo platform={p} size={22} muted={!platforms.includes(p)} />
              {PLATFORMS[p].title}
            </button>
          ))}
        </div>
      </fieldset>
      {error && <div className="notice problem">{error}</div>}
      <div className="form-actions">
        {onCancel && (
          <button type="button" className="secondary" onClick={onCancel}>
            Cancelar
          </button>
        )}
        <button className="primary" disabled={busy || name.trim().length < 2 || platforms.length === 0}>
          {busy ? "Conectando…" : "Conectar juego"}
        </button>
      </div>
    </form>
  );
}
