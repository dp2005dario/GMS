#!/usr/bin/env sh
# Descarga los vídeos de las escenas (edificio de la pantalla 9, museo de la pantalla 7: renders de Blender, ADR 0017)
# y los HDRI de la iluminación del museo, que no se guardan en git.
#
#   sh scripts/escenas.sh             descarga los que falten y comprueba todos
#   sh scripts/escenas.sh --comprobar solo comprueba (sale con 1 si falta o no cuadra alguno)
#
# Están adjuntos a la Release «escenas-v1» de GitHub (gratis, sin límite de descargas).
# Si el repositorio es privado, exporta GITHUB_TOKEN con permiso de lectura.
# GMS_ESCENAS_URL cambia el origen (por ejemplo, otra Release o un servidor propio).
set -eu

raiz=$(cd "$(dirname "$0")/.." && pwd)
manifiesto="$raiz/scripts/escenas.sha256"
origen=${GMS_ESCENAS_URL:-https://github.com/dp2005dario/GMS/releases/download/escenas-v1}
solo_comprobar=false
[ "${1:-}" = "--comprobar" ] && solo_comprobar=true

if command -v sha256sum >/dev/null 2>&1; then
  hash_de() { sha256sum "$1" | cut -c1-64; }
else
  hash_de() { shasum -a 256 "$1" | cut -c1-64; }
fi

fallos=0
grep -v '^#' "$manifiesto" | while read -r esperado ruta; do
  [ -n "$ruta" ] || continue
  destino="$raiz/$ruta"
  nombre=$(basename "$ruta")
  if [ -f "$destino" ] && [ "$(hash_de "$destino")" = "$esperado" ]; then
    echo "✔ $nombre"
    continue
  fi
  if $solo_comprobar; then
    echo "✘ $nombre: falta o no cuadra su sha256"
    exit 1
  fi
  echo "↓ $nombre"
  mkdir -p "$(dirname "$destino")"
  temporal="$destino.descargando"
  # (dentro del bucle «set -e» no actúa: cada fallo se comprueba a mano)
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    set -- -H "Authorization: Bearer $GITHUB_TOKEN"
  else
    set --
  fi
  if ! curl -fL --retry 3 "$@" -o "$temporal" "$origen/$nombre"; then
    rm -f "$temporal"
    echo "✘ $nombre: no se pudo descargar de $origen" >&2
    exit 1
  fi
  obtenido=$(hash_de "$temporal")
  if [ "$obtenido" != "$esperado" ]; then
    rm -f "$temporal"
    echo "✘ $nombre: el sha256 no cuadra ($obtenido); no se guarda" >&2
    exit 1
  fi
  mv "$temporal" "$destino"
  echo "✔ $nombre"
done || fallos=1

if [ "$fallos" -ne 0 ]; then
  echo "Faltan vídeos del edificio. La pantalla 9 funciona igual con el póster fijo." >&2
  exit 1
fi
