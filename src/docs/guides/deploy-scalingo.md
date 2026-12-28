# Deploy Sovrium on Scalingo

> Push a Sovrium app to Scalingo: a git-push deploy that runs the released binary, with a managed PostgreSQL add-on and environment-variable secrets.

Use when the person asks: "host my app on Scalingo", "deploy with a git push in Europe", "a managed database without running a server".

## Operation

No operation ships for this yet: add the files and run the commands below. Start from the project `sovrium init` gives you, committed to git.

## 1. Add the buildpack files

`.buildpacks` selects the Sovrium buildpack, which downloads the released, checksum-verified binary. `.sovrium-version` pins the release:

```text
# .buildpacks
https://github.com/sovrium/scalingo-buildpack
```

```text
# .sovrium-version: the release to download; bump it to upgrade
X.Y.Z
```

Replace `X.Y.Z` with the release you want, from the project's releases page. You need no `Procfile`: the buildpack starts `app.yaml`, `app.yml` or `app.ts` from the repository root.

## 2. Add the database and set the environment

```bash
scalingo --app my-app addons-add postgresql postgresql-starter-1024
scalingo --app my-app env-set \
  SOVRIUM_ENCRYPTION_KEY="$(openssl rand -hex 32)" \
  BASE_URL=https://my-app.osc-fr1.scalingo.io \
  NODE_ENV=production \
  TRUSTED_PROXY_HOPS=1
```

Scalingo injects `DATABASE_URL` and `PORT`, and Sovrium reads both. `scalingo addons-plans postgresql` lists the plans.

- **PostgreSQL**, because Scalingo rebuilds the container filesystem on every deploy, which would wipe a SQLite file. Every app on PostgreSQL needs the `vector` extension (pgvector 0.5.0 or later) available on the server, whatever the app declares. Without it the start stops with `extension "vector" is not available`. Scalingo's has it, and Sovrium enables it at the first start.
- **`SOVRIUM_ENCRYPTION_KEY`**, the only secret. A generated key would change on each deploy, and stored credentials would stop opening.
- **`BASE_URL`**, the app's `https://` address. Update it when you move to your own domain.
- **`NODE_ENV=production`**, so browsers cache assets.
- **`TRUSTED_PROXY_HOPS=1`**, for Scalingo's router, so rate limits count per visitor.

## Constraints

- A version that does not exist fails the build. Without `.sovrium-version`, each build takes the newest release, so two deploys of one commit can differ: pin it.
- A custom `Procfile` must keep the `bin/` prefix, `web: bin/sovrium start app.yaml`: the binary is not on the system `PATH`. That line is what the buildpack runs without one.
- A `localhost` `BASE_URL` makes Sovrium treat a public app as local: no CSRF origin check, no `Secure` cookies.
- `TRUSTED_PROXY_HOPS` goes up only for your own CDN in front, never above the proxies in the path.
- `scalingo env-set` and `scalingo env` print values. Generate secrets inline as above, and avoid `scalingo env` in shared or recorded sessions.
- Never commit a `.env` file. The variables in `.env.example` are set with `env-set`.

## Prove it live

Scalingo deploys from `master`:

```bash
git push scalingo HEAD:refs/heads/master
curl -fsS https://my-app.osc-fr1.scalingo.io/ >/dev/null && echo "up"
```

It prints `up` once the deploy has booted.

## Next

- **Database Infrastructure**: how `DATABASE_URL` switches Sovrium to PostgreSQL.
- **Schema Migrations**: schema evolution applies on the next deploy's boot.
- **Environment Variables**: the secrets to set with `env-set`.
