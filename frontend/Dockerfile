# 第一階段：用 Node 打包前端
FROM node:24.24.0-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.js ./
COPY src ./src
COPY public ./public
# 大螢幕的獲勝畫面直接匯入手機投票頁的插畫程式
COPY live/art.js ./live/art.js
RUN npm run build

# 第二階段：用 nginx 提供靜態檔，並把 /api/ 反向代理到後端
FROM nginx:1.30.9-alpine
# 官方映像檔啟動時會用 envsubst 把 templates/*.template 轉成 conf.d/*.conf
ENV API_UPSTREAM=http://mock:8000
ENV DEMO_CONTROL_TOKEN=""
ENV NGINX_ENVSUBST_FILTER="^(API_UPSTREAM|DEMO_CONTROL_TOKEN)$"
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
