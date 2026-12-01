# ADR 0004 · Eventos internos con outbox y Redis Streams

**Estado:** aceptada · **Fecha:** 2026-12-01

## Contexto
Muchas partes de GMS reaccionan a lo que pasa: la web debe ver una build nueva al instante, el canary debe vigilar cada despliegue, la IA analiza fallos. Publicar en Redis justo después de guardar en PostgreSQL tiene un hueco: si el proceso cae entre ambos pasos, el evento se pierde (o se publica algo que nunca llegó a guardarse).

## Decisión
- Cada acción que entra en la crónica escribe también una fila en `outbox` **dentro de la misma transacción**.
- Un publicador lee la outbox con `FOR UPDATE SKIP LOCKED` (admite varias réplicas sin duplicar), publica en el stream `gms:events` y marca los eventos como enviados.
- La web recibe los eventos de su estudio por Server-Sent Events; el filtro por estudio se hace en el servidor.
- El rol de la API solo puede insertar en `outbox`, no leerla: el publicador usa su propia conexión de sistema.

## Consecuencias
- Ningún evento se pierde por caídas de Redis: se publican cuando vuelve.
- Entrega «al menos una vez»: los consumidores deben tolerar duplicados.
- Redis Streams en vez de Kafka: el mismo modelo de grupos de consumidores con una fracción de memoria, suficiente para la escala de GMS.
