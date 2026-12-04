#!/bin/sh
# Crea o actualiza en el realm "gms" los clientes definidos en esta carpeta y algunos ajustes del realm.
# El realm solo se importa la primera vez; esto aplica clientes nuevos sin borrar cuentas.
# Uso: docker compose exec keycloak sh /opt/keycloak/data/clients/sync.sh
set -e
KCADM=/opt/keycloak/bin/kcadm.sh
$KCADM config credentials --server http://localhost:8080/auth --realm master \
  --user "$KC_BOOTSTRAP_ADMIN_USERNAME" --password "$KC_BOOTSTRAP_ADMIN_PASSWORD" >/dev/null
for file in /opt/keycloak/data/clients/*.json; do
  client_id=$(basename "$file" .json)
  existing=$($KCADM get clients -r gms -q clientId="$client_id" --fields id --format csv --noquotes)
  if [ -n "$existing" ]; then
    $KCADM update "clients/$existing" -r gms -f "$file"
    echo "✓ Cliente $client_id actualizado"
  else
    $KCADM create clients -r gms -f "$file" >/dev/null
    echo "✓ Cliente $client_id creado"
  fi
done

# «Borrar mi cuenta» (fase 6.1): la acción delete_account de Keycloak activada y su rol en los roles por defecto.
# La web, tras borrar la cuenta en GMS, abre esa acción para que Keycloak borre también el inicio de sesión.
$KCADM update authentication/required-actions/delete_account -r gms -s enabled=true
$KCADM add-roles -r gms --rname default-roles-gms --cclientid account --rolename delete-account
echo "✓ «Borrar mi cuenta» activado"

# Enlace «Volver a la aplicación» en las páginas finales de Keycloak (por ejemplo, tras borrar la cuenta)
web=$($KCADM get clients -r gms -q clientId=gms-web --fields id --format csv --noquotes)
$KCADM update "clients/$web" -r gms -s baseUrl=http://localhost:8090/
echo "✓ Enlace de vuelta a GMS"

# ---------- Fase 6.2: tema de GMS, correo y proveedores de acceso (ADR 0014) ----------

# Tema de acceso y de correo, recuperar la contraseña y confirmar el email al registrarse.
$KCADM update realms/gms \
  -s loginTheme=gms -s emailTheme=gms \
  -s resetPasswordAllowed=true -s verifyEmail=true \
  -s "smtpServer.host=${GMS_SMTP_HOST:-mail}" -s "smtpServer.port=${GMS_SMTP_PORT:-1025}" \
  -s "smtpServer.from=${GMS_SMTP_FROM:-no-responder@gms.local}" -s "smtpServer.fromDisplayName=GMS" \
  -s "smtpServer.starttls=${GMS_SMTP_STARTTLS:-false}" -s "smtpServer.ssl=false" \
  -s "smtpServer.auth=$([ -n "$GMS_SMTP_USER" ] && echo true || echo false)" \
  -s "smtpServer.user=${GMS_SMTP_USER:-}" -s "smtpServer.password=${GMS_SMTP_PASSWORD:-}"
echo "✓ Tema GMS, correo (${GMS_SMTP_HOST:-mail}) y recuperar contraseña"

# Perfil de usuario: el atributo «picture» (solo lo escriben los proveedores; el scope «profile» ya lo pasa al token
# como claim «picture», que es lo que lee la API en app/avatars.py).
$KCADM update users/profile -r gms -f /opt/keycloak/data/clients/realm/perfil-usuario.json >/dev/null
echo "✓ Perfil de usuario con la foto"

# idp ALIAS PROVEEDOR NOMBRE ORDEN ID SECRETO [ -s clave=valor … ]
# Con id y secreto, crea o actualiza el proveedor activado. Sin ellos, si existe, lo desactiva: el botón desaparece.
idp() {
  alias=$1; provider=$2; name=$3; order=$4; id=$5; secret=$6; shift 6
  exists=$($KCADM get "identity-provider/instances/$alias" -r gms --fields alias --format csv --noquotes 2>/dev/null || true)
  if [ -z "$id" ] || [ -z "$secret" ]; then
    if [ -n "$exists" ]; then
      $KCADM update "identity-provider/instances/$alias" -r gms -s enabled=false
      echo "· $name desactivado (faltan GMS_IDP_* en infra/.env)"
    else
      echo "· $name sin configurar (faltan GMS_IDP_* en infra/.env)"
    fi
    return 0
  fi
  set -- -s enabled=true -s "displayName=$name" -s trustEmail=true -s storeToken=false \
    -s "firstBrokerLoginFlowAlias=first broker login" -s "config.guiOrder=$order" -s config.syncMode=IMPORT \
    -s "config.clientId=$id" -s "config.clientSecret=$secret" "$@"
  if [ -n "$exists" ]; then
    $KCADM update "identity-provider/instances/$alias" -r gms "$@"
  else
    $KCADM create identity-provider/instances -r gms -s "alias=$alias" -s "providerId=$provider" "$@" >/dev/null
  fi
  echo "✓ $name activado"
}

# foto ALIAS TIPO: importa la foto del proveedor al atributo «picture» en cada inicio de sesión.
# Los de serie (Google, GitHub) leen un campo del JSON del perfil; los OIDC genéricos, el claim «picture».
foto() {
  alias=$1; type=$2; field=$3
  $KCADM get "identity-provider/instances/$alias" -r gms --fields alias >/dev/null 2>&1 || return 0
  ids=$($KCADM get "identity-provider/instances/$alias/mappers" -r gms --fields id,name --format csv --noquotes | grep ',foto$' | cut -d, -f1 || true)
  for mid in $ids; do $KCADM delete "identity-provider/instances/$alias/mappers/$mid" -r gms; done
  if [ "$type" = oidc-user-attribute-idp-mapper ]; then
    set -- -s "config.claim=$field" -s 'config."user.attribute"=picture'
  else
    set -- -s "config.jsonField=$field" -s config.userAttribute=picture
  fi
  $KCADM create "identity-provider/instances/$alias/mappers" -r gms -s name=foto -s "identityProviderAlias=$alias" \
    -s "identityProviderMapper=$type" -s config.syncMode=FORCE "$@" >/dev/null
}

idp google google Google 1 "$GMS_IDP_GOOGLE_ID" "$GMS_IDP_GOOGLE_SECRET" -s "config.defaultScope=openid profile email"
idp github github GitHub 2 "$GMS_IDP_GITHUB_ID" "$GMS_IDP_GITHUB_SECRET" -s "config.defaultScope=read:user user:email"
idp microsoft microsoft Microsoft 3 "$GMS_IDP_MICROSOFT_ID" "$GMS_IDP_MICROSOFT_SECRET" \
  -s "config.defaultScope=openid profile email User.Read"
# Discord y GitLab con el proveedor OpenID Connect genérico: Discord no viene de serie y el de GitLab no deja importar
# la foto. Los dos publican su configuración OIDC (/.well-known/openid-configuration).
idp discord oidc Discord 4 "$GMS_IDP_DISCORD_ID" "$GMS_IDP_DISCORD_SECRET" \
  -s config.issuer=https://discord.com \
  -s config.authorizationUrl=https://discord.com/oauth2/authorize \
  -s config.tokenUrl=https://discord.com/api/oauth2/token \
  -s config.userInfoUrl=https://discord.com/api/oauth2/userinfo \
  -s config.jwksUrl=https://discord.com/api/oauth2/keys -s config.useJwksUrl=true -s config.validateSignature=true \
  -s "config.defaultScope=openid identify email" -s config.clientAuthMethod=client_secret_post \
  -s config.pkceEnabled=true -s config.pkceMethod=S256 -s trustEmail=false
idp gitlab oidc GitLab 5 "$GMS_IDP_GITLAB_ID" "$GMS_IDP_GITLAB_SECRET" \
  -s config.issuer=https://gitlab.com \
  -s config.authorizationUrl=https://gitlab.com/oauth/authorize \
  -s config.tokenUrl=https://gitlab.com/oauth/token \
  -s config.userInfoUrl=https://gitlab.com/oauth/userinfo \
  -s config.jwksUrl=https://gitlab.com/oauth/discovery/keys -s config.useJwksUrl=true -s config.validateSignature=true \
  -s "config.defaultScope=openid profile email" -s config.clientAuthMethod=client_secret_post \
  -s config.pkceEnabled=true -s config.pkceMethod=S256

foto google google-user-attribute-mapper picture
foto github github-user-attribute-mapper avatar_url
foto discord oidc-user-attribute-idp-mapper picture
foto gitlab oidc-user-attribute-idp-mapper picture
echo "✓ Fotos de perfil de los proveedores"
