import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

import pkg from "./package.json";

const sdk = fileURLToPath(new URL("../../sdk/js/src/index.ts", import.meta.url));

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  resolve: { alias: { "@gms/sdk": sdk } },
  server: {
    // En desarrollo, la API y Keycloak siguen detrás de Caddy (localhost:8090).
    proxy: { "/api": "http://localhost:8090", "/auth": "http://localhost:8090", "/ingest": "http://localhost:8090" },
    fs: { allow: ["../.."] },
  },
  test: { include: ["src/**/*.test.ts", "../../sdk/js/src/**/*.test.ts"] },
});
