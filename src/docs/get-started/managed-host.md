# Run on a Managed Host

> Run Sovrium on a container platform or your own server with Docker: the two variables every host needs, the data volume, and why a host must keep one secret.

Use when the person asks: "put my app online", "host it on Render or Railway", "run it on my VPS with Docker", "why does everyone get signed out after a deploy?".

## Operation

Any platform that runs a long-lived container can run Sovrium: point it at the `ghcr.io/sovrium/sovrium` image. Render, Railway, Heroku, Platform.sh and Fly.io all work this way. Scalingo can also deploy from source with the Sovrium buildpack (see **Deploy Sovrium on Scalingo**). Make the key once:

```bash
sovrium secret generate encryption
```

## Config

Set two variables on every host:

```bash
BASE_URL=https://app.example.com
SOVRIUM_ENCRYPTION_KEY=<output of: sovrium secret generate encryption>
```

On a VPS or any host you control, run the container behind a reverse proxy:

```bash
docker run -p 3000:3000 \
  -v "$PWD/app.yaml:/app/app.yaml:ro" \
  -v sovrium-data:/data \
  -e SOVRIUM_DATA_DIR=/data \
  -e NODE_ENV=production \
  -e SOVRIUM_ENCRYPTION_KEY="$(openssl rand -hex 32)" \
  -e BASE_URL="https://app.example.com" \
  ghcr.io/sovrium/sovrium:latest start /app/app.yaml
```

## Constraints

- A managed host rebuilds the container on each deploy, so a key Sovrium generates for itself would be lost. Without the binary at hand, `openssl rand -hex 32` makes a key too.
- `DATABASE_URL` and the `SMTP_*` variables are optional.
- Vercel is not supported: it is serverless, and Sovrium needs a long-running process.
- The first mount is the config; the second keeps the data. `SOVRIUM_DATA_DIR` must point at the second one. Without it Sovrium writes to `/app/.sovrium` inside the container, and the volume persists nothing.
- The entry file may be `app.yaml` or `app.ts`. **Deploy Sovrium with Docker** is the full production walkthrough.

## Constraints on `AUTH_SECRET`

- Leave it unset. Sovrium derives the session-signing secret from the encryption key, so you keep and back up one secret.
- If you set it, it wins, and the two rotate separately: changing `AUTH_SECRET` signs everyone out, changing the encryption key no longer does.
- A deployment that already sets `AUTH_SECRET` should keep it. Removing it signs every user out once.

## Prove it live

Open `BASE_URL`: the app answers. Redeploy, and the startup log shows no `JWT signing keys could not be read` warning: the key survived (see **Troubleshooting: Auth, Email & MCP**).
