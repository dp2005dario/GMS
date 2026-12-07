// Iconos de la pantalla 7 (mismo trazo que components/Icons.tsx) y el logo oficial de Blender (Simple Icons, CC0).
import type { AssetGroup } from "../../assets";
import type { LightPreset } from "../../museo";

const base = (size: number) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
});

const GROUP_PATHS: Record<AssetGroup, string[]> = {
  models: ["M12 3 4 7.5v9L12 21l8-4.5v-9L12 3z", "M4 7.5 12 12l8-4.5M12 12v9"],
  texture: ["M4 4h16v16H4z", "M4 12h16M12 4v16", "M4 4l8 8M12 12l8 8"],
  animation: ["M6 4v16l13-8z"],
  audio: ["M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2"],
  ui: ["M4 5h16v14H4z", "M4 9h16", "M8 13h4M8 16h7"],
};

export const GroupIcon = ({ group, size = 15 }: { group: AssetGroup; size?: number }) => (
  <svg {...base(size)}>
    {GROUP_PATHS[group].map((d) => (
      <path key={d} d={d} />
    ))}
  </svg>
);

const LIGHT_PATHS: Record<LightPreset, string[]> = {
  estudio: ["M9 18h6M10 21h4", "M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"],
  mazmorra: ["M12 3c2 3-2 4 0 7 1.5-1 2-2.5 1.5-4 3 2 4.5 5 3 8.5A5 5 0 0 1 7 13c0-2 1-3.5 2-4.5 0 2 1 3 2 3.5-1-3 0-6 1-9z", "M8 21h8"],
  exterior: ["M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z", "M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"],
  combate: ["M4 20 14 10M14 4l6 6-3 1-4-4zM20 20 10 10M10 4 4 10l3 1 4-4z"],
};

export const LightIcon = ({ preset, size = 15 }: { preset: LightPreset; size?: number }) => (
  <svg {...base(size)}>
    {LIGHT_PATHS[preset].map((d) => (
      <path key={d} d={d} />
    ))}
  </svg>
);

const STAGE_PATHS: Record<string, string[]> = {
  ruler: ["M12 2.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", "M9 9h6l-1 6h-1l-.5 6.5h-1L11 15h-1z", "M19 3v18M17.5 3h3M17.5 21h3"],
  measure: ["M4 20 20 4", "M5.5 14.5l2 2M9 11l2 2M12.5 7.5l2 2", "M3 18l3 3M18 3l3 3"],
  xray: ["M12 3 4 7.5v9L12 21l8-4.5v-9z", "M12 8v8M9 12h6", "M8 6l.01 0M16 18l.01 0"],
  mesh: ["M4 4h16v16H4z", "M4 12h16M12 4v16M4 4l16 16M20 4 4 20"],
  tour: ["M3 12a9 9 0 1 0 3-6.7", "M3 4v4h4", "M12 8v4l3 2"],
  vr: ["M3 8h18v8h-6l-1.5-2h-3L9 16H3z", "M7 12h.01M17 12h.01"],
  flat: ["M4 5h16v14H4z", "M4 15l5-5 4 4 3-3 4 4"],
  sheet: ["M7 3h7l5 5v13H7z", "M14 3v5h5", "M10 13h6M10 17h6"],
  dep: ["M6 4h4v4H6zM14 16h4v4h-4z", "M8 8v4a2 2 0 0 0 2 2h4a2 2 0 0 1 2 2"],
  Concepto: ["M9 18h6M10 21h4", "M12 3a6 6 0 0 0-3.5 10.9V16h7v-2.1A6 6 0 0 0 12 3z"],
  Modelado: ["M12 3 4 7.5v9L12 21l8-4.5v-9z", "M4 7.5 12 12l8-4.5M12 12v9"],
  Texturas: ["M12 3a9 9 0 1 0 0 18c1 0 1.5-.7 1.5-1.5 0-1.2-1-1.5-1-2.5s.8-1.5 2-1.5H17a4 4 0 0 0 4-4c0-4.4-4-8.5-9-8.5z", "M7.5 11h.01M10 7h.01M15 7.5h.01"],
  Animación: ["M12 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", "M9 21l2-6-2-3 1-4h4l1 4-2 3 2 6", "M7 11l3-3M17 11l-3-3"],
  Motor: ["M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", "M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"],
};

export const StageIcon = ({ name, size = 16 }: { name: string; size?: number }) => (
  <svg {...base(size)}>
    {(STAGE_PATHS[name] ?? STAGE_PATHS.Concepto).map((d) => (
      <path key={d} d={d} />
    ))}
  </svg>
);

const BLENDER =
  "M12.51 13.214c.046-.8.438-1.506 1.03-2.006a3.424 3.424 0 0 1 2.212-.79c.85 0 1.631.3 2.211.79.592.5.983 1.206 1.028 2.005.045.823-.285 1.586-.865 2.153a3.389 3.389 0 0 1-2.374.938 3.393 3.393 0 0 1-2.376-.938c-.58-.567-.91-1.33-.865-2.152M7.35 14.831c.006.314.106.922.256 1.398a7.372 7.372 0 0 0 1.593 2.757 8.227 8.227 0 0 0 2.787 2.001 8.947 8.947 0 0 0 3.66.76 8.964 8.964 0 0 0 3.657-.772 8.285 8.285 0 0 0 2.785-2.01 7.428 7.428 0 0 0 1.592-2.762 6.964 6.964 0 0 0 .25-3.074 7.123 7.123 0 0 0-1.016-2.779 7.764 7.764 0 0 0-1.852-2.043h.002L13.566 2.55l-.02-.015c-.492-.378-1.319-.376-1.86.002-.547.382-.609 1.015-.123 1.415l-.001.001 3.126 2.543-9.53.01h-.013c-.788.001-1.545.518-1.695 1.172-.154.665.38 1.217 1.2 1.22V8.9l4.83-.01-8.62 6.617-.034.025c-.813.622-1.075 1.658-.563 2.313.52.667 1.625.668 2.447.004L7.414 14s-.069.52-.063.831zm12.09 1.741c-.97.988-2.326 1.548-3.795 1.55-1.47.004-2.827-.552-3.797-1.538a4.51 4.51 0 0 1-1.036-1.622 4.282 4.282 0 0 1 .282-3.519 4.702 4.702 0 0 1 1.153-1.371c.942-.768 2.141-1.183 3.396-1.185 1.256-.002 2.455.41 3.398 1.175.48.391.87.854 1.152 1.367a4.28 4.28 0 0 1 .522 1.706 4.236 4.236 0 0 1-.239 1.811 4.54 4.54 0 0 1-1.035 1.626";

/** Logo oficial de Blender en su naranja (#E87D0D), para «Subido desde Blender». */
export const BlenderLogo = ({ size = 24 }: { size?: number }) => (
  <svg role="img" aria-label="Blender" viewBox="0 0 24 24" width={size} height={size} fill="#E87D0D" style={{ flexShrink: 0 }}>
    <title>Blender</title>
    <path d={BLENDER} />
  </svg>
);
