import type { Game } from "../api";
import { gameHue, initials } from "../format";
import { GearIcon, TeamIcon, PlusIcon, PulseIcon } from "./Icons";

type Props = {
  games: Game[];
  selectedId: string | null;
  online: boolean | null;
  adding: boolean;
  onSelect: (game: Game) => void;
  onNewGame: () => void;
  onSettings: () => void;
  onTeam: () => void;
  teamActive: boolean;
};

export function Sidebar({ games, selectedId, online, adding, onSelect, onNewGame, onSettings, onTeam, teamActive }: Props) {
  return (
    <nav className="sidebar" aria-label="Juegos">
      <div className="sidebar-games">
        {games.map((game) => {
          const [from, to] = gameHue(game.slug);
          return (
            <button
              key={game.id}
              className={`game-tile ${game.id === selectedId ? "active" : ""}`}
              onClick={() => onSelect(game)}
              title={game.name}
            >
              <span className="game-icon" style={{ background: `linear-gradient(135deg, ${from}, ${to})` }}>
                {initials(game.name)}
              </span>
              <span className="game-label">{game.name}</span>
            </button>
          );
        })}
        <button className={`game-tile add ${adding ? "active" : ""}`} onClick={onNewGame} title="Conectar juego">
          <span className="game-icon">
            <PlusIcon />
          </span>
          <span className="game-label">Conectar juego</span>
        </button>
      </div>

      <div className="sidebar-bottom">
        <div className={`live ${online === false ? "down" : ""}`}>
          <span className="live-title">Estado en vivo:</span>
          <span className="live-value">
            <PulseIcon />
            {online === null ? "…" : online ? "Online" : "Sin conexión"}
          </span>
        </div>
        <button
          className={`icon-button ${teamActive ? "active" : ""}`}
          aria-label="Equipo"
          title="Equipo, invitaciones y permisos"
          onClick={onTeam}
        >
          <TeamIcon />
        </button>
        <button className="icon-button" aria-label="Ajustes del estudio" title="Ajustes del estudio" onClick={onSettings}>
          <GearIcon />
        </button>
      </div>
    </nav>
  );
}
