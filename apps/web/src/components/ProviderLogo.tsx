import { PROVIDER_LOGOS } from "../linkedAccounts";

/** Logo oficial de un proveedor de acceso (Google, GitHub, Microsoft, Discord, GitLab). Decorativo: va junto al nombre. */
export function ProviderLogo({ provider, size = 18 }: { provider: string; size?: number }) {
  const logo = PROVIDER_LOGOS[provider];
  if (!logo) return <span className="shell-provider-dot" aria-hidden="true" style={{ width: size, height: size }} />;
  return (
    <svg viewBox={logo.viewBox} width={size} height={size} aria-hidden="true" focusable="false" style={{ flexShrink: 0 }}>
      {logo.shapes.map((s) => (
        <path key={s.d.slice(0, 24)} fill={s.fill} d={s.d} />
      ))}
    </svg>
  );
}
