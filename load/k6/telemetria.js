// Prueba de carga de la telemetría de GMS: miles de jugadores simulados enviando eventos
// exactamente como lo hace el SDK (un lote cada 5 s con su sesión).
//
//   docker compose --profile load run --rm k6 run /scripts/telemetria.js -e GMS_KEY=gms_prod_… -e PLAYERS=10000
//
// Variables: GMS_KEY (obligatoria), PLAYERS (por defecto 2000), DURATION (por defecto 3m),
// BASE_URL (por defecto http://caddy), INGEST_URL (por defecto BASE_URL/ingest), CONFIG_PLAYERS (por defecto 200: los que además consultan LiveOps).
import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Trend } from "k6/metrics";

const KEY = __ENV.GMS_KEY;
const BASE = __ENV.BASE_URL || "http://caddy";
const INGEST = __ENV.INGEST_URL || `${BASE}/ingest`;
const PLAYERS = Number(__ENV.PLAYERS || 2000);
const CONFIG_PLAYERS = Number(__ENV.CONFIG_PLAYERS || 200);
const DURATION = __ENV.DURATION || "3m";

const eventsSent = new Counter("gms_events_sent");
const ingestLatency = new Trend("gms_ingest_ms", true);

export const options = {
  scenarios: {
    // Jugadores que envían telemetría: suben poco a poco, se mantienen y se van
    jugadores: {
      executor: "ramping-vus",
      exec: "player",
      startVUs: 0,
      stages: [
        { duration: "30s", target: PLAYERS },
        { duration: DURATION, target: PLAYERS },
        { duration: "15s", target: 0 },
      ],
      gracefulRampDown: "10s",
    },
    // Parte de los jugadores también vigila la configuración de LiveOps (con ETag, como el SDK)
    liveops: {
      executor: "constant-vus",
      exec: "config",
      vus: Math.min(CONFIG_PLAYERS, PLAYERS),
      duration: "3m45s",
    },
  },
  thresholds: {
    "http_req_failed{scenario:jugadores}": ["rate<0.01"],
    "gms_ingest_ms": ["p(95)<250"],
    "http_req_duration{scenario:liveops}": ["p(95)<400"],
  },
};

export function setup() {
  if (!KEY) throw new Error("Falta GMS_KEY: crea una clave en LiveOps → Claves y pásala con -e GMS_KEY=…");
  const res = http.post(`${INGEST}/v1/events`, JSON.stringify({ session: "k6-setup", events: [{ type: "load_test" }] }), {
    headers: { "Content-Type": "application/json", "X-GMS-Key": KEY },
  });
  if (res.status !== 202) throw new Error(`La ingesta no acepta la clave (HTTP ${res.status}): ${res.body}`);
}

const session = () => `k6-${__VU}-${Math.floor(Math.random() * 1e9).toString(36)}`;

export function player() {
  // Cada iteración es una partida de 1–3 minutos
  const id = session();
  const headers = { "Content-Type": "application/json", "X-GMS-Key": KEY };
  let events = [{ type: "session_start" }];
  const rounds = 12 + Math.floor(Math.random() * 24);
  for (let i = 0; i < rounds; i++) {
    const fps = Math.random() < 0.07 ? 25 + Math.random() * 20 : 56 + Math.random() * 4;
    events.push({ type: "perf", v: Math.round(fps * 10) / 10 });
    if (Math.random() < 0.3) events.push({ type: "lap", v: 1 + Math.floor(Math.random() * 3) });
    if (Math.random() < 0.1) events.push({ type: "death", v: 1 + Math.floor(Math.random() * 9) });
    if (i === rounds - 1) events.push({ type: "session_end" });
    const res = http.post(`${INGEST}/v1/events`, JSON.stringify({ session: id, events }), {
      headers,
      tags: { name: "ingest" },
    });
    ingestLatency.add(res.timings.duration);
    if (check(res, { "202 aceptado": (r) => r.status === 202 })) eventsSent.add(events.length);
    events = [];
    sleep(5);
  }
}

export function config() {
  let etag = null;
  for (;;) {
    const res = http.get(`${BASE}/api/v1/runtime/config`, {
      headers: etag ? { "X-GMS-Key": KEY, "If-None-Match": etag } : { "X-GMS-Key": KEY },
      tags: { name: "liveops" },
    });
    check(res, { "200 o 304": (r) => r.status === 200 || r.status === 304 });
    if (res.status === 200) etag = res.headers["Etag"] || res.headers["ETag"] || etag;
    sleep(2);
  }
}
