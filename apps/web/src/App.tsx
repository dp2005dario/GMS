import { useCallback, useEffect, useMemo, useState } from "react";
import { Navigate, Route, Routes, useNavigate, useParams } from "react-router-dom";

import { api, type Game, type Me, type Studio } from "./api";
import { currentUser, login, logout, userManager } from "./auth";
import { BuildsPanel } from "./components/BuildsPanel";
import { CommandPalette, type Command } from "./components/CommandPalette";
import { CreateGame, CreateStudio } from "./components/Forms";
import { Sidebar } from "./components/Sidebar";
import { Topbar, type Env } from "./components/Topbar";

export function App() {
  return (
    <Routes>
      <Route path="/callback" element={<Callback />} />
      <Route path="/*" element={<Authenticated />} />
    </Routes>
  );
}

function Callback() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    userManager
      .signinRedirectCallback()
      .then(() => navigate("/", { replace: true }))
      .catch((e) => setError(e.message));
  }, [navigate]);
  return <Splash message={error ?? "Iniciando sesión…"} />;
}

function Authenticated() {
  const [state, setState] = useState<"loading" | "anonymous" | "ready">("loading");
  useEffect(() => {
    currentUser().then((user) => setState(user ? "ready" : "anonymous"));
  }, []);
  if (state === "loading") return <Splash message="Cargando…" />;
  if (state === "anonymous") return <Welcome />;
  return (
    <Routes>
      <Route path="/" element={<Studio />} />
      <Route path="/:studioSlug" element={<Studio />} />
      <Route path="/:studioSlug/:gameSlug" element={<Studio />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function Studio() {
  const { studioSlug, gameSlug } = useParams();
  const navigate = useNavigate();
  const [me, setMe] = useState<Me | null>(null);
  const [studios, setStudios] = useState<Studio[] | null>(null);
  const [games, setGames] = useState<Game[] | null>(null);
  const [env, setEnv] = useState<Env>(() => (localStorageGet("gms.env") as Env) ?? "prod");
  const [online, setOnline] = useState<boolean | null>(null);
  const [palette, setPalette] = useState(false);
  const [newGame, setNewGame] = useState(false);

  const studio = studios?.find((s) => s.slug === studioSlug) ?? studios?.[0] ?? null;
  const game = games?.find((g) => g.slug === gameSlug) ?? games?.[0] ?? null;

  useEffect(() => {
    api.me().then(setMe).catch(() => logout());
    api.studios().then(setStudios);
  }, []);

  useEffect(() => {
    if (!studio) return;
    setGames(null);
    api.games(studio.id).then(setGames);
  }, [studio?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // «Estado en vivo»: la salud real de PostgreSQL, Redis y el almacenamiento, cada 15 s.
  useEffect(() => {
    const check = () => api.health().then((h) => setOnline(h.ok)).catch(() => setOnline(false));
    check();
    const timer = window.setInterval(check, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const changeEnv = (e: Env) => {
    setEnv(e);
    localStorageSet("gms.env", e);
  };
  const openGame = useCallback((g: Game) => navigate(`/${studio?.slug}/${g.slug}`), [navigate, studio?.slug]);

  const commands = useMemo<Command[]>(
    () => [
      ...(games ?? []).map((g) => ({ id: g.id, label: g.name, hint: "Juego", run: () => openGame(g) })),
      { id: "new-game", label: "Conectar juego", hint: "Acción", run: () => setNewGame(true) },
      ...(["dev", "qa", "prod"] as Env[]).map((e) => ({
        id: `env-${e}`,
        label: `Cambiar a ${e}`,
        hint: "Entorno",
        run: () => changeEnv(e),
      })),
      { id: "logout", label: "Cerrar sesión", hint: "Cuenta", run: () => logout() },
    ],
    [games, openGame],
  );

  let content;
  if (studios === null) content = <Splash message="Cargando tu estudio…" inline />;
  else if (!studio) content = <CreateStudio onCreated={(s) => (setStudios([...studios, s]), navigate(`/${s.slug}`))} />;
  else if (newGame || (games && games.length === 0))
    content = (
      <CreateGame
        studio={studio}
        onCancel={games && games.length > 0 ? () => setNewGame(false) : undefined}
        onCreated={(g) => {
          setGames([...(games ?? []), g]);
          setNewGame(false);
          openGame(g);
        }}
      />
    );
  else if (game) content = <BuildsPanel studio={studio} game={game} />;
  else content = <Splash message="Cargando juegos…" inline />;

  return (
    <div className="shell">
      <Topbar
        me={me}
        studio={studio}
        studios={studios ?? []}
        env={env}
        onEnv={changeEnv}
        onStudio={(s) => navigate(`/${s.slug}`)}
        onSearch={() => setPalette(true)}
      />
      <Sidebar
        games={games ?? []}
        selectedId={newGame ? null : (game?.id ?? null)}
        online={online}
        adding={newGame || (games !== null && games.length === 0)}
        onSelect={(g) => (setNewGame(false), openGame(g))}
        onNewGame={() => setNewGame(true)}
      />
      <main className="stage">{content}</main>
      {palette && <CommandPalette commands={commands} onClose={() => setPalette(false)} />}
    </div>
  );
}

function Welcome() {
  return (
    <div className="welcome">
      <div className="welcome-card">
        <img src="/favicon.svg" alt="" className="welcome-logo" />
        <h1>GMS · Game Management System</h1>
        <p>Del primer commit al jugador.</p>
        <div className="form-actions">
          <button className="primary" onClick={() => login()}>
            Iniciar sesión
          </button>
          <button className="secondary" onClick={() => login(true)}>
            Crear cuenta
          </button>
        </div>
      </div>
    </div>
  );
}

function Splash({ message, inline = false }: { message: string; inline?: boolean }) {
  return (
    <div className={inline ? "splash inline" : "splash"}>
      <span className="spinner" />
      {message}
    </div>
  );
}

// El almacenamiento del navegador puede no estar disponible: nunca debe romper la app.
function localStorageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function localStorageSet(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* sin almacenamiento: el entorno elegido dura solo esta sesión */
  }
}
