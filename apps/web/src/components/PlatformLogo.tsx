import { PLATFORMS, type Platform } from "../platforms";

type Props = { platform: Platform; size?: number; muted?: boolean };

/** Logo oficial de la plataforma, siempre en su color de marca (atenuado, nunca gris, si no está activo). */
export function PlatformLogo({ platform, size = 16, muted = false }: Props) {
  const { title, color, path } = PLATFORMS[platform];
  return (
    <svg
      role="img"
      aria-label={title}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill={color}
      style={{ flexShrink: 0, opacity: muted ? 0.45 : 1 }}
    >
      <title>{title}</title>
      <path d={path} />
    </svg>
  );
}

export function PlatformChip({ platform }: { platform: Platform }) {
  return (
    <span className="chip">
      <PlatformLogo platform={platform} size={14} />
      {PLATFORMS[platform].title}
    </span>
  );
}
