import { useEffect, useRef } from "react";

import { accessToken, renewDemo } from "./auth";
import { readStream } from "./sse";

export type { StudioEvent } from "./sse";
import type { StudioEvent } from "./sse";

/**
 * Escucha los eventos del estudio en tiempo real (Server-Sent Events).
 * Se usa fetch y no EventSource porque EventSource no permite enviar el token en la cabecera.
 * Si la conexión se corta, reintenta con espera creciente (1 s, 2 s, 4 s… hasta 30 s).
 */
export function useStudioEvents(studioId: string | undefined, onEvent: (event: StudioEvent) => void) {
  const handler = useRef(onEvent);
  handler.current = onEvent;

  useEffect(() => {
    if (!studioId) return;
    const controller = new AbortController();
    let delay = 1000;

    async function connect() {
      while (!controller.signal.aborted) {
        try {
          const token = await accessToken();
          const response = await fetch(`/api/v1/studios/${studioId}/events`, {
            headers: { Accept: "text/event-stream", Authorization: `Bearer ${token ?? ""}` },
            signal: controller.signal,
          });
          if (response.status === 401) await renewDemo(); // pase de demo de antes de reiniciar la API
          // Ya no es miembro (o su pase caducó): no tiene sentido reintentar
          if (response.status === 403 || response.status === 404) return;
          if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
          delay = 1000;
          await readStream(response.body, (event) => handler.current(event));
        } catch {
          if (controller.signal.aborted) return;
        }
        await new Promise((resolve) => setTimeout(resolve, delay));
        delay = Math.min(delay * 2, 30_000);
      }
    }

    connect();
    return () => controller.abort();
  }, [studioId]);
}
