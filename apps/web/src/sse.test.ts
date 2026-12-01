import { describe, expect, it } from "vitest";

import { readStream, type StudioEvent } from "./sse";

function streamOf(...chunks: string[]) {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      chunks.forEach((c) => controller.enqueue(encoder.encode(c)));
      controller.close();
    },
  });
}

describe("lectura de Server-Sent Events", () => {
  it("une eventos partidos entre trozos e ignora pings y comentarios", async () => {
    const event = { type: "build.uploaded", resource_type: "build", resource_id: "b1", payload: { number: 3 } };
    const text = `retry: 3000\n\n: ping\n\nevent: build.uploaded\ndata: ${JSON.stringify(event)}\n\n`;
    const received: StudioEvent[] = [];
    await readStream(streamOf(text.slice(0, 40), text.slice(40, 90), text.slice(90)), (e) => received.push(e));
    expect(received).toHaveLength(1);
    expect(received[0].payload).toEqual({ number: 3 });
  });
});
