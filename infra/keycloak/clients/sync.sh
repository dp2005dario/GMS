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
