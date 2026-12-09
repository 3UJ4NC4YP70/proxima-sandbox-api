# Proxima Sandbox API — self-hosted Docker sandboxes

This repository runs **your own sandbox containers** on a Docker host. It does not use Vercel Sandbox, E2B, or another hosted code-execution provider. Proxima's server-side remote adapter can use this API by setting `SANDBOX_API_URL` to this service's base URL and `SANDBOX_API_SECRET` to its bearer secret.

## Important deployment constraint

This service cannot run its sandbox workload on Vercel Functions: Vercel Functions cannot provide the Docker daemon/socket this backend requires. Host this repo on a VM/server you control with Docker Engine installed (for example, a VPS). The Proxima application itself can remain on Vercel and connect to this privately authenticated API over HTTPS. This gives you control of the execution host, image, and storage; you are responsible for patching and maintaining that host.

## Setup on your Docker host

Install Docker Engine and Docker Compose, clone this repository, then:

```bash
cp .env.example .env
# Set a long random SANDBOX_API_SECRET in .env
# Build the isolated execution image, then start the API:
docker build -t proxima-sandbox:latest ./sandbox-image
docker compose up -d --build
```

Put the API behind HTTPS using your reverse proxy (Caddy, nginx, etc.). The API listens on port 3000. Check `GET /api/health`.

## Connect Proxima

In the **Proxima app's Vercel environment variables**, set:

- `SANDBOX_API_URL=https://<your-hostname>` — base URL only, no route suffix
- `SANDBOX_API_SECRET=<the same secret as the API host>`

Redeploy Proxima after changing the variables. Its existing remote sandbox adapter will call `/api/execute`, `/api/files/write`, `/api/files/read`, `/api/sandboxes/create`, `/api/sandboxes/stop`, and `/api/sandboxes/delete` under the base URL. The service also includes `POST /api/cloud-sandbox/command` for direct command requests.

## Isolation and limitations

Each Proxima workspace maps to one named Docker container and a named persistent Docker volume. Commands run as UID 1000 in the container. The container has a read-only root filesystem, no Linux capabilities, no-new-privileges, no network by default, 512 MiB memory, one CPU, and 128 process limit. Workspace files persist in their Docker volume after stop; delete removes both container and volume. Network access is disabled by default, so package installation from inside sandboxes will not work unless you deliberately change `SANDBOX_NETWORK` and accept the additional risk.

**Protect the API.** Only Proxima's server should call it, using the shared bearer secret. Never expose the secret to browser code. The API container must mount `/var/run/docker.sock`; access to this socket is effectively root access to the Docker host. Keep the service patched, restrict network ingress, back up volumes as needed, and don't share the Docker host with workloads you don't trust. Resource quotas limit accidental abuse but are not a substitute for host security.

## Local development

```bash
npm ci
SANDBOX_API_SECRET=local-dev-secret npm run dev
```

For actual sandbox commands, also build the image above and run the API where `/var/run/docker.sock` is available. Requests to protected routes require `Authorization: Bearer <SANDBOX_API_SECRET>`.
