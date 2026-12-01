import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import pkg from "./package.json";

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: {
    // En desarrollo, la API y Keycloak siguen detrás de Caddy (localhost:8090).
    proxy: { "/api": "http://localhost:8090", "/auth": "http://localhost:8090" },
  },
});
