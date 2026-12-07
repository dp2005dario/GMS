#!/usr/bin/env bash
# Pasa las capas renderizadas del edificio (render/salida/edificio) a la web (apps/web/public/escenas/edificio),
# con ffmpeg en Docker (linuxserver/ffmpeg: SVT-AV1, x264 y libwebp). ADR 0017.
#
#   bash render/edificio/publicar.sh [render/salida/edificio]
#   SOLO_IMAGENES=1 bash render/edificio/publicar.sh   # sin los vídeos (para probar mientras se renderizan)
#
# En git van las piezas pequeñas (anclas, máscara, póster y cabina). Los vídeos van a la Release `escenas-v1` y los
# baja `scripts/escenas.sh`.
set -euo pipefail
cd "$(dirname "$0")/../.."
ORIGEN="${1:-render/salida/edificio}"
DESTINO="apps/web/public/escenas/edificio"
IMAGEN="linuxserver/ffmpeg:latest"
mkdir -p "$DESTINO/ascensor"

ff() { MSYS_NO_PATHCONV=1 docker run --rm -v "$PWD:/w" -w /w "$IMAGEN" -hide_banner -loglevel error -y "$@"; }

cp "$ORIGEN/anclas.json" "$DESTINO/anclas.json"
cp "$ORIGEN/mascara.png" "$DESTINO/mascara.png"
ff -i "$ORIGEN/poster.png" -c:v libwebp -quality 88 "$DESTINO/poster.webp"
for f in "$ORIGEN"/ascensor/*.png; do
  ff -i "$f" -c:v libwebp -quality 90 -pix_fmt yuva420p "$DESTINO/ascensor/$(basename "${f%.png}").webp"
done

# Vídeo en bucle: AV1 en WebM (principal) y H.264 en MP4 (respaldo). Sin audio, con el índice al principio.
video() {
  local entrada="$1" salida="$2" calidad_av1="$3" calidad_264="$4"
  ff -framerate 24 -i "$entrada/%04d.png" -c:v libsvtav1 -preset 5 -crf "$calidad_av1" -g 48 -pix_fmt yuv420p10le \
    -svtav1-params tune=0 -an "$salida.webm"
  ff -framerate 24 -i "$entrada/%04d.png" -c:v libx264 -preset slow -crf "$calidad_264" -g 48 -pix_fmt yuv420p \
    -profile:v high -movflags +faststart -an "$salida.mp4"
}
if [ -n "${SOLO_IMAGENES:-}" ]; then du -sh "$DESTINO"; exit 0; fi
video "$ORIGEN/video" "$DESTINO/edificio" 30 21
for d in "$ORIGEN"/planos/*/; do
  i="$(basename "$d")"
  [ -f "$d/0001.png" ] || continue
  video "$d" "$DESTINO/plano-$i" 32 22
  ff -i "$d/0001.png" -c:v libwebp -quality 85 "$DESTINO/plano-$i.webp"
done
# Manifiesto de la Release (scripts/escenas.sh comprueba cada descarga con su sha256): se conservan las líneas de
# las otras escenas (el museo) y se rehacen las del edificio. En Windows sha256sum marca la ruta con «*».
manifiesto="scripts/escenas.sha256"
{
  grep -v "escenas/edificio/" "$manifiesto"
  for f in "$DESTINO"/*.webm "$DESTINO"/*.mp4; do sha256sum "$f" | sed 's/ \*/  /'; done
} > "$manifiesto.nuevo"
mv "$manifiesto.nuevo" "$manifiesto"
du -sh "$DESTINO" "$DESTINO"/*.webm "$DESTINO"/*.mp4 2>/dev/null || true
