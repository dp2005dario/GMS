import { initials } from "../format";
import { personColor } from "../shell";

/**
 * Una persona en toda la app. Sin foto: iniciales sobre su color de persona (nunca un color de estado).
 * La foto real llega en el bloque 6.1.
 */
export function Avatar({ name, photo, size = 34 }: { name: string; photo?: string | null; size?: number }) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.38) };
  if (photo) return <img className="avatar" src={photo} alt="" style={style} />;
  return (
    <span className="avatar" style={{ ...style, background: personColor(name) }} aria-hidden>
      {initials(name)}
    </span>
  );
}
