# Proveedores de acceso: crear las apps OAuth

Para que salgan los botones «Continuar con Google / GitHub / Microsoft / Discord / GitLab» hay que crear una app OAuth
**gratuita** en cada proveedor y pegar su id y su secreto en `infra/.env`. Sin eso, la página de acceso enseña solo
email y contraseña (ADR 0014).

## URL de retorno (exactas)

Keycloak recibe la vuelta de cada proveedor en `/auth/realms/gms/broker/<alias>/endpoint`:

| Proveedor | URL de retorno |
| --- | --- |
| Google | `http://localhost:8090/auth/realms/gms/broker/google/endpoint` |
| GitHub | `http://localhost:8090/auth/realms/gms/broker/github/endpoint` |
| Microsoft | `http://localhost:8090/auth/realms/gms/broker/microsoft/endpoint` |
| Discord | `http://localhost:8090/auth/realms/gms/broker/discord/endpoint` |
| GitLab | `http://localhost:8090/auth/realms/gms/broker/gitlab/endpoint` |

Copia la URL entera, sin barra al final. Cuando GMS tenga dominio (túnel de Cloudflare), **añade** una segunda URL a
cada app con `https://<tu-dominio>` en lugar de `http://localhost:8090`; no borres la de localhost.

## Google

1. Entra en <https://console.cloud.google.com/> y crea un proyecto («GMS»).
2. **Google Auth Platform → Branding**: nombre «GMS», tu email de soporte y tu email de contacto.
3. **Audience**: tipo **External**.
   - Mientras esté en «Testing», solo pueden entrar los «test users» que añadas.
   - Para abrirlo a todo el mundo, pulsa **Publish app**. Con los permisos básicos (email y perfil), Google no pide
     verificación.
4. **Clients → Create client**: tipo **Web application**.
   - **Authorized redirect URIs**: la de Google de la tabla.
   - «Authorized JavaScript origins» no hace falta.
5. Copia el **Client ID** y el **Client secret** en `GMS_IDP_GOOGLE_ID` y `GMS_IDP_GOOGLE_SECRET`.

## GitHub

1. <https://github.com/settings/developers> → **OAuth Apps → New OAuth App**.
2. Rellena:
   - Application name: `GMS`;
   - Homepage URL: `http://localhost:8090`;
   - **Authorization callback URL**: la de GitHub de la tabla.
3. **Register application**. Después, **Generate a new client secret**: se ve una sola vez.
4. Copia el **Client ID** y el secreto en `GMS_IDP_GITHUB_ID` y `GMS_IDP_GITHUB_SECRET`.

## Microsoft

1. Entra en <https://entra.microsoft.com/> con tu cuenta de Microsoft. Registrar apps es gratis.
2. **Applications → App registrations → New registration**:
   - Name: `GMS`;
   - Supported account types: **Accounts in any organizational directory and personal Microsoft accounts**. Así
     entran cuentas personales (Outlook, Xbox) y de empresa.
   - Redirect URI: plataforma **Web** y la URL de Microsoft de la tabla.
3. En **Overview**, copia el **Application (client) ID** en `GMS_IDP_MICROSOFT_ID`.
4. **Certificates & secrets → New client secret**. Ponle la caducidad más larga (24 meses).
5. Copia el campo **Value**, no el «Secret ID», en `GMS_IDP_MICROSOFT_SECRET`.
6. Apunta cuándo caduca el secreto: Microsoft no deja crear secretos eternos. Cuando caduque, crea uno nuevo y repite
   la sincronización.

## Discord

1. <https://discord.com/developers/applications> → **New Application** («GMS»).
2. Pestaña **OAuth2**:
   - copia el **Client ID**;
   - pulsa **Reset Secret** y copia el secreto;
   - en **Redirects**, añade la URL de Discord de la tabla y guarda.
3. Pega el id y el secreto en `GMS_IDP_DISCORD_ID` y `GMS_IDP_DISCORD_SECRET`.

## GitLab

1. <https://gitlab.com/-/user_settings/applications> → **Add new application**.
2. Rellena:
   - Name: `GMS`;
   - **Redirect URI**: la de GitLab de la tabla;
   - **Confidential**: marcado;
   - Scopes: **openid**, **profile** y **email**.
3. **Save application**. Copia el **Application ID** y el **Secret** en `GMS_IDP_GITLAB_ID` y `GMS_IDP_GITLAB_SECRET`.

## Activarlos

```sh
cd infra
docker compose up -d keycloak     # vuelve a crear el contenedor con las variables nuevas
docker compose exec keycloak sh /opt/keycloak/data/clients/sync.sh
```

En Git Bash, antepón `MSYS_NO_PATHCONV=1` al segundo comando: si no, Git Bash cambia la ruta `/opt/…` por una de
Windows.

`sync.sh` escribe «✓ Google activado» por cada proveedor con id y secreto, y «· … sin configurar» por los que faltan.
Si quitas las variables de uno y repites la sincronización, se desactiva y su botón desaparece.

## Probarlos

Prueba cada proveedor en <http://localhost:8090>:

1. **Cuenta nueva:** «Iniciar sesión» → el botón del proveedor. GMS crea la cuenta y sale tu foto en la barra
   (Microsoft no da foto: verás tus iniciales).
2. **Cuenta que ya existe:** con un proveedor cuyo email ya tiene cuenta de email y contraseña, Keycloak pregunta si
   quieres vincularlas.
   - Puedes demostrarlo con la contraseña.
   - También puedes hacerlo con el correo que llega a Mailpit (<http://localhost:8025>).
3. **Mi perfil → Cuentas para iniciar sesión:**
   - «Vincular» otro proveedor;
   - «Desvincular» uno. La última forma de entrar no se puede quitar.
