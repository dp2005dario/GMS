import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from "react-router-dom";

import { api, ApiError, type Game, type Me, type Studio } from "./api";
import { currentUser, isDemo, leaveDemo, login, logout, startDemo, userManager } from "./auth";
import { BuildsPanel } from "./components/BuildsPanel";
import { CommandPalette, type Command } from "./components/CommandPalette";
import { ConfirmArchive, StudioSettings } from "./components/Dialogs";
import { CreateGame, CreateStudio } from "./components/Forms";
import { GameView, type GameTab } from "./components/GameView";
import { InvitationPage, pendingInvitation } from "./components/InvitationPage";
import { TeamPage } from "./components/TeamPage";
import { LiveOpsPanel } from "./components/LiveOpsPanel";
import { AssetsPanel } from "./components/AssetsPanel";
import { DeploysPanel } from "./components/DeploysPanel";
import { QaPanel } from "./components/QaPanel";
import { TelemetryPanel } from "./components/TelemetryPanel";
import { Toasts, useToasts } from "./components/Toasts";
import { useStudioEvents } from "./events";
import { PLATFORMS, type Platform } from "./platforms";
import { Sidebar } from "./components/Sidebar";
import { Topbar, type Env } from "./components/Topbar";

// La arena (Three.js) se carga aparte: quien solo usa el panel no descarga el motor 3D.
const PlayPage = lazy(() => import("./games/PlayPage"));

export function App() {
  return (
    <Routes>
      <Route path="/callback" element={<Callback />} />
      <Route path="/invitacion" element={<InvitationPage />} />
      <Route
        path="/play"
        element={
          <Suspense fallback={<Splash message="Cargando la arena…" />}>
            <PlayPage />
          </Suspense>
        }
      />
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
      // Si venía de un enlace de invitación, vuelve a él para aceptarla
      .then(() => navigate(pendingInvitation() ? "/invitacion" : "/", { replace: true }))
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
      <Route path="/:studioSlug/:gameSlug/:tab" element={<Studio />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function Studio() {
  const { studioSlug, gameSlug: gameParam, tab: tabParam } = useParams();
  // /:estudio/equipo es la página del equipo (ningún juego puede llamarse «equipo»)
  const teamPage = gameParam === "equipo";
  const gameSlug = teamPage ? undefined : gameParam;
  const tab: GameTab =
    tabParam === "liveops" || tabParam === "qa" || tabParam === "telemetry" || tabParam === "deploys" || tabParam === "assets"
      ? tabParam
      : "builds";
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const selectedReport = search.get("report") ? Number(search.get("report")) : null;
  const selectReport = useCallback(
    (n: number | null) => setSearch(n === null ? {} : { report: String(n) }, { replace: true }),
    [setSearch],
  );
  const selectedAsset = search.get("asset");
  const selectAsset = useCallback(
    (slug: string | null) => setSearch(slug === null ? {} : { asset: slug }),
    [setSearch],
  );
  const [assetsVersion, setAssetsVersion] = useState(0);
  const [reportsVersion, setReportsVersion] = useState(0);
  const [deploysVersion, setDeploysVersion] = useState(0);
  const [me, setMe] = useState<Me | null>(null);
  const [studios, setStudios] = useState<Studio[] | null>(null);
  const [games, setGames] = useState<Game[] | null>(null);
  const [env, setEnv] = useState<Env>(() => (localStorageGet("gms.env") as Env) ?? "prod");
  const [online, setOnline] = useState<boolean | null>(null);
  const [palette, setPalette] = useState(false);
  const [newGame, setNewGame] = useState(false);
  const [settings, setSettings] = useState(false);
  const [archiving, setArchiving] = useState<Game | null>(null);
  const [buildsVersion, setBuildsVersion] = useState(0);
  const [configVersion, setConfigVersion] = useState(0);
  const [teamVersion, setTeamVersion] = useState(0);
  const { toasts, push } = useToasts();

  const studio = studios?.find((s) => s.slug === studioSlug) ?? studios?.[0] ?? null;
  const game = games?.find((g) => g.slug === gameSlug) ?? games?.[0] ?? null;

  useEffect(() => {
    // Solo se cierra la sesión si la API dice que no es válida (401); si la API aún está
    // arrancando o hay un corte de red, se reintenta en vez de echar al usuario.
    let alive = true;
    const loadMe = (attempt = 0) =>
      api
        .me()
        .then((m) => alive && setMe(m))
        .catch((e) => {
          if (!alive) return;
          if (e instanceof ApiError && e.status === 401) logout();
          else window.setTimeout(() => loadMe(attempt + 1), Math.min(1000 * 2 ** attempt, 15000));
        });
    loadMe();
    const loadStudios = (attempt = 0) =>
      api
        .studios()
        .then((list) => alive && setStudios(list))
        .catch(() => alive && window.setTimeout(() => loadStudios(attempt + 1), Math.min(1000 * 2 ** attempt, 15000)));
    loadStudios();
    return () => {
      alive = false;
    };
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

  // Tiempo real: lo que pasa en el estudio (también desde la CLI o desde otro compañero) llega al instante.
  useStudioEvents(studio?.id, (event) => {
    const p = event.payload as { number?: number; platform?: Platform; name?: string };
    if (event.resource_type === "build") {
      setBuildsVersion((v) => v + 1);
      if (event.type === "build.uploaded") push("stable", `Build #${p.number} subida y verificada`);
      if (event.type === "build.rejected") push("problem", "Una build no pasó la verificación de tamaño");
      if (event.type === "build.registered" && p.platform)
        push("info", `Build #${p.number} registrada para ${PLATFORMS[p.platform].title}`);
    }
    if (event.resource_type === "game" && studio) {
      api.games(studio.id).then(setGames);
      if (event.type === "game.created") push("growing", `Nuevo juego: ${p.name}`);
    }
    if (event.type === "studio.updated") api.studios().then(setStudios);
    if (event.resource_type === "member" || event.resource_type === "invitation") {
      setTeamVersion((v) => v + 1);
      const m = event.payload as { name?: string; role?: string };
      if (event.type === "member.joined") push("growing", `${m.name ?? "Alguien"} entró en el equipo`);
      // Si el cambio es sobre mí (rol, juegos, fecha), recargo mis estudios para ver el acceso nuevo
      if (event.type === "member.updated" || event.type === "member.removed") api.studios().then(setStudios);
    }
    if (event.type === "access.expired") {
      push("problem", `Tu pase en ${studio?.name ?? "el estudio"} ha caducado`);
      api.studios().then(setStudios);
      navigate("/", { replace: true });
    }
    if (event.resource_type === "rollout") {
      setDeploysVersion((v) => v + 1);
      const d = event.payload as { version?: string; percent?: number; automatic?: boolean; reasons?: string[] };
      if (event.type === "deploy.rolled_back")
        push("problem", `${d.automatic ? "GMS revirtió" : "Revertido"} v${d.version}${d.reasons?.[0] ? `: ${d.reasons[0]}` : ""}`);
      if (event.type === "deploy.advanced") push("growing", `v${d.version} sana: ahora al ${d.percent} % de los jugadores`);
      if (event.type === "deploy.completed") push("stable", `v${d.version} completada: ya es la versión estable`);
    }
    if (event.resource_type === "asset") {
      setAssetsVersion((v) => v + 1);
      const a = event.payload as { name?: string; number?: number; like?: string; to?: string };
      if (event.type === "asset.processed") push("growing", `«${a.name}» v${a.number} procesado`);
      if (event.type === "asset.processing_failed") push("problem", `No se pudo procesar «${a.name}»`);
      if (event.type === "asset.duplicate_suspected") push("info", `«${a.name}» se parece mucho a «${a.like}»`);
    }
    if (event.resource_type === "bug_report") {
      setReportsVersion((v) => v + 1);
      const r = event.payload as { number?: number; title?: string; severity?: string; reporter?: string | null };
      if (event.type === "bug.reported")
        push(r.severity === "critical" || r.severity === "high" ? "problem" : "info", `Bug #${r.number}: ${r.title}`);
    }
    if (event.resource_type === "config") {
      setConfigVersion((v) => v + 1);
      const changes = (event.payload as { changes?: Record<string, unknown> }).changes ?? {};
      if (event.type === "config.proposed") push("info", "Un cambio de LiveOps espera la segunda llave");
      if (event.type === "config.changed" || event.type === "config.approved")
        push("growing", `LiveOps: ${Object.keys(changes).length} valor(es) cambiados en vivo`);
      if (event.type === "config.reverted") push("info", "Configuración revertida");
    }
  });

  const changeEnv = (e: Env) => {
    setEnv(e);
    localStorageSet("gms.env", e);
  };
  const openGame = useCallback(
    (g: Game) => navigate(`/${studio?.slug}/${g.slug}/${tab}`),
    [navigate, studio?.slug, tab],
  );

  const commands = useMemo<Command[]>(
    () => [
      ...(games ?? []).map((g) => ({ id: g.id, label: g.name, hint: "Juego", run: () => openGame(g) })),
      { id: "new-game", label: "Conectar juego", hint: "Acción", run: () => setNewGame(true) },
      { id: "settings", label: "Ajustes del estudio", hint: "Acción", run: () => setSettings(true) },
      { id: "team", label: "Equipo, invitaciones y permisos", hint: "Estudio", run: () => navigate(`/${studio?.slug}/equipo`) },
      ...(["dev", "qa", "prod"] as Env[]).map((e) => ({
        id: `env-${e}`,
        label: `Cambiar a ${e}`,
        hint: "Entorno",
        run: () => changeEnv(e),
      })),
      { id: "logout", label: "Cerrar sesión", hint: "Cuenta", run: () => logout() },
    ],
    [games, openGame, navigate, studio?.slug],
  );

  let content;
  if (studios === null) content = <Splash message="Cargando tu estudio…" inline />;
  else if (!studio) content = <CreateStudio onCreated={(s) => (setStudios([...studios, s]), navigate(`/${s.slug}`))} />;
  else if (teamPage)
    content = <TeamPage studio={studio} games={games ?? []} refreshKey={teamVersion} notify={push} />;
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
  else if (game)
    content = (
      <GameView studio={studio} game={game} tab={tab} onArchive={() => setArchiving(game)}>
        {tab === "liveops" ? (
          <LiveOpsPanel studio={studio} game={game} env={env} me={me} refreshKey={configVersion} notify={push} />
        ) : tab === "deploys" ? (
          <DeploysPanel studio={studio} game={game} env={env} refreshKey={deploysVersion} notify={push} />
        ) : tab === "assets" ? (
          <AssetsPanel
            studio={studio}
            game={game}
            refreshKey={assetsVersion}
            selected={selectedAsset}
            onSelect={selectAsset}
            notify={push}
          />
        ) : tab === "telemetry" ? (
          <TelemetryPanel studio={studio} game={game} env={env} />
        ) : tab === "qa" ? (
          <QaPanel
            studio={studio}
            game={game}
            refreshKey={reportsVersion}
            selected={selectedReport}
            onSelect={selectReport}
            notify={push}
          />
        ) : (
          <BuildsPanel studio={studio} game={game} refreshKey={buildsVersion} />
        )}
      </GameView>
    );
  else content = <Splash message="Cargando juegos…" inline />;

  return (
    <div className={`shell ${isDemo() ? "demo" : ""}`}>
      {isDemo() && (
        <div className="demo-ribbon">
          Estás en la <b>demo</b> de GMS: cambia lo que quieras, todo se restablece cada noche. Si propones un cambio que
          necesita doble llave, Lucía (productora) lo aprobará en unos segundos.
          <button onClick={() => (leaveDemo(), login(true))}>Crear mi estudio</button>
        </div>
      )}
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
        selectedId={newGame || teamPage ? null : (game?.id ?? null)}
        online={online}
        adding={newGame || (games !== null && games.length === 0)}
        onSelect={(g) => (setNewGame(false), openGame(g))}
        onNewGame={() => setNewGame(true)}
        onSettings={() => setSettings(true)}
        onTeam={() => (setNewGame(false), navigate(`/${studio?.slug}/equipo`))}
        teamActive={teamPage}
      />
      <main className="stage">{content}</main>
      {palette && <CommandPalette commands={commands} onClose={() => setPalette(false)} />}
      {settings && studio && (
        <StudioSettings
          studio={studio}
          onClose={() => setSettings(false)}
          onSaved={(updated) => {
            setStudios((current) => current?.map((s) => (s.id === updated.id ? updated : s)) ?? null);
            setSettings(false);
            push("stable", "Ajustes del estudio guardados");
            navigate(`/${updated.slug}${game ? `/${game.slug}` : ""}`, { replace: true });
          }}
          onRestored={(g) => setGames((current) => [...(current ?? []), g])}
        />
      )}
      {archiving && studio && (
        <ConfirmArchive
          game={archiving}
          onClose={() => setArchiving(null)}
          onConfirm={async () => {
            await api.updateGame(studio.id, archiving.id, { archived: true });
            setGames((current) => current?.filter((g) => g.id !== archiving.id) ?? null);
            push("info", `${archiving.name} archivado`);
            setArchiving(null);
            navigate(`/${studio.slug}`);
          }}
        />
      )}
      <Toasts toasts={toasts} />
    </div>
  );
}

function Welcome() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const demo = async () => {
    setBusy(true);
    try {
      const slug = await startDemo();
      window.location.href = `/${slug}`;
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="welcome">
      <div className="welcome-card">
        <img src="/favicon.svg" alt="" className="welcome-logo" />
        <h1>GMS · Game Management System</h1>
        <p>Del primer commit al jugador.</p>
        <div className="form-actions">
          <button className="primary" onClick={demo} disabled={busy}>
            {busy ? "Abriendo la demo…" : "Probar la demo · sin registro"}
          </button>
        </div>
        <div className="form-actions">
          <button className="secondary" onClick={() => login()}>
            Iniciar sesión
          </button>
          <button className="secondary" onClick={() => login(true)}>
            Crear cuenta
          </button>
        </div>
        {error && <div className="notice problem">{error}</div>}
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
