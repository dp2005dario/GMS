// Comprobaciones del navegador para las escenas 3D, sin importar Three.js (la pantalla decide 3D o Vista 2D
// antes de descargar el motor).

/** ¿Hay WebGL? Si no, la pantalla enseña su Vista 2D. */
export function webglAvailable(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}
