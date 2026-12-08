FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund
COPY src ./src
COPY data ./data
COPY CHANGELOG.md ./
VOLUME ["/app/saves"]
EXPOSE 3000
CMD ["node", "--no-warnings", "--import", "tsx", "src/server/index.ts"]
