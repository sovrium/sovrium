# Deploy Sovrium with Docker

> Run a Sovrium app as a Docker container: pull the official image, pass the config and secrets as environment, and persist the data directory with a volume.

Use when the person asks: "put my app online with Docker", "run Sovrium in a container on my server", "my data is gone after the container restarted".

## Operation

No operation ships for this yet: run the command below on the host.

## Run the container

```bash
docker run -d --name my-app -p 3000:3000 \
  -v "$PWD/app.yaml:/app/app.yaml:ro" \
  -v my-app-data:/data \
  -e SOVRIUM_DATA_DIR=/data \
  -e NODE_ENV=production \
  -e SOVRIUM_ENCRYPTION_KEY="$(openssl rand -hex 32)" \
  -e BASE_URL=https://app.example.com \
  -e TRUSTED_PROXY_HOPS=1 \
  ghcr.io/sovrium/sovrium:latest start /app/app.yaml
```

- **`SOVRIUM_DATA_DIR=/data`** points the database and uploads at the volume. Without it, Sovrium writes to `/app/.sovrium` and the volume persists nothing.
- **`SOVRIUM_ENCRYPTION_KEY`** is the only secret. The session-signing secret derives from it. Generate it once and store it with your other secrets.
- **`NODE_ENV=production`** lets browsers cache assets. Without it, every asset is fetched again on each page view.
- **`BASE_URL`** is the public `https://` address, even when you are only trying the container out.
- **`TRUSTED_PROXY_HOPS=1`** trusts the client address from the one proxy that terminates TLS in front. Set `0` with no proxy.

## Constraints

- A `localhost` `BASE_URL` makes Sovrium treat the deployment as local: the CSRF origin check is off and session cookies lose `Secure`, even though `-p 3000:3000` publishes the port. Use it only on a machine nobody else can reach.
- A different key on the next `docker run` makes every stored connection token unreadable and signs every user out. Without the variable, Sovrium generates a key in the data directory; passing it survives a dropped or swapped volume.
- Without `TRUSTED_PROXY_HOPS` behind a proxy, every visitor shares one rate-limit budget. Never set it higher than the number of proxies you run.

## Constraints on a host directory

The image runs as a non-root `sovrium` user. A named volume takes that user's ownership; a host directory (`-v /srv/my-app:/data`) keeps its own, and Sovrium cannot write to it. Hand it over:

```bash
docker run --rm --entrypoint id ghcr.io/sovrium/sovrium:latest   # prints the uid and gid, 999 today
sudo chown 999:999 /srv/my-app
```

Or run the container as the directory's owner with `--user "$(id -u):$(id -g)"`.

## Prove it live

```bash
curl -fsS http://localhost:3000/ >/dev/null && echo "up"
```

It prints `up`. The database and uploads persist in the `my-app-data` volume across restarts and upgrades.

## Next

- **Environment Variables**: every secret and toggle you can pass with `-e`.
- **Database Infrastructure**: stay on SQLite or point `DATABASE_URL` at PostgreSQL.
- **Security Hardening**: the production checklist before you expose the port.
