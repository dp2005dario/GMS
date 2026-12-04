export function humanBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

export function relativeTime(iso: string, now: Date = new Date()): string {
  const seconds = Math.round((now.getTime() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return "ahora mismo";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.round(hours / 24);
  return days === 1 ? "ayer" : `hace ${days} días`;
}

/** Lo mismo hacia delante: «en 5 min», «en 3 h», «mañana», «en 7 días». */
export function timeUntil(iso: string, now: Date = new Date()): string {
  const seconds = Math.round((new Date(iso).getTime() - now.getTime()) / 1000);
  if (seconds <= 0) return relativeTime(iso, now);
  if (seconds < 60) return "en unos segundos";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `en ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `en ${hours} h`;
  const days = Math.round(hours / 24);
  return days === 1 ? "mañana" : `en ${days} días`;
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 1);
  return letters.toUpperCase();
}

/** Color estable por juego, dentro de la paleta de GMS (sin coral: ese es solo para problemas). */
export function gameHue(seed: string): [string, string] {
  const pairs: [string, string][] = [
    ["#8B7BFF", "#5CC8FF"],
    ["#5CC8FF", "#B7F36B"],
    ["#B7F36B", "#5CC8FF"],
    ["#8B7BFF", "#B7F36B"],
  ];
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return pairs[hash % pairs.length];
}
