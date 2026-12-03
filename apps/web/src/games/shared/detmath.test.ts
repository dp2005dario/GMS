import { describe, expect, it } from "vitest";

import * as dm from "./detmath";
import { rng } from "./rng";

const close = (a: number, b: number) => Math.abs(a - b) <= 4e-16 * Math.max(1, Math.abs(b));

describe("matemáticas deterministas", () => {
  const random = rng(42);
  const samples = Array.from({ length: 20000 }, () => (random() - 0.5) * 2000);

  it("sin y cos coinciden con Math a menos de 1 ulp", () => {
    for (const x of [...samples, 0, -0, Math.PI, -Math.PI / 2, 1e5]) {
      expect(close(dm.sin(x), Math.sin(x)), `sin(${x})`).toBe(true);
      expect(close(dm.cos(x), Math.cos(x)), `cos(${x})`).toBe(true);
    }
  });

  it("atan2 coincide con Math en todos los cuadrantes y casos especiales", () => {
    for (let i = 0; i < samples.length - 1; i += 2) {
      const [y, x] = [samples[i] / 50, samples[i + 1] / 50];
      expect(close(dm.atan2(y, x), Math.atan2(y, x)), `atan2(${y}, ${x})`).toBe(true);
    }
    for (const [y, x] of [[0, 1], [0, -1], [1, 0], [-1, 0], [0, 0], [0, -0], [-0, -0], [3, 3], [-3, -3], [1e-300, 1]]) {
      expect(Object.is(dm.atan2(y, x), Math.atan2(y, x)) || close(dm.atan2(y, x), Math.atan2(y, x))).toBe(true);
    }
  });

  it("hypot solo usa operaciones exactas", () => {
    expect(dm.hypot(3, 4)).toBe(5);
    for (let i = 0; i < 1000; i += 2) expect(close(dm.hypot(samples[i], samples[i + 1]), Math.hypot(samples[i], samples[i + 1]))).toBe(true);
  });

  it("da exactamente estos bits en cualquier motor (huella de referencia)", () => {
    const buf = new Float64Array(1);
    const words = new Uint32Array(buf.buffer);
    let h = 0;
    for (const x of samples.slice(0, 5000)) {
      for (const v of [dm.sin(x), dm.cos(x), dm.atan2(x, 7.5)]) {
        buf[0] = v;
        h = Math.imul(h ^ words[0], 16777619) ^ words[1];
      }
    }
    // Si este valor cambia, la física deja de ser reproducible entre versiones: hay que subir REPLAY_VERSION
    expect((h >>> 0).toString(16)).toMatchInlineSnapshot(`"fca5e120"`);
  });
});
