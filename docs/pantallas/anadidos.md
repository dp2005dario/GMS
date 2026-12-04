# Añadidos para la fase 6 (después de asentar las pantallas)

Peticiones de Darío del 4 dic 2026. Son parte de la fase 6 igual que las pantallas asentadas.

## 1 · Fotos de perfil reales en toda la app
- Al iniciar sesión con Google (u otro proveedor), se usa **su foto de perfil** (claim `picture` de OIDC,
  que Keycloak pasa al token) en todos los sitios donde aparece una persona: barra superior, equipo,
  edificio de la pantalla 9, cursores de colaboración, sala de guerra, crónica, comentarios, «Jorge está
  reproduciendo este bug», etc.
- El usuario puede cambiarla o subir otra en su perfil; si no hay foto, iniciales con color propio de persona
  (nunca colores de estado).
- Se guarda la URL o una copia en RustFS (tamaño pequeño); se borra al borrar la cuenta.

## 2 · Varias formas de iniciar sesión (todas gratis)
Keycloak como intermediario (identity brokering), con botones con su logo oficial en la pantalla de acceso
(tema de Keycloak en estilo GMS):
- **Google** · **GitHub** · **Microsoft** · **Discord** (muy usado en estudios de videojuegos) · **GitLab**.
- Además, email y contraseña.
- **Steam**: usa OpenID 2.0, que Keycloak no trae de serie; valorar como extra (proveedor propio).
- Apple y Epic quedan fuera: Apple exige cuenta de desarrollador de pago.
- Vincular varios proveedores a la misma cuenta (si el email coincide, se pide confirmar).

## 3 · Avatares de la demo con aspecto de personas reales
- Las personas de la demo (Noelia, Jorge, Marcos, Javier, Pablo, Sara, Lucía, Ana, Rafa…) y el usuario
  invitado de «Probar demo» tienen **fotos realistas como en las imágenes asentadas**.
- Deben ser **personas inventadas** (generadas con IA, p. ej. Gemini/ChatGPT, o un banco CC0), nunca fotos de
  gente real ni famosos. Coherentes en estilo (retrato, fondo oscuro, luz suave) y diversas.
- Se guardan en `apps/web/public/avatars/` con un `CREDITOS.md` que diga que son personas ficticias generadas.
- El invitado de la demo tiene su propio avatar (o elige uno de varios al entrar).
