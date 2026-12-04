// Panel del estudio (con sesión iniciada). Se carga aparte de la portada.

import { useCallback, useEffect, useMemo, useState } from "react";
import { Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from "react-router-dom";

import { api, ApiError, type Game, type Me, type Studio } from "./api";
import { isDemo, leaveDemo, login, logout } from "./auth";
import { BuildsPanel } from "./components/BuildsPanel";
import { CommandPalette, type Command } from "./components/CommandPalette";
import { ConfirmArchive, StudioSettings } from "./components/Dialogs";
import { CreateGame, CreateStudio } from "./components/Forms";
import { ProfileDialog } from "./components/ProfileDialog";
import { GameView, type GameTab } from "./components/GameView";
import { Splash } from "./components/Splash";
import { TeamPage } from "./components/TeamPage";
import { LiveOpsPanel } from "./components/LiveOpsPanel";
import { AssetsPanel } from "./components/AssetsPanel";
import { DeploysPanel } from "./components/DeploysPanel";
import { QaPanel } from "./components/QaPanel";
import { TelemetryPanel } from "./components/TelemetryPanel";
import { Toasts, useToasts } from "./components/Toasts";
import { useStudioEvents } from "./events";
import { linkResult, withoutLinkParams } from "./linkedAccounts";
import { can } from "./permissions";
import { PLATFORMS, type Platform } from "./platforms";
import { Sidebar } from "./components/Sidebar";
import { Topbar, type Env } from "./components/Topbar";
import { addNotice, markAllRead, SCREENS, screenShortcut, type Notice, type Tone } from "./shell";

let noticeSeq = 0;

export default function StudioApp() {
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
  // Al volver de Keycloak tras vincular una cuenta (?perfil=cuentas&vinculada=…), se reabre «Mi perfil» con el resultado
  const [linkNotice] = useState(() => linkResult(new URLSearchParams(window.location.search)));
  const [profile, setProfile] = useState(() => new URLSearchParams(window.location.search).get("perfil") === "cuentas");
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("perfil"))
      window.history.replaceState(null, "", withoutLinkParams(window.location.href));
  }, []);
  const [archiving, setArchiving] = useState<Game | null>(null);
  const [buildsVersion, setBuildsVersion] = useState(0);
  const [configVersion, setConfigVersion] = useState(0);
  const [teamVersion, setTeamVersion] = useState(0);
  const { toasts, push } = useToasts();
  // Avisos de la campana: lo que pasa en el estudio durante esta sesión (además del aviso flotante).
  const [notices, setNotices] = useState<Notice[]>([]);
  const announce = useCallback(
    (tone: Tone, text: string) => {
      push(tone, text);
      setNotices((list) => addNotice(list, { id: ++noticeSeq, tone, text, at: new Date().toISOString() }));
    },
    [push],
  );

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
    let previous: string | null = null;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((v) => !v);
        return;
      }
      // «G, letra» cambia de pantalla, salvo si se está escribiendo
      const target = e.target as HTMLElement | null;
      const typing = target?.closest("input, textarea, select, [contenteditable='true']");
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      const screen = screenShortcut(previous, e.key);
      previous = e.key;
      if (screen) {
        previous = null;
        window.dispatchEvent(new CustomEvent("gms:screen", { detail: screen.tab }));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // El atajo «G, letra» llega como evento: aquí se sabe el estudio y el juego actuales
  useEffect(() => {
    const go = (e: Event) => {
      if (studio && game) navigate(`/${studio.slug}/${game.slug}/${(e as CustomEvent<string>).detail}`);
    };
    window.addEventListener("gms:screen", go);
    return () => window.removeEventListener("gms:screen", go);
  }, [studio, game, navigate]);

  // Tiempo real: lo que pasa en el estudio (también desde la CLI o desde otro compañero) llega al instante.
  useStudioEvents(studio?.id, (event) => {
    const p = event.payload as { number?: number; platform?: Platform; name?: string };
    if (event.resource_type === "build") {
      setBuildsVersion((v) => v + 1);
      if (event.type === "build.uploaded") announce("stable", `Build #${p.number} subida y verificada`);
      if (event.type === "build.rejected") announce("problem", "Una build no pasó la verificación de tamaño");
      if (event.type === "build.registered" && p.platform)
        announce("info", `Build #${p.number} registrada para ${PLATFORMS[p.platform].title}`);
    }
    if (event.resource_type === "game" && studio) {
      api.games(studio.id).then(setGames);
      if (event.type === "game.created") announce("growing", `Nuevo juego: ${p.name}`);
    }
    if (event.type === "studio.updated") api.studios().then(setStudios);
    if (event.resource_type === "member" || event.resource_type === "invitation") {
      setTeamVersion((v) => v + 1);
      const m = event.payload as { name?: string; role?: string };
      if (event.type === "member.joined") announce("growing", `${m.name ?? "Alguien"} entró en el equipo`);
      // Si el cambio es sobre mí (rol, juegos, fecha), recargo mis estudios para ver el acceso nuevo
      if (event.type === "member.updated" || event.type === "member.removed") api.studios().then(setStudios);
    }
    if (event.type === "access.expired") {
      announce("problem", `Tu pase en ${studio?.name ?? "el estudio"} ha caducado`);
      api.studios().then(setStudios);
      navigate("/", { replace: true });
    }
    if (event.resource_type === "rollout") {
      setDeploysVersion((v) => v + 1);
      const d = event.payload as { version?: string; percent?: number; automatic?: boolean; reasons?: string[] };
      if (event.type === "deploy.rolled_back")
        announce("problem", `${d.automatic ? "GMS revirtió" : "Revertido"} v${d.version}${d.reasons?.[0] ? `: ${d.reasons[0]}` : ""}`);
      if (event.type === "deploy.advanced") announce("growing", `v${d.version} sana: ahora al ${d.percent} % de los jugadores`);
      if (event.type === "deploy.completed") announce("stable", `v${d.version} completada: ya es la versión estable`);
    }
    if (event.resource_type === "asset") {
      setAssetsVersion((v) => v + 1);
      const a = event.payload as { name?: string; number?: number; like?: string; to?: string };
      if (event.type === "asset.processed") announce("growing", `«${a.name}» v${a.number} procesado`);
      if (event.type === "asset.processing_failed") announce("problem", `No se pudo procesar «${a.name}»`);
      if (event.type === "asset.duplicate_suspected") announce("info", `«${a.name}» se parece mucho a «${a.like}»`);
    }
    if (event.resource_type === "bug_report") {
      setReportsVersion((v) => v + 1);
      const r = event.payload as { number?: number; title?: string; severity?: string; reporter?: string | null };
      if (event.type === "bug.reported")
        announce(r.severity === "critical" || r.severity === "high" ? "problem" : "info", `Bug #${r.number}: ${r.title}`);
    }
    if (event.resource_type === "config") {
      setConfigVersion((v) => v + 1);
      const changes = (event.payload as { changes?: Record<string, unknown> }).changes ?? {};
      if (event.type === "config.proposed") announce("info", "Un cambio de LiveOps espera la segunda llave");
      if (event.type === "config.changed" || event.type === "config.approved")
        announce("growing", `LiveOps: ${Object.keys(changes).length} valor(es) cambiados en vivo`);
      if (event.type === "config.reverted") announce("info", "Configuración revertida");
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
      ...(game && studio
        ? SCREENS.map((s) => ({
            id: `screen-${s.tab}`,
            label: s.title,
            group: "Pantallas",
            hint: game.name,
            keys: ["G", s.key],
            run: () => navigate(`/${studio.slug}/${game.slug}/${s.tab}`),
          }))
        : []),
      ...(games ?? []).map((g) => ({ id: g.id, label: g.name, group: "Juegos", run: () => openGame(g) })),
      ...(can(studio, "games.manage")
        ? [{ id: "new-game", label: "Conectar juego", group: "Acciones", run: () => setNewGame(true) }]
        : []),
      { id: "settings", label: "Ajustes del estudio", group: "Acciones", run: () => setSettings(true) },
      ...(can(studio, "team.view")
        ? [{ id: "team", label: "Equipo, invitaciones y permisos", group: "Acciones", run: () => navigate(`/${studio?.slug}/equipo`) }]
        : []),
      ...(["dev", "qa", "prod"] as Env[]).map((e) => ({
        id: `env-${e}`,
        label: `Cambiar a ${e}`,
        group: "Entorno",
        run: () => changeEnv(e),
      })),
      { id: "profile", label: "Mi perfil", hint: "foto y cuenta", group: "Cuenta", run: () => setProfile(true) },
      { id: "logout", label: "Cerrar sesión", group: "Cuenta", run: () => logout() },
    ],
    [games, game, openGame, navigate, studio],
  );

  let content;
  if (studios === null) content = <Splash message="Cargando tu estudio…" inline />;
  else if (!studio) content = <CreateStudio onCreated={(s) => (setStudios([...studios, s]), navigate(`/${s.slug}`))} />;
  else if (teamPage)
    content = <TeamPage studio={studio} games={games ?? []} refreshKey={teamVersion} notify={push} />;
  else if (!can(studio, "games.manage") && games && games.length === 0)
    content = (
      <div className="empty">
        <h2>Aún no tienes ningún juego de {studio.name}</h2>
        <p>Tu acceso no incluye conectar juegos. Pide a quien te invitó que te dé acceso al juego en el que vas a trabajar.</p>
      </div>
    );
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
        <aside className="demo-ribbon" aria-label="Modo demo">
          Estás en la <b>demo</b> de GMS: cambia lo que quieras, todo se restablece cada noche. Si propones un cambio que
          necesita doble llave, otra persona del equipo lo aprobará en unos segundos.
          <button onClick={() => (leaveDemo(), login(true))}>Crear mi estudio</button>
        </aside>
      )}
      <Topbar
        me={me}
        studio={studio}
        studios={studios ?? []}
        env={env}
        onEnv={changeEnv}
        onStudio={(s) => navigate(`/${s.slug}`)}
        onSearch={() => setPalette(true)}
        notices={notices}
        onSettings={() => setSettings(true)}
        onProfile={() => setProfile(true)}
        onReadNotices={() => setNotices(markAllRead)}
      />
      <Sidebar
        games={games ?? []}
        selectedId={newGame || teamPage ? null : (game?.id ?? null)}
        online={online}
        adding={can(studio, "games.manage") && (newGame || (games !== null && games.length === 0))}
        onSelect={(g) => (setNewGame(false), openGame(g))}
        onNewGame={can(studio, "games.manage") ? () => setNewGame(true) : undefined}
        onSettings={() => setSettings(true)}
        onTeam={() => (setNewGame(false), navigate(`/${studio?.slug}/equipo`))}
        teamActive={teamPage}
        canTeam={can(studio, "team.view")}
      />
      <main className="stage">{content}</main>
      {palette && <CommandPalette commands={commands} onClose={() => setPalette(false)} />}
      {profile && me && <ProfileDialog me={me} onChange={setMe} onClose={() => setProfile(false)} linkNotice={linkNotice} />}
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
