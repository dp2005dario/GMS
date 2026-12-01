import { useEffect, useMemo, useState } from "react";

import { api, type Build, type Game, type Studio } from "../api";
import { humanBytes, relativeTime } from "../format";
import { PLATFORMS, PLATFORM_ORDER, type Platform } from "../platforms";
import { CopyIcon, DownloadIcon, MoreIcon } from "./Icons";
import { PlatformChip, PlatformLogo } from "./PlatformLogo";

const STATUS: Record<Build["status"], { label: string; tone: string }> = {
  uploaded: { label: "Subida", tone: "stable" },
  pending_upload: { label: "Pendiente", tone: "muted" },
  failed: { label: "Fallida", tone: "problem" },
};

type Props = { studio: Studio; game: Game; refreshKey: number; onArchive: () => void };

export function BuildsPanel({ studio, game, refreshKey, onArchive }: Props) {
  const [builds, setBuilds] = useState<Build[] | null>(null);
  const [menu, setMenu] = useState(false);
  const canManage = studio.role === "owner" || studio.role === "admin";
  const [error, setError] = useState<string | null>(null);
  const [platform, setPlatform] = useState<Platform | "all">("all");

  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .builds(studio.id, game.id)
        .then((b) => alive && (setBuilds(b), setError(null)))
        .catch((e) => alive && setError(e.message));
    load();
    // Los eventos en tiempo real recargan al instante; esto es solo una red de seguridad.
    const timer = window.setInterval(load, 30_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [studio.id, game.id, refreshKey]);

  useEffect(() => setBuilds(null), [game.id]);

  const visible = useMemo(
    () => (builds ?? []).filter((b) => platform === "all" || b.platform === platform),
    [builds, platform],
  );
  const uploaded = (builds ?? []).filter((b) => b.status === "uploaded").length;

  async function download(build: Build) {
    const detail = await api.build(studio.id, game.id, build.id);
    if (detail.download_url) window.location.href = detail.download_url;
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <div className="title-card">
          <h1>{game.name}</h1>
          <p>
            {game.engine ? `${capitalize(game.engine)} · ` : ""}
            {builds ? `${builds.length} builds · ${uploaded} subidas` : "Cargando builds…"}
          </p>
        </div>
        <div className="header-actions">
        <div className="platform-tabs" role="tablist" aria-label="Plataforma">
          <button className={platform === "all" ? "active" : ""} onClick={() => setPlatform("all")}>
            Todas
          </button>
          {PLATFORM_ORDER.filter((p) => game.platforms.includes(p)).map((p) => (
            <button key={p} className={platform === p ? "active" : ""} onClick={() => setPlatform(p)}>
              <PlatformLogo platform={p} />
              {PLATFORMS[p].title}
            </button>
          ))}
        </div>
        {canManage && (
          <div className="more">
            <button className="icon-button" aria-label="Más acciones" onClick={() => setMenu((v) => !v)}>
              <MoreIcon />
            </button>
            {menu && (
              <div className="menu menu-right" onMouseLeave={() => setMenu(false)}>
                <button
                  onClick={() => {
                    setMenu(false);
                    onArchive();
                  }}
                >
                  Archivar juego
                </button>
              </div>
            )}
          </div>
        )}
        </div>
      </div>

      {error && <div className="notice problem">{error}</div>}

      {builds && builds.length === 0 ? (
        <EmptyBuilds game={game} />
      ) : (
        <div className="table-wrap">
          <table className="builds">
            <thead>
              <tr>
                <th>#</th>
                <th>Plataforma</th>
                <th>Versión</th>
                <th>Estado</th>
                <th>Tamaño</th>
                <th>Commit</th>
                <th>Subida</th>
                <th aria-label="Acciones" />
              </tr>
            </thead>
            <tbody>
              {visible.map((b) => (
                <tr key={b.id}>
                  <td className="mono strong">{b.number}</td>
                  <td>
                    <PlatformChip platform={b.platform} />
                  </td>
                  <td className="mono">{b.version ?? "—"}</td>
                  <td>
                    <span className={`status ${STATUS[b.status].tone}`}>
                      <span className="dot" />
                      {STATUS[b.status].label}
                    </span>
                  </td>
                  <td className="mono">{humanBytes(b.size_bytes)}</td>
                  <td className="mono">{b.commit_sha ? b.commit_sha.slice(0, 7) : "—"}</td>
                  <td className="muted" title={new Date(b.created_at).toLocaleString("es-ES")}>
                    {relativeTime(b.uploaded_at ?? b.created_at)}
                  </td>
                  <td className="actions">
                    {b.status === "uploaded" && (
                      <button className="ghost-button" onClick={() => download(b)} title="Descargar build">
                        <DownloadIcon />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function EmptyBuilds({ game }: { game: Game }) {
  const commands = `gms init --game ${game.slug}\ngms build push build.zip -p ${game.platforms[0]} -v 0.1.0`;
  const [copied, setCopied] = useState(false);
  return (
    <div className="empty">
      <h2>Sube la primera build de {game.name}</h2>
      <p>Desde la carpeta del juego, con la CLI de GMS:</p>
      <pre className="code">
        {commands}
        <button
          className="ghost-button copy"
          onClick={() => navigator.clipboard.writeText(commands).then(() => setCopied(true))}
        >
          <CopyIcon /> {copied ? "Copiado" : "Copiar"}
        </button>
      </pre>
      <p className="muted">Aparecerá aquí al instante, sin recargar.</p>
    </div>
  );
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
