import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

import pkg from "./package.json";

const sdk = fileURLToPath(new URL("../../sdk/js/src/index.ts", import.meta.url));

/**
 * Transcodificador de Basis (KTX2) para el visor del museo de assets: KTX2Loader lo pide en /basis/ con sus nombres
 * originales, así que se sirve tal cual desde three (en desarrollo) y se copia a dist/basis/ (al compilar).
 */
function basisTranscoder(): Plugin {
  const dir = fileURLToPath(new URL("./node_modules/three/examples/jsm/libs/basis/", import.meta.url));
  const files = ["basis_transcoder.js", "basis_transcoder.wasm"];
  return {
    name: "gms-basis-transcoder",
    configureServer(server) {
      server.middlewares.use("/basis", (req, res, next) => {
        const file = (req.url ?? "").replace(/^\//, "").split("?")[0];
        if (!files.includes(file)) return next();
        res.setHeader("Content-Type", file.endsWith(".wasm") ? "application/wasm" : "text/javascript");
        res.end(readFileSync(dir + file));
      });
    },
    generateBundle() {
      for (const file of files) this.emitFile({ type: "asset", fileName: `basis/${file}`, source: readFileSync(dir + file) });
    },
  };
}

export default defineConfig({
  plugins: [react(), basisTranscoder()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  resolve: { alias: { "@gms/sdk": sdk } },
  server: {
    // En desarrollo, la API y Keycloak siguen detrás de Caddy (localhost:8090).
    proxy: { "/api": "http://localhost:8090", "/auth": "http://localhost:8090", "/ingest": "http://localhost:8090" },
    fs: { allow: ["../.."] },
  },
  test: { include: ["src/**/*.test.ts", "../../sdk/js/src/**/*.test.ts"] },
});
