import type { Replay, ReplayPlayer, Simulation } from "./replay";

/** Lo que recibe cada juego de demo: la configuración en vivo de GMS, la semilla y si es una vista previa. */
export type LiveGame<C> = {
  config: C;
  seed: number;
  preview: boolean;
  /** Si viene, el juego no se juega: reproduce esta partida grabada. */
  replay?: Replay;
  /** El juego entrega su «mando» al anfitrión (para capturar bugs o controlar la repetición). */
  onHandle?: (handle: GameHandle | null) => void;
  /** Telemetría: el juego cuenta lo que pasa (vueltas, muertes, FPS…) y GMS lo agrega en directo. */
  onEvent?: (type: string, v?: number, data?: Record<string, unknown>) => void;
};

/** Cada cuántos segundos se envía la medida de rendimiento. */
export const PERF_EVERY_S = 10;

/** Captura del momento exacto en que el jugador pulsa «Reportar bug». */
export type BugCapture = { replay: Replay | null; screenshot: Blob | null; fps: number };

export type GameHandle = {
  capture(): Promise<BugCapture>;
  player: ReplayPlayer<unknown, unknown, Simulation<unknown, unknown>> | null;
};
