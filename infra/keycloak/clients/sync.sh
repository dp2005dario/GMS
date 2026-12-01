#!/bin/sh
# Crea o actualiza en el realm "gms" los clientes definidos en esta carpeta.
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
