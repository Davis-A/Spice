# spice-server container. Build:  docker build -t spice-server .   (Podman: add --format docker to keep the HEALTHCHECK)
# Run:    docker run -d --name spice --user "$(id -u):$(id -g)" -p 127.0.0.1:8787:8787 -v "$PWD/data:/data" spice-server
#         (-p 8787:8787 instead to reach it from other machines on your network)
# Admin:  docker exec -it spice spice-server invite
# Everything lives in /data: spice.db, and optionally spice-server.toml (see spice-server.example.toml).

FROM docker.io/library/rust:1-slim-bookworm AS build
WORKDIR /src
# Build dependencies first so code changes don't rebuild them.
COPY Cargo.toml Cargo.lock ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs && touch src/lib.rs \
    && cargo build --release --locked && rm -rf src
COPY src ./src
RUN touch src/main.rs src/lib.rs && cargo build --release --locked

FROM docker.io/library/debian:bookworm-slim
RUN useradd --system --uid 10001 --home-dir /data spice \
    && mkdir /data && chown spice /data && chmod 700 /data
COPY --from=build /src/target/release/spice-server /usr/local/bin/spice-server
USER spice
WORKDIR /data
ENV SPICE_CONFIG=/data/spice-server.toml \
    SPICE_DATABASE=/data/spice.db \
    SPICE_LISTEN=0.0.0.0:8787
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=60s --timeout=10s --start-period=10s CMD ["spice-server", "health"]
ENTRYPOINT ["spice-server"]
CMD ["serve"]
