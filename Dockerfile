FROM node:24-alpine
RUN apk add --no-cache docker-cli docker-cli-buildx git openssl
WORKDIR /app
ENV NODE_ENV=production HOMESTALL_DATA=/data NODE_OPTIONS=--disable-warning=ExperimentalWarning
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
VOLUME /data
EXPOSE 4700-4719
CMD ["node", "server.js"]
