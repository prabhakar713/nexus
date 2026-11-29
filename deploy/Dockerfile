FROM node:24-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY src ./src
COPY data ./data
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV NEXUS_ENV=production
ENV NEXUS_HOST=0.0.0.0
ENV NEXUS_PORT=4310
RUN addgroup -S nexus && adduser -S nexus -G nexus
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/data ./data
RUN mkdir -p /var/lib/nexus && chown -R nexus:nexus /var/lib/nexus /app
USER nexus
EXPOSE 4310
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4310/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/cli/index.js", "serve", "--host", "0.0.0.0", "--port", "4310", "--auth-env", "NEXUS_AUTH_SECRET"]
