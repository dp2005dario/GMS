import { useEffect, useState, type FormEvent, type ReactNode } from "react";

import { api, type Game, type Studio } from "../api";
import { can } from "../permissions";

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function ConfirmArchive({
  game,
  onConfirm,
  onClose,
}: {
  game: Game;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`¿Archivar ${game.name}?`} onClose={onClose}>
      <p>Dejará de aparecer en la barra lateral y no aceptará builds nuevas. No se borra nada: builds y crónica se conservan y puedes restaurarlo desde los ajustes del estudio.</p>
      <div className="form-actions">
        <button className="secondary" onClick={onClose}>
          Cancelar
        </button>
        <button
          className="primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await onConfirm().finally(() => setBusy(false));
          }}
        >
          {busy ? "Archivando…" : "Archivar juego"}
        </button>
      </div>
    </Modal>
  );
}

export function StudioSettings({
  studio,
  onSaved,
  onRestored,
  onClose,
}: {
  studio: Studio;
  onSaved: (studio: Studio) => void;
  onRestored: (game: Game) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(studio.name);
  const [slug, setSlug] = useState(studio.slug);
  const [archived, setArchived] = useState<Game[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canEdit = can(studio, "studio.edit");

  useEffect(() => {
    api.games(studio.id, true).then((games) => setArchived(games.filter((g) => g.archived_at)));
  }, [studio.id]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSaved(await api.updateStudio(studio.id, { name: name.trim(), slug: slug.trim() }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function restore(game: Game) {
    const restored = await api.updateGame(studio.id, game.id, { archived: false });
    setArchived((current) => current?.filter((g) => g.id !== game.id) ?? null);
    onRestored(restored);
  }

  return (
    <Modal title="Ajustes del estudio" onClose={onClose}>
      <form className="modal-form" onSubmit={save}>
        <label>
          Nombre
          <input value={name} onChange={(e) => setName(e.target.value)} disabled={!canEdit} />
        </label>
        <label>
          Identificador
          <input
            className="mono-input"
            value={slug}
            onChange={(e) => setSlug(e.target.value.toLowerCase())}
            disabled={!canEdit}
          />
          <span className="hint">Aparece en las direcciones: localhost:8090/{slug || "…"}. Los gms.yaml no se rompen al cambiarlo.</span>
        </label>
        {error && <div className="notice problem">{error}</div>}
        {canEdit && (
          <div className="form-actions">
            <button type="button" className="secondary" onClick={onClose}>
              Cerrar
            </button>
            <button className="primary" disabled={busy || name.trim().length < 2}>
              {busy ? "Guardando…" : "Guardar"}
            </button>
          </div>
        )}
      </form>

      <h3>Juegos archivados</h3>
      {archived === null ? (
        <p>Cargando…</p>
      ) : archived.length === 0 ? (
        <p>No hay juegos archivados.</p>
      ) : (
        <ul className="archived-list">
          {archived.map((g) => (
            <li key={g.id}>
              <span>{g.name}</span>
              {canEdit && (
                <button className="ghost-button" onClick={() => restore(g)}>
                  Restaurar
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
