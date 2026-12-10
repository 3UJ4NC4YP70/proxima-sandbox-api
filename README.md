# Proxima Sandbox API — Docker workspaces plus SandboxAPI.dev proxy

This repository has two execution paths:

1. A self-hosted Docker API for persistent command workspaces, compatible with Proxima's remote sandbox adapter.
2. A server-side proxy route for SandboxAPI.dev one-shot source execution, which can run as a Vercel Function.

## SandboxAPI.dev proxy on Vercel

In Vercel project settings, set `SANDBOX_API` to the direct API key from the SandboxAPI.dev dashboard. Set `SANDBOX_API_SECRET` to a separate long random bearer secret. Keep both server-side; never use `NEXT_PUBLIC_` prefixes. Deploy, then call this repo's endpoint:

```js
const response = await fetch("https://<deployment>.vercel.app/api/sandboxapi/execute", {
  method: "POST",
  headers: {
    Authorization: `Bearer ${process.env.SANDBOX_API_SECRET}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ language: "python3", code: "print(2 + 2)" }),
});
if (!response.ok) throw new Error(await response.text());
console.log((await response.json()).stdout);
```

The endpoint accepts `{ language, code }`, validates it, and calls `https://api.sandboxapi.dev/v1/execute` with `Authorization: Bearer <SANDBOX_API>`. It returns the provider result. This is **one-shot code execution**; it does not give the Proxima app's current remote adapter persistent shell/file workspaces. Integrating it into the Proxima UI/agent requires updating the Proxima app to call `/api/sandboxapi/execute` with source code. Provider language availability, quota, and runtime limits depend on the SandboxAPI account.

## Self-hosted persistent Docker workspaces

The Docker API provides persistent command workspaces, file endpoints, and lifecycle endpoints. It does not use Vercel Sandbox, E2B, or SandboxAPI.dev for those workspace operations.

### Important deployment constraint

Vercel Functions cannot provide the Docker daemon/socket required to create these containers. Run the Docker workspace API on a Linux server you control with Docker Engine installed. Proxima itself may remain on Vercel and call the self-hosted API over HTTPS.

### Setup on a Docker host

```bash
cp .env.example .env
# Set a long random SANDBOX_API_SECRET in .env
docker build -t proxima-sandbox:latest ./sandbox-image
docker compose up -d --build
```

Put the service behind HTTPS using a reverse proxy (Caddy, nginx, etc.). The API listens on port 3000. Check `GET /api/health`.

In the Proxima app's Vercel environment variables, set `SANDBOX_API_URL=https://<your-hostname>` (base URL only) and the matching `SANDBOX_API_SECRET`, then redeploy. Proxima's existing remote adapter calls `/api/execute`, `/api/files/write`, `/api/files/read`, and `/api/sandboxes/*` on this base URL.

Each workspace has a Docker container and persistent named volume. Commands run as UID 1000 with a read-only container root, no Linux capabilities, no-new-privileges, no network by default, 512 MiB memory, one CPU, and 128 processes. The API container mounts `/var/run/docker.sock`, which grants effective root control over the Docker host; protect and patch that host and restrict ingress.

## Local development

```bash
npm ci
SANDBOX_API_SECRET=local-dev-secret npm run dev
```

Use the Docker path only where Docker Engine is available. Protected routes require `Authorization: Bearer <SANDBOX_API_SECRET>`.
