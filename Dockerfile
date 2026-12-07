ARG NODE_BASE=node:22-alpine
ARG NGINX_BASE=nginx:1.28-alpine

FROM ${NODE_BASE} AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ARG VITE_BASE_PATH=/
ARG VITE_DATA_SOURCE=api
ARG VITE_API_URL=/backend
ARG VITE_MEDIA_BASE_URL=/media
ENV VITE_BASE_PATH=$VITE_BASE_PATH VITE_DATA_SOURCE=$VITE_DATA_SOURCE VITE_API_URL=$VITE_API_URL VITE_MEDIA_BASE_URL=$VITE_MEDIA_BASE_URL
RUN VITE_TENTH_BATCHES="$(node scripts/prepare-exterior-model.mjs public/models/prepared)" && \
    FOODMAP_COMPACT_MAP=1 VITE_TENTH_BATCHES="$VITE_TENTH_BATCHES" npm run build && \
    node scripts/precompress.mjs dist

FROM ${NODE_BASE} AS api
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY src/data/window-photo-keys.json ./src/data/window-photo-keys.json
COPY scripts ./scripts
COPY database ./database
COPY public/media/windows ./public/media/windows
RUN node scripts/prepare-window-photos.mjs
RUN mkdir -p /var/lib/foodmap/uploads && chown node:node /var/lib/foodmap/uploads
USER node
EXPOSE 8787
CMD ["node","server/index.mjs"]

FROM ${NGINX_BASE} AS web
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
# 在构建时确认镜像具备预压缩模块；api 名称在 Compose 网络内由 DNS 提供。
RUN nginx -V 2>&1 | grep -q -- --with-http_gzip_static_module
EXPOSE 80
