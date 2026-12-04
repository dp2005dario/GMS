// Iconos de interfaz dibujados a mano (trazo de 1.6 px, esquinas redondeadas).
type Props = { size?: number };
const base = (size: number) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
});

export const SearchIcon = ({ size = 16 }: Props) => (
  <svg {...base(size)}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
);
export const BellIcon = ({ size = 18 }: Props) => (
  <svg {...base(size)}>
    <path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8" />
    <path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" />
  </svg>
);
export const GearIcon = ({ size = 18 }: Props) => (
  <svg {...base(size)}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
  </svg>
);
export const PlusIcon = ({ size = 18 }: Props) => (
  <svg {...base(size)}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);
export const CopyIcon = ({ size = 14 }: Props) => (
  <svg {...base(size)}>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15V6a2 2 0 0 1 2-2h9" />
  </svg>
);
export const DownloadIcon = ({ size = 14 }: Props) => (
  <svg {...base(size)}>
    <path d="M12 4v11m-4-4 4 4 4-4M5 20h14" />
  </svg>
);
export const ChevronIcon = ({ size = 14 }: Props) => (
  <svg {...base(size)}>
    <path d="m6 9 6 6 6-6" />
  </svg>
);
export const PulseIcon = ({ size = 14 }: Props) => (
  <svg {...base(size)}>
    <path d="M3 12h4l2-5 4 10 2-5h6" />
  </svg>
);
export const MoreIcon = ({ size = 18 }: Props) => (
  <svg {...base(size)}>
    <circle cx="5" cy="12" r="1" />
    <circle cx="12" cy="12" r="1" />
    <circle cx="19" cy="12" r="1" />
  </svg>
);
export const TeamIcon = ({ size = 18 }: Props) => (
  <svg {...base(size)}>
    <circle cx="9" cy="8" r="3.2" />
    <path d="M3 19.5c.6-3.3 3-5 6-5s5.4 1.7 6 5" />
    <circle cx="17" cy="9" r="2.4" />
    <path d="M16.5 14.4c2.4.1 4 1.5 4.5 4.1" />
  </svg>
);

// ---------- Iconos de las pantallas (cabecera de cada pantalla, fase 6) ----------
export const LayersIcon = ({ size = 18 }: Props) => (
  <svg {...base(size)}>
    <path d="m12 3 9 5-9 5-9-5 9-5Z" />
    <path d="m3 12.5 9 5 9-5" />
    <path d="m3 16.5 9 5 9-5" />
  </svg>
);
export const RocketIcon = ({ size = 18 }: Props) => (
  <svg {...base(size)}>
    <path d="M5 15c-1.5 1.3-2 4-2 6 2 0 4.7-.5 6-2" />
    <path d="M9 18 6 15c1-4 4-11 15-12-1 11-8 14-12 15Z" />
    <circle cx="15" cy="9" r="1.8" />
  </svg>
);
export const GamepadIcon = ({ size = 18 }: Props) => (
  <svg {...base(size)}>
    <path d="M7 7h10a5 5 0 0 1 4.9 6l-.8 3.6a2.4 2.4 0 0 1-4.2 1L15.2 16H8.8l-1.7 1.6a2.4 2.4 0 0 1-4.2-1L2.1 13A5 5 0 0 1 7 7Z" />
    <path d="M7.5 10.5v3M6 12h3" />
    <circle cx="16" cy="11" r=".6" />
    <circle cx="17.5" cy="13" r=".6" />
  </svg>
);
export const AlertIcon = ({ size = 18 }: Props) => (
  <svg {...base(size)}>
    <path d="M10.3 3.9 2.4 17.6A2 2 0 0 0 4.1 20.6h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
    <path d="M12 9v4.5M12 17h.01" />
  </svg>
);
export const CityIcon = ({ size = 18 }: Props) => (
  <svg {...base(size)}>
    <path d="M3 21h18" />
    <path d="M5 21V9l5-3v15" />
    <path d="M10 21V4l6 3v14" />
    <path d="M16 21v-9l4 2v7" />
  </svg>
);
export const CubeIcon = ({ size = 18 }: Props) => (
  <svg {...base(size)}>
    <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" />
    <path d="m4 7.5 8 4.5 8-4.5M12 12v9" />
  </svg>
);

// ---------- Pantalla 9: personas y accesos ----------
export const PersonIcon = ({ size = 18 }: Props) => (
  <svg {...base(size)}>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 21a8 8 0 0 1 16 0" />
  </svg>
);
export const KeyIcon = ({ size = 18 }: Props) => (
  <svg {...base(size)}>
    <circle cx="7.5" cy="15.5" r="4.5" />
    <path d="m10.7 12.3 9.3-9.3M17 6l3 3M14.5 8.5l2 2" />
  </svg>
);
export const DocIcon = ({ size = 18 }: Props) => (
  <svg {...base(size)}>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
    <path d="M14 3v5h5M9 13h6M9 17h6" />
  </svg>
);
export const CloudIcon = ({ size = 18 }: Props) => (
  <svg {...base(size)}>
    <path d="M7 18a5 5 0 1 1 .9-9.9A6 6 0 0 1 19.5 10 4 4 0 0 1 18 18Z" />
  </svg>
);
export const ShieldIcon = ({ size = 18 }: Props) => (
  <svg {...base(size)}>
    <path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6Z" />
    <path d="m9 12 2 2 4-4" />
  </svg>
);
export const LockIcon = ({ size = 18, open = false }: Props & { open?: boolean }) => (
  <svg {...base(size)}>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d={open ? "M8 11V7a4 4 0 0 1 7.5-2" : "M8 11V7a4 4 0 0 1 8 0v4"} />
  </svg>
);
export const LinkIcon = ({ size = 18 }: Props) => (
  <svg {...base(size)}>
    <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
    <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
  </svg>
);
export const DatabaseIcon = ({ size = 18 }: Props) => (
  <svg {...base(size)}>
    <ellipse cx="12" cy="5" rx="8" ry="3" />
    <path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />
  </svg>
);
export const CheckIcon = ({ size = 16 }: Props) => (
  <svg {...base(size)}>
    <circle cx="12" cy="12" r="9" />
    <path d="m8 12 3 3 5-6" />
  </svg>
);
export const ClockIcon = ({ size = 16 }: Props) => (
  <svg {...base(size)}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </svg>
);
export const MailIcon = ({ size = 16 }: Props) => (
  <svg {...base(size)}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="m3 7 9 6 9-6" />
  </svg>
);
export const DoorIcon = ({ size = 16 }: Props) => (
  <svg {...base(size)}>
    <path d="M14 3H6v18h8M14 3l5 2v14l-5 2V3ZM11 12h.01" />
  </svg>
);
