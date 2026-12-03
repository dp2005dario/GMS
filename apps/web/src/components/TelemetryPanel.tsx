import { useEffect, useMemo, useState } from "react";

import { api, type Game, type Studio, type Telemetry, type TelemetryPoint } from "../api";

const WINDOWS = [
  { minutes: 30, label: "30 min" },
  { minutes: 60, label: "1 h" },
  { minutes: 180, label: "3 h" },
] as const;

const EVENT_LABELS: Record<string, string> = {
  session_start: "Partidas iniciadas",
  session_end: "Partidas cerradas",
  perf: "Medidas de rendimiento",
  lap: "Vueltas completadas",
  race_finish: "Carreras terminadas",
  wall_hit: "Choques contra el muro",
  wave: "Oleadas",
  death: "Muertes del héroe",
  boss_defeated: "Jefes derrotados",
  error: "Errores",
};

/** Telemetría en directo: jugadores, eventos y rendimiento por minuto (se actualiza cada 5 s). */
export function TelemetryPanel({ studio, game, env }: { studio: Studio; game: Game; env: string }) {
  const [minutes, setMinutes] = useState<number>(60);
  const [data, setData] = useState<Telemetry | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .telemetry(studio.id, game.id, env, minutes)
        .then((d) => alive && (setData(d), setError(null)))
        .catch((e) => alive && setError(e.message));
    void load();
    const timer = window.setInterval(load, 5000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [studio.id, game.id, env, minutes]);

  const types = useMemo(() => Object.entries(data?.by_type ?? {}).slice(0, 8), [data]);
  const maxType = types[0]?.[1] ?? 1;
  const empty = data && data.events_window === 0;

  return (
    <div className="telemetry">
      <div className="telemetry-bar">
        <div>
          <span className="eyebrow">Telemetría en directo · {env}</span>
          <p className="muted">Cada juego envía sus eventos al servicio de ingesta (Go); aquí se ven agregados por minuto.</p>
        </div>
        <div className="segmented">
          {WINDOWS.map((w) => (
            <button key={w.minutes} className={minutes === w.minutes ? "active" : ""} onClick={() => setMinutes(w.minutes)}>
              {w.label}
            </button>
          ))}
        </div>
      </div>
      {error && <p className="status problem">{error}</p>}
      {!data && !error && <p className="muted">Cargando telemetría…</p>}
      {data && (
        <>
          <div className="kpis">
            <Kpi label="Jugando ahora" value={data.players_now.toLocaleString("es")} live />
            <Kpi label={`Jugadores únicos · ${windowLabel(minutes)}`} value={data.players_window.toLocaleString("es")} />
            <Kpi label={`Eventos · ${windowLabel(minutes)}`} value={data.events_window.toLocaleString("es")} />
            <Kpi label="FPS medios" value={data.fps_avg === null ? "—" : String(data.fps_avg)} />
          </div>
          {empty && (
            <div className="empty">
              <strong>Todavía no hay datos en {env}</strong>
              <p className="muted">
                Abre la demo con «Jugar a pantalla completa» (la vista previa no cuenta como jugador) o lanza la prueba de carga
                con k6.
              </p>
            </div>
          )}
          <div className="charts">
            <LineChart title="Jugadores por minuto" points={data.series} value={(p) => p.players} unit="jugadores" />
            <LineChart title="Eventos por minuto" points={data.series} value={(p) => p.events} unit="eventos" />
            <LineChart title="FPS medios" points={data.series} value={(p) => p.fps} unit="FPS" floor={0} ceil={60} />
            <div className="chart-card">
              <h3>Qué está pasando</h3>
              {types.length === 0 ? (
                <p className="muted">Sin eventos en esta ventana.</p>
              ) : (
                <ul className="type-bars">
                  {types.map(([type, count]) => (
                    <li key={type}>
                      <span className="type-name">{EVENT_LABELS[type] ?? type}</span>
                      <span className="type-track">
                        <span className="type-fill" style={{ width: `${Math.max(2, (count / maxType) * 100)}%` }} />
                      </span>
                      <span className="type-count mono">{count.toLocaleString("es")}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

const windowLabel = (m: number) => (m >= 60 ? `${m / 60} h` : `${m} min`);

function Kpi({ label, value, live }: { label: string; value: string; live?: boolean }) {
  return (
    <div className="kpi">
      <span className="kpi-label">
        {live && <span className="live-dot" />} {label}
      </span>
      <span className="kpi-value">{value}</span>
    </div>
  );
}

const W = 520;
const H = 160;
const PAD = { top: 12, right: 12, bottom: 22, left: 40 };

/** Línea de una sola serie con cruz y tooltip al pasar el ratón. */
function LineChart({
  title,
  points,
  value,
  unit,
  floor,
  ceil,
}: {
  title: string;
  points: TelemetryPoint[];
  value: (p: TelemetryPoint) => number | null;
  unit: string;
  floor?: number;
  ceil?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const values = points.map(value);
  const known = values.filter((v): v is number => v !== null);
  const lo = floor ?? 0;
  const hi = Math.max(ceil ?? 0, niceMax(Math.max(1, ...known)));
  const x = (i: number) => PAD.left + (i / Math.max(1, points.length - 1)) * (W - PAD.left - PAD.right);
  const y = (v: number) => PAD.top + (1 - (v - lo) / (hi - lo || 1)) * (H - PAD.top - PAD.bottom);

  // Tramos continuos: un minuto sin dato corta la línea en vez de inventar un valor
  const segments: string[] = [];
  let current = "";
  values.forEach((v, i) => {
    if (v === null) {
      if (current) segments.push(current);
      current = "";
    } else current += `${current ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
  });
  if (current) segments.push(current);

  const ticks = [lo, (lo + hi) / 2, hi];
  const point = hover !== null ? points[hover] : null;
  const hv = hover !== null ? values[hover] : null;
  return (
    <div className="chart-card">
      <h3>{title}</h3>
      <div className="chart-wrap">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`${title}: último valor ${values.at(-1) ?? "sin datos"}`}
          onMouseMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - box.left) / box.width) * W;
            const i = Math.round(((px - PAD.left) / (W - PAD.left - PAD.right)) * (points.length - 1));
            setHover(Math.max(0, Math.min(points.length - 1, i)));
          }}
          onMouseLeave={() => setHover(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className="grid" />
              <text x={PAD.left - 8} y={y(t) + 4} className="axis" textAnchor="end">
                {Math.round(t)}
              </text>
            </g>
          ))}
          <text x={PAD.left} y={H - 4} className="axis">
            {points[0] ? time(points[0].minute) : ""}
          </text>
          <text x={W - PAD.right} y={H - 4} className="axis" textAnchor="end">
            {points.at(-1) ? time(points.at(-1)!.minute) : ""}
          </text>
          {segments.map((d, i) => (
            <path key={i} d={d} className="series" />
          ))}
          {hover !== null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={H - PAD.bottom} className="crosshair" />
              {hv !== null && <circle cx={x(hover)} cy={y(hv)} r={4.5} className="marker" />}
            </g>
          )}
        </svg>
        {point && (
          <div className="chart-tip" style={{ left: `${(x(hover!) / W) * 100}%` }}>
            <span className="muted">{time(point.minute)}</span>
            <strong>{hv === null ? "sin datos" : `${hv.toLocaleString("es")} ${unit}`}</strong>
          </div>
        )}
      </div>
    </div>
  );
}

function niceMax(v: number) {
  const p = 10 ** Math.floor(Math.log10(v));
  return Math.ceil(v / p) * p;
}

const time = (iso: string) => new Date(iso).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
