# ADR 0001 · PC propio + Cloudflare en vez de un proveedor de nube

**Estado:** aceptada · **Fecha:** 2026-12-01

## Contexto
GMS debe ser gratuito para siempre, sin cobros recurrentes ni por uso, abierto al registro público y con una demo disponible para entrevistas. Una experiencia previa con Oracle Cloud (proyecto Ecliptа) mostró el riesgo de depender de capas gratuitas que pueden suspender la cuenta o cambiar condiciones.

## Decisión
- El núcleo (API, PostgreSQL, Redis, RustFS, Keycloak, workers) corre en Docker en un PC propio (Ryzen 5 7600, 32 GB).
- Cloudflare Tunnel lo publica sin abrir puertos del router; Cloudflare Pages y Workers sirven la web y una caché de configuración en el borde.
- Render + Neon alojan una instancia de solo demo para cuando el PC esté apagado.
- **Oracle Cloud queda excluido.**

## Consecuencias
- Coste cero y control total del hardware.
- La disponibilidad depende del PC: se mitiga con la caché en el borde (los juegos siguen funcionando) y la instancia de demo.
- Todo está en `docker-compose`, así que migrar a cualquier nube sería cuestión de horas.
