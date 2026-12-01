import { useEffect, useMemo, useRef, useState } from "react";

export type Command = { id: string; label: string; hint?: string; run: () => void };

/** Barra de comandos (Ctrl K). Por ahora navega; la fase 6 le añade las respuestas de la IA. */
export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  const results = useMemo(() => {
    const q = normalize(query);
    return commands.filter((c) => normalize(c.label).includes(q));
  }, [commands, query]);

  useEffect(() => input.current?.focus(), []);
  useEffect(() => setIndex(0), [query]);

  function onKey(event: React.KeyboardEvent) {
    if (event.key === "Escape") onClose();
    if (event.key === "ArrowDown") setIndex((i) => Math.min(i + 1, results.length - 1));
    if (event.key === "ArrowUp") setIndex((i) => Math.max(i - 1, 0));
    if (event.key === "Enter" && results[index]) {
      results[index].run();
      onClose();
    }
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="palette" onClick={(e) => e.stopPropagation()} onKeyDown={onKey}>
        <input ref={input} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Ir a un juego o acción…" />
        <ul>
          {results.map((c, i) => (
            <li key={c.id}>
              <button
                className={i === index ? "active" : ""}
                onMouseEnter={() => setIndex(i)}
                onClick={() => {
                  c.run();
                  onClose();
                }}
              >
                {c.label}
                {c.hint && <span className="muted">{c.hint}</span>}
              </button>
            </li>
          ))}
          {results.length === 0 && <li className="muted empty-result">Sin resultados</li>}
        </ul>
      </div>
    </div>
  );
}

const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
