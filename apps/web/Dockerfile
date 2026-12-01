# Compila la web (y el SDK que usa la arena) y la sirve como archivos estáticos.
# El contexto de construcción es la raíz del repositorio (ver infra/docker-compose.yml).
FROM node:22-alpine AS build
WORKDIR /repo/apps/web
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci
COPY sdk/js /repo/sdk/js
COPY apps/web ./
RUN npm run build

FROM caddy:2-alpine
COPY --from=build /repo/apps/web/dist /srv
# SPA: cualquier ruta desconocida devuelve index.html (el enrutado lo hace React).
RUN printf ':80 {\n\troot * /srv\n\tencode gzip\n\ttry_files {path} /index.html\n\tfile_server\n}\n' > /etc/caddy/Caddyfile
