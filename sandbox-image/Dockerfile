FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends bash python3 python3-pip coreutils findutils git ca-certificates gosu && rm -rf /var/lib/apt/lists/* && mkdir -p /workspace && chmod 0777 /workspace
COPY entrypoint.sh /usr/local/bin/proxima-sandbox-entrypoint
RUN chmod 0755 /usr/local/bin/proxima-sandbox-entrypoint
WORKDIR /workspace
ENTRYPOINT ["/usr/local/bin/proxima-sandbox-entrypoint"]
