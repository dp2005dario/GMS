# Motor de assets: Node + glTF-Transform + meshoptimizer + sharp, con KTX-Software (ktx) para las texturas KTX2
# y FBX2glTF (dentro del paquete npm fbx2gltf; solo hay binario para x86_64).
FROM node:22-bookworm-slim AS base
ARG KTX_VERSION=4.4.2
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl; \
    case "$(dpkg --print-architecture)" in amd64) arch=x86_64 ;; arm64) arch=arm64 ;; *) exit 1 ;; esac; \
    url="https://github.com/KhronosGroup/KTX-Software/releases/download/v${KTX_VERSION}/KTX-Software-${KTX_VERSION}-Linux-${arch}.deb"; \
    curl -fsSL -o /tmp/ktx.deb "$url"; \
    echo "$(curl -fsSL "$url.sha1" | cut -c1-40)  /tmp/ktx.deb" | sha1sum -c -; \
    apt-get install -y --no-install-recommends /tmp/ktx.deb; \
    rm /tmp/ktx.deb; \
    apt-get purge -y curl; apt-get autoremove -y; rm -rf /var/lib/apt/lists/*; \
    ktx --version
WORKDIR /srv

# Para desarrollo y tests: docker build --target dev -t gms-worker-assets-dev .
FROM base AS dev
COPY package.json package-lock.json ./
RUN npm ci
COPY . .

FROM dev AS build
RUN npm run build && npm prune --omit=dev

FROM base
ENV NODE_ENV=production
COPY --from=build /srv/node_modules ./node_modules
COPY --from=build /srv/dist ./dist
COPY package.json ./
USER node
EXPOSE 8082
# Un modelo de 1 M de triángulos necesita unos 2 GB mientras se optimiza
CMD ["node", "--max-old-space-size=3072", "--enable-source-maps", "dist/server.js"]
