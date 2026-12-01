/** Lo que recibe cada juego de demo: la configuración en vivo de GMS, la semilla y si es una vista previa. */
export type LiveGame<C> = { config: C; seed: number; preview: boolean };
