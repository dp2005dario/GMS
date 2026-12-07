#!/usr/bin/env bash
# Pasa las capas renderizadas del museo (render/salida/museo) a la web (apps/web/public/escenas/museo), con ffmpeg
# en Docker (linuxserver/ffmpeg: SVT-AV1, x264 y libwebp), y copia los HDRI de «Ajustes de iluminación». ADR 0017.
#
#   bash render/museo/publicar.sh [render/salida/museo]
#   SOLO_IMAGENES=1 bash render/museo/publicar.sh   # sin el vídeo (para probar mientras se renderiza)
#
# En git van las piezas pequeñas (anclas, máscara y póster). El vídeo y los HDRI van a la Release `escenas-v1` y
# los baja `scripts/escenas.sh`.
set -euo pipefail
cd "$(dirname "$0")/../.."
ORIGEN="${1:-render/salida/museo}"
DESTINO="apps/web/public/escenas/museo"
HDRI="render/.cache/polyhaven/hdri"
IMAGEN="linuxserver/ffmpeg:latest"
mkdir -p "$DESTINO/luces"

ff() { MSYS_NO_PATHCONV=1 docker run --rm -v "$PWD:/w" -w /w "$IMAGEN" -hide_banner -loglevel error -y "$@"; }

cp "$ORIGEN/anclas.json" "$DESTINO/anclas.json"
cp "$ORIGEN/mascara.png" "$DESTINO/mascara.png"
ff -i "$ORIGEN/poster.png" -c:v libwebp -quality 88 "$DESTINO/poster.webp"
# Iluminación del asset del centro: Estudio · Mazmorra · Exterior día · Combate (Poly Haven, CC0)
cp "$HDRI/studio_small_08_1k.hdr" "$DESTINO/luces/estudio.hdr"
cp "$HDRI/castle_zavelstein_cellar_1k.hdr" "$DESTINO/luces/mazmorra.hdr"
cp "$HDRI/kloofendal_48d_partly_cloudy_puresky_1k.hdr" "$DESTINO/luces/exterior.hdr"
cp "$HDRI/industrial_sunset_02_puresky_1k.hdr" "$DESTINO/luces/combate.hdr"
if [ -n "${SOLO_IMAGENES:-}" ]; then du -sh "$DESTINO"; exit 0; fi

# Vídeo en bucle (8 s), sin la última fila (1125 px es impar y H.264 pide par; es suelo bajo las tarjetas): AV1 en WebM (principal) y H.264 en MP4 (respaldo). Sin audio, con el índice al principio.
ff -framerate 24 -i "$ORIGEN/video/%04d.png" -vf crop=iw:ih-1:0:0 -c:v libsvtav1 -preset 5 -crf 30 -g 48 -pix_fmt yuv420p10le \
  -svtav1-params tune=0 -an "$DESTINO/museo.webm"
ff -framerate 24 -i "$ORIGEN/video/%04d.png" -vf crop=iw:ih-1:0:0 -c:v libx264 -preset slow -crf 21 -g 48 -pix_fmt yuv420p \
  -profile:v high -movflags +faststart -an "$DESTINO/museo.mp4"

# Manifiesto de la Release: se conservan las líneas de las otras escenas y se rehacen las del museo
manifiesto="scripts/escenas.sha256"
{
  grep -v "escenas/museo/" "$manifiesto"
  for f in "$DESTINO"/*.webm "$DESTINO"/*.mp4 "$DESTINO"/luces/*.hdr; do sha256sum "$f" | sed 's/ \*/  /'; done
} > "$manifiesto.nuevo"
mv "$manifiesto.nuevo" "$manifiesto"
du -sh "$DESTINO" "$DESTINO"/*.webm "$DESTINO"/*.mp4 "$DESTINO"/luces/*.hdr 2>/dev/null || true
