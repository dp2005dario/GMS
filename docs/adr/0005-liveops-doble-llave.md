# ADR 0005 · LiveOps: versiones inmutables, corredor seguro y doble llave

**Estado:** aceptada · **Fecha:** 2026-12-01

## Contexto
Cambiar valores de un juego en producción sin publicar una build es muy potente y muy peligroso: un cero de más en el daño de un jefe arruina la partida a todos los jugadores en segundos.

## Decisión
- Cada parámetro tiene **límites duros** (se rechaza lo que sale de ellos) y un **corredor seguro**.
- Dentro del corredor, el cambio se aplica al instante. Fuera de él, o en parámetros **críticos**, exige motivo y la aprobación de **otra persona** con rol de administrador (doble llave).
- La configuración es una cadena de **versiones inmutables**: cambiar crea la siguiente; revertir crea una nueva con los valores de una anterior. Una aprobación caduca si la configuración cambió después de proponerla.
- La base de datos garantiza una sola versión activa por entorno (índice único parcial).
- Los juegos leen con una **clave por entorno** (solo se guarda su hash) y ETag: si nada cambió, la respuesta es un 304 sin cuerpo. Si GMS no responde, el SDK conserva los últimos valores buenos.

## Consecuencias
- Historial completo y reversión en un clic; cada paso queda en la crónica encadenada.
- La doble llave añade fricción a propósito, solo donde el riesgo lo justifica.
- El sondeo cada 1,5–2 s es simple y aguanta bien con ETag; cuando haya dominio, la caché en Cloudflare Workers quitará esa carga del PC.
