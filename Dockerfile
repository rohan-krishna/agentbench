FROM node:24-bookworm AS web
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

FROM rust:1-bookworm AS build
WORKDIR /app
COPY . .
RUN --mount=type=cache,target=/usr/local/cargo/registry --mount=type=cache,target=/app/target \
    cargo build --locked -j 3 -p agentbench -p agentbench-mcp && \
    cp target/debug/agentbench target/debug/agentbench-mcp /usr/local/bin/

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libssl3 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /usr/local/bin/agentbench* /usr/local/bin/
COPY --from=web /app/public public
COPY resources/views resources/views
RUN mkdir -p storage/logs storage/app && chown -R 10001:10001 storage
USER 10001
CMD ["agentbench","serve","--host","0.0.0.0","--port","18080"]
