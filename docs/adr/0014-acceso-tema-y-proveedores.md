# ADR 0014 · Acceso: tema propio de Keycloak, proveedores sociales y correo

**Estado:** aceptada · **Fecha:** 2026-12-04

## Contexto
Las páginas de acceso eran las de Keycloak tal cual: PatternFly, en inglés a medias (muchas frases de «usted» y 26
claves sin traducir) y sin la marca de GMS. La fase 6 pide que sean parte del producto:

- estilo de GMS, en español;
- entrar con Google, GitHub, Microsoft, Discord o GitLab, con su logo oficial;
- vincular varias cuentas a la misma persona;
- recuperar la contraseña y confirmar el email.

Condiciones de siempre: **todo gratis**, **registro abierto** y sin secretos en git.

## Decisión
1. **Tema en FreeMarker + CSS, heredando de `base`** (`infra/keycloak/themes/gms`, montado en el contenedor).
   - Solo se reescriben la plantilla común (`template.ftl`), el inicio de sesión y el registro. Las demás páginas
     (recuperar, confirmar el email, vincular, errores, caducada, borrar la cuenta…) son las de `base` con las clases
     de GMS en `theme.properties`. Así una versión nueva de Keycloak trae sus arreglos sin que tengamos que copiarlos.
   - Inter viaja dentro del tema (`resources/fonts`, licencia OFL): no se pide nada a Google Fonts.
   - Logos de proveedor en SVG dentro de la página.
   - Descartado **Keycloakify** (React compilado a tema): añade una cadena de compilación y un JAR que mantener para
     cuatro páginas que se resuelven con plantillas.
   - Descartado `keycloak.v2` (PatternFly 5): pelear contra su CSS cuesta más que escribir el nuestro.
2. **Textos revisados enteros.** `messages_es.properties` traduce las 460 claves de acceso y las 59 de correo:
   siempre de «tú» y en español de España. `infra/keycloak/comprobar_tema.py` lo comprueba en la CI contra el JAR de
   temas de la versión de Keycloak del compose: si una versión nueva trae claves nuevas, la CI falla.
3. **Proveedores.**
   - Google, GitHub y Microsoft: los de serie de Keycloak.
   - **Discord y GitLab: el proveedor «OpenID Connect» genérico.**
     - Discord publica su configuración OIDC (`https://discord.com/.well-known/openid-configuration`).
     - La extensión comunitaria `keycloak-discord` no se publica desde noviembre de 2024 (v0.6.1, Keycloak 26.0.5) y
       habría que vigilar cada actualización de Keycloak.
     - El proveedor GitLab de serie no admite el importador de atributos, así que no podría traer la foto.
   - Todos con PKCE donde el proveedor lo admite.
   - `trustEmail` en todos salvo Discord: un email de Discord puede estar sin verificar, así que se confirma por correo.
4. **Secretos fuera de git y fuera del realm de ejemplo.** Los client secrets van en `infra/.env` (`GMS_IDP_*`).
   `sync.sh` crea o actualiza cada proveedor si tiene id y secreto, y lo **desactiva** si no. Un proveedor desactivado
   no sale en la página de acceso.
5. **Foto de perfil:** el atributo `picture` se declara en el perfil de usuario (solo lo escribe la administración).
   Cada proveedor lo rellena en cada inicio de sesión (mapper `foto`, modo FORCE):
   - Google: `picture`;
   - GitHub: `avatar_url`;
   - Discord y GitLab: el claim `picture`;
   - Microsoft no da una URL de foto (Graph la sirve como binario): esas cuentas usan la foto subida o sus iniciales.
   El scope `profile` ya pasa `picture` al token, y la API la copia con sus reglas de la 6.1.
6. **Vincular cuentas.**
   - Primer inicio con un proveedor cuyo email ya existe: flujo `first broker login` de serie. Pide confirmar y
     demostrar que la cuenta es tuya, con la contraseña o con un enlace por correo.
   - En «Mi perfil», la web usa la API de cuenta de Keycloak (`/account/linked-accounts`). El token ya trae la
     audiencia `account` y `manage-account-links`.
   - Para vincular, la web usa el enlace firmado de Keycloak (`/broker/<proveedor>/link`, con
     `sha256(nonce + sesión + cliente + proveedor)`).
   - No se deja quitar la última forma de entrar.
7. **Correo:** `verifyEmail` y `resetPasswordAllowed` activados.
   - En local, **Mailpit** recoge los correos (`http://localhost:8025`, solo desde el PC): nada sale a Internet.
   - En producción, cualquier SMTP gratuito por variables `GMS_SMTP_*`.
   - Las plantillas son de tablas con estilos en línea, sin imágenes externas.

## Consecuencias
- Los inicios de sesión sociales solo funcionan cuando Darío crea las apps OAuth: pasos y URL de retorno en
  `docs/operaciones/proveedores-de-acceso.md`. Hasta entonces la página enseña solo email y contraseña.
- Las cuentas creadas antes de este cambio con el email sin confirmar tendrán que confirmarlo la próxima vez que entren
  (llega a Mailpit en local).
- Steam (OpenID 2.0) sigue siendo un extra del bloque 6.24: necesita un proveedor propio en Java.
- Si Discord cambiara su OIDC, la alternativa es la extensión `keycloak-discord` (Apache 2.0), con su propio ADR.
