import { useEffect, useMemo, useRef, useState } from "react";

import { SearchIcon } from "./Icons";

/** `group`: título de sección (11 px en mayúsculas). `keys`: atajo real, si lo tiene (se pinta como teclas). */
export type Command = { id: string; label: string; group: string; hint?: string; keys?: string[]; run: () => void };

/**
 * Barra de comandos (Ctrl K), con el sistema tipográfico de la pantalla 1·B: grupos, teclas y pie de ayuda.
 * Las respuestas de la IA llegan en el bloque 6.22.
 */
export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const results = useMemo(() => {
    const q = normalize(query);
    return commands.filter((c) => normalize(`${c.label} ${c.group}`).includes(q));
  }, [commands, query]);

  useEffect(() => input.current?.focus(), []);
  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    list.current?.querySelector(`[data-index="${index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [index]);

  function onKey(event: React.KeyboardEvent) {
    if (event.key === "Escape") onClose();
    if (event.key === "ArrowDown") (event.preventDefault(), setIndex((i) => Math.min(i + 1, results.length - 1)));
    if (event.key === "ArrowUp") (event.preventDefault(), setIndex((i) => Math.max(i - 1, 0)));
    if (event.key === "Enter" && results[index]) {
      results[index].run();
      onClose();
    }
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Barra de comandos"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKey}
      >
        <div className="palette-input">
          <span className="palette-orb" aria-hidden>
            <SearchIcon size={18} />
          </span>
          <input
            ref={input}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ir a una pantalla, un juego o una acción…"
            aria-label="Buscar comando"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-activedescendant={results[index] ? `cmd-${results[index].id}` : undefined}
          />
          <kbd>Esc</kbd>
        </div>
        <ul id="palette-results" role="listbox" ref={list}>
          {results.map((c, i) => (
            <li key={c.id} role="presentation">
              {(i === 0 || results[i - 1].group !== c.group) && <div className="palette-group">{c.group}</div>}
              <button
                id={`cmd-${c.id}`}
                role="option"
                aria-selected={i === index}
                data-index={i}
                className={i === index ? "active" : ""}
                onMouseEnter={() => setIndex(i)}
                onClick={() => {
                  c.run();
                  onClose();
                }}
              >
                <span className="palette-label">{c.label}</span>
                {c.hint && <span className="palette-hint">{c.hint}</span>}
                {c.keys && (
                  <span className="palette-keys">
                    {c.keys.map((k) => (
                      <kbd key={k}>{k}</kbd>
                    ))}
                  </span>
                )}
              </button>
            </li>
          ))}
          {results.length === 0 && <li className="muted empty-result">Sin resultados</li>}
        </ul>
        <footer className="palette-footer">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> navegar
          </span>
          <span>
            <kbd>Enter</kbd> abrir
          </span>
          <span>
            <kbd>Esc</kbd> cerrar
          </span>
        </footer>
      </div>
    </div>
  );
}

const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
