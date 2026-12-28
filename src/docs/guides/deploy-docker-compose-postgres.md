# Deploy Sovrium with Docker Compose and PostgreSQL

> Run Sovrium and PostgreSQL together with Docker Compose: one file that wires the app to a database in the same stack through `DATABASE_URL`, with its secrets kept in a separate file and HTTPS in front.

Use when the person asks: "run my app with a PostgreSQL database", "one Docker Compose file for the app and its database", "move off SQLite on my own server".

## Operation

No operation ships for this yet: write the files below on the host.

## 1. Put the secrets in a file

Generate the database password and Sovrium's encryption key into a `.env` beside `compose.yaml`, readable by you only:

```bash
umask 077
printf 'POSTGRES_PASSWORD=%s\nSOVRIUM_ENCRYPTION_KEY=%s\n' \
  "$(openssl rand -hex 24)" "$(openssl rand -hex 32)" > .env
```

Compose fills the `${…}` references below from it, so `compose.yaml` holds no secret. Keep `.env` out of version control.

## 2. Define the stack

```yaml
# compose.yaml
services:
  db:
    image: pgvector/pgvector:1.0.0-pg17 # PostgreSQL 17 with the vector extension
    environment:
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?set it in .env}
      POSTGRES_DB: sovrium
    volumes: ['db-data:/var/lib/postgresql/data']
  app:
    image: ghcr.io/sovrium/sovrium:latest
    command: start /app/app.yaml
    depends_on: [db]
    ports: ['127.0.0.1:3000:3000']
    volumes: ['./app.yaml:/app/app.yaml:ro']
    environment: &app-env
      DATABASE_URL: postgres://postgres:${POSTGRES_PASSWORD:?set it in .env}@db:5432/sovrium
      NODE_ENV: production
      SOVRIUM_ENCRYPTION_KEY: ${SOVRIUM_ENCRYPTION_KEY:?set it in .env}
      BASE_URL: https://app.example.com
      TRUSTED_PROXY_HOPS: 1
  tools:
    profiles: [tools]
    build: { context: ., dockerfile: tools.Dockerfile }
    depends_on: [db]
    entrypoint: sovrium
    working_dir: /app
    volumes: ['./:/app']
    environment: *app-env
volumes:
  db-data:
```

The `:?` form stops Compose when a variable is missing. The app container has no volume, so pin the key here: a generated one would vanish with the container while `db-data` keeps what it encrypted.

## 3. Put HTTPS in front

The app listens on the host's loopback only. A TLS proxy on the same host serves `BASE_URL`. With Caddy:

```text
app.example.com {
  reverse_proxy 127.0.0.1:3000
}
```

`TRUSTED_PROXY_HOPS: 1` matches that one proxy, so rate limits count per visitor.

## 4. Back up and restore

The Sovrium image has no `pg_dump` and no `psql`, so `sovrium backup` and `sovrium restore` of a PostgreSQL app do not run in it. The `tools` service adds Sovrium to the database's own image, which has both. Write its `tools.Dockerfile` beside `compose.yaml`:

```dockerfile
FROM pgvector/pgvector:1.0.0-pg17
COPY --from=ghcr.io/sovrium/sovrium:latest /usr/local/bin/sovrium /usr/local/bin/sovrium
```

```bash
docker compose run --rm --build tools backup app.yaml --output backups/app.tar.gz
docker compose stop app
docker compose run --rm tools restore backups/app.tar.gz --force   # replaces the app's data
docker compose start app
```

Keep the two images on one PostgreSQL version. The key is not in the archive: keep `.env` too. Move the archive off the machine and keep `backups/` out of version control: it is as sensitive as the database. On Linux, `backups/` and its archives belong to root, so moving one may need `sudo`.

## Constraints

- Every app on PostgreSQL needs the `vector` extension (pgvector 0.5.0 or later) available on the server, whatever the app declares. Without it the start stops with `extension "vector" is not available`. The plain `postgres` image has no `vector`.
- A `localhost` `BASE_URL` makes Sovrium treat the deployment as local: no CSRF origin check and no `Secure` cookies, even on a public port. Use the public `https://` address.
- A hop count above your real proxies trusts a header any caller can write. Raise it only for a CDN in front. With no proxy, set `0`.

## Prove it live

```bash
docker compose up -d
curl -fsS http://127.0.0.1:3000/ >/dev/null && echo "app up"
curl -fsS https://app.example.com/ >/dev/null && echo "proxy up"
```

Both lines print. With `DATABASE_URL` set, Sovrium runs on PostgreSQL and applies its schema at boot.

## Next

- **Database Infrastructure**: the PostgreSQL engine Sovrium targets.
- **Schema Migrations**: how the schema evolves on each boot.
- **Deploy Sovrium on a VPS with systemd and Caddy**: the same proxy setup, step by step.
- **Security Hardening**: the posture rules and the production checklist.
