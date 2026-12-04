import { useState } from "react";

import { initials } from "../format";
import { personColor } from "../shell";

/**
 * Una persona en toda la app: su foto de perfil (copia de 256 px que sirve la API) o, sin foto o si no carga,
 * sus iniciales sobre su color de persona (nunca un color de estado).
 */
export function Avatar({ name, photo, size = 34 }: { name: string; photo?: string | null; size?: number }) {
  const [broken, setBroken] = useState<string | null>(null);
  const style = { width: size, height: size, fontSize: Math.round(size * 0.38) };
  if (photo && broken !== photo) {
    return <img className="avatar" src={photo} alt="" style={style} loading="lazy" onError={() => setBroken(photo)} />;
  }
  return (
    <span className="avatar" style={{ ...style, background: personColor(name) }} aria-hidden>
      {initials(name)}
    </span>
  );
}
