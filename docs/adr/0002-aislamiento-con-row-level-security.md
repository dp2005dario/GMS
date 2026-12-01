# ADR 0002 · Aislamiento entre estudios con Row Level Security

**Estado:** aceptada · **Fecha:** 2026-12-01

## Contexto
GMS es multi-estudio y abierto al registro. Una fuga de datos entre estudios (builds, configuración, bugs) sería el peor fallo posible, y un `WHERE studio_id = …` olvidado en una consulta basta para provocarla.

## Decisión
- Cada tabla con datos de un estudio lleva `studio_id` y una política de **Row Level Security** en PostgreSQL.
- La API se conecta con un rol limitado (`gms_app`) sujeto a esas políticas; el propietario de la base solo se usa para migraciones.
- En cada transacción la API fija `app.user_id` y `app.studio_id` con `set_config(..., true)`, que se borra al terminar la transacción.
- La crónica (`audit_log`) es de solo inserción para `gms_app` y cada entrada guarda el hash de la anterior.

## Consecuencias
- Aunque el código tenga un fallo, PostgreSQL no devuelve filas de otro estudio. Hay tests que lo comprueban consultando la base directamente.
- Las consultas que cruzan estudios (p. ej. «mis estudios») necesitan políticas específicas basadas en el usuario.
- Pequeño coste por evaluar la política en cada fila; irrelevante a esta escala.
