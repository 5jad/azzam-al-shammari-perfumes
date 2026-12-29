FROM node:22-slim AS build
WORKDIR /src/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY store.json /src/
COPY frontend/ .
ARG VITE_META_PIXEL_ID
RUN npm run build

FROM caddy:2-alpine
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /src/frontend/dist /srv
