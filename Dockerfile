FROM node:20-alpine

# Install build deps for Sharp + better-sqlite3
RUN apk add --no-cache python3 make g++ vips-dev

WORKDIR /app

# Copy package.json first for layer caching
COPY package.json ./

# Install production dependencies (no lockfile required)
RUN npm install --omit=dev

# Copy application source
COPY server.js ./

# public/ and db/ and uploads/ are bind-mounted at runtime
# so we only create them as placeholders
RUN mkdir -p public db uploads

EXPOSE 3000

CMD ["node", "server.js"]
