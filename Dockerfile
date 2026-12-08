# Build the app with Node, then serve dist/ with Caddy. Nothing runs per request,
# so the final image is just Caddy plus the built files.
# TLS is not handled here: the mameetus Caddy on the server terminates it for co-draft.eu
# and proxies to this container on the shared mameetus_default network.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build:app

FROM caddy:2-alpine
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv
EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
