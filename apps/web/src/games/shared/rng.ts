/** Generador aleatorio con semilla (mulberry32): rápido y reproducible. */
export type Rng = (() => number) & { state: number };

/** Su estado es un solo entero (`state`): se puede guardar en una instantánea y restaurar después. */
export function rng(seed: number): Rng {
  const next = (() => {
    next.state = (next.state + 0x6d2b79f5) >>> 0;
    let t = next.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }) as Rng;
  next.state = seed >>> 0;
  return next;
}
