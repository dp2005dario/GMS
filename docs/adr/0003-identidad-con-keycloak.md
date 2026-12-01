# ADR 0003 · Identidad con Keycloak (OpenID Connect)

**Estado:** aceptada · **Fecha:** 2026-12-01

## Contexto
GMS está abierto al registro público y la autenticación es la parte donde un error propio sale más caro: contraseñas, bloqueo por fuerza bruta, sesiones, recuperación de cuentas y, más adelante, inicio de sesión con GitHub.

## Decisión
- **Keycloak** gestiona cuentas y sesiones; GMS no guarda contraseñas.
- La web usa el flujo *Authorization Code* con **PKCE** (cliente público `gms-web`, sin secretos en el navegador).
- Los tokens llevan la audiencia `gms-api`; la API verifica firma RS256 con las claves públicas de Keycloak (cacheadas una hora), emisor, audiencia y caducidad.
- La API mantiene una tabla `users` propia enlazada por el `sub` del token, para relacionar personas con estudios, crónica y permisos.
- El realm se versiona en `infra/keycloak/gms-realm.json` y se importa al arrancar.

## Consecuencias
- Registro, contraseñas y protección contra fuerza bruta sin escribir código de seguridad propio.
- Añadir GitHub o Google como proveedor es configuración, no código.
- Los tests no necesitan Keycloak: firman sus propios tokens y prueban también los rechazos (firma ajena, caducado, otra audiencia, otro emisor).
