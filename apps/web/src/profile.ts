// Mi perfil (fase 6.1): comprobaciones y textos puros, probados con vitest (sin `window`).

import type { DeletionPlan } from "./api";

export const AVATAR_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;

/** Lo mismo que comprueba la API, antes de subir nada: así el error sale al momento. */
export function avatarFileError(file: { type: string; size: number }): string | null {
  if (!AVATAR_TYPES.includes(file.type)) return "Sube una imagen PNG, JPEG, WebP o GIF";
  if (file.size > AVATAR_MAX_BYTES) return "La imagen pesa más de 5 MB";
  return null;
}

/** De dónde sale la foto que se ve ahora. */
export function avatarSourceLabel(source: "provider" | "upload" | "none" | null): string {
  if (source === "provider") return "La de tu cuenta de inicio de sesión (Google, GitHub…)";
  if (source === "upload") return "Subida por ti";
  if (source === "none") return "Sin foto: se ven tus iniciales";
  return "Sin foto todavía: se ven tus iniciales";
}

const names = (list: { name: string }[]) => list.map((s) => `«${s.name}»`).join(", ");

/** Qué pasará al borrar la cuenta, en frases. `blocked`: no se puede hasta nombrar a otro propietario. */
export function deletionSummary(plan: DeletionPlan): { blocked: boolean; lines: string[] } {
  if (plan.blockers.length) {
    return {
      blocked: true,
      lines: [
        `Eres el último propietario de ${names(plan.blockers)}. Nombra antes a otro propietario desde Equipo: si no, ` +
          "su gente se quedaría sin nadie que lo administre.",
      ],
    };
  }
  const lines: string[] = [];
  if (plan.studios_deleted.length)
    lines.push(`Se borran ${names(plan.studios_deleted)} con todo su contenido: no queda nadie más en ellos.`);
  if (plan.studios_left.length) lines.push(`Sales de ${names(plan.studios_left)}; su contenido se queda para el equipo.`);
  lines.push("Se borran tu foto, tu email y tu nombre. En la crónica tus acciones pasan a «Cuenta borrada».");
  lines.push("Después se borra también tu cuenta de inicio de sesión. No se puede deshacer.");
  return { blocked: false, lines };
}
