FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
COPY HIVEMIND.md hivespeak.json genepool.seed.json ./
COPY benchmarks ./benchmarks
COPY src ./src
RUN npm ci
WORKDIR /work
ENTRYPOINT ["node", "/app/dist/cli.js"]
