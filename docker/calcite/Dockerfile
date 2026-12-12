# Runtime image for Calcite servers (https://calcitemc.com). Calcite ships no
# image of its own and reads no environment, so this one adds an entrypoint
# that turns MCSM's env contract (the itzg variable names) into
# server.properties before Calcite starts.

# Only rcon-cli is taken from it: the dev-mode console runs `rcon-cli` via
# docker exec (see server/utils/rcon.ts), as it does in itzg containers.
FROM itzg/minecraft-server:latest AS rcon

FROM ubuntu:26.04

# Must match CALCITE_IMAGE_TAG in shared/utils/serverRuntimes.ts — the image is
# published under this tag, and MCSM pins it.
ARG CALCITE_TAG=nightly-2026-12-12
ARG TARGETARCH

# libcurl: Calcite fetches Mojang's data and checks sessions with it.
# tzdata: makes the TZ variable work for log timestamps.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl libcurl4t64 tzdata \
 && rm -rf /var/lib/apt/lists/* \
 && arch=$([ "$TARGETARCH" = "arm64" ] && echo arm64 || echo x64) \
 && base="https://github.com/ellipog/calcite/releases/download/${CALCITE_TAG}" \
 && cd /tmp \
 && curl -fsSLO "$base/calcite-linux-$arch.tar.gz" \
 && curl -fsSLO "$base/SHA256SUMS" \
 && sha256sum --check --ignore-missing SHA256SUMS \
 && tar -xzf "calcite-linux-$arch.tar.gz" -C /opt \
 && rm -f /tmp/calcite-linux-* /tmp/SHA256SUMS

COPY --from=rcon /usr/local/bin/rcon-cli /usr/local/bin/rcon-cli
COPY entrypoint.sh /usr/local/bin/mcsm-calcite

# uid/gid 1000 like the itzg image, so MCSM's file helpers (which hand files
# to 1000:1000) work the same on Calcite volumes. Ubuntu's `ubuntu` user is it.
RUN mkdir -p /data && chown 1000:1000 /data
USER 1000:1000
WORKDIR /data
EXPOSE 25565 25575

LABEL org.opencontainers.image.source="https://github.com/Niki2k1/mcsm" \
      org.opencontainers.image.description="Calcite Minecraft server, configured from MCSM environment variables" \
      org.opencontainers.image.licenses="MIT" \
      dev.calcitemc.tag="${CALCITE_TAG}"

ENTRYPOINT ["/usr/local/bin/mcsm-calcite"]
