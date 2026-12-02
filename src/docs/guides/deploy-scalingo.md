# Deploy Sovrium on Scalingo

> Push a Sovrium app to Scalingo: a git-push deploy that runs the released binary, with a managed PostgreSQL add-on and environment-variable secrets.

Deploy with a git push on a European PaaS. Scalingo runs the released binary, with a managed PostgreSQL database. Start from the project `sovrium init` gives you, committed to git.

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

:::details When the version file or the `Procfile` goes wrong

- **A version that does not exist** fails the build.
- **Without `.sovrium-version`**, each build takes the newest release, so two deploys of one commit can differ. Pin it.
- **A custom `Procfile`** must keep the `bin/` prefix: the binary is not on the system `PATH`.

```text
# Procfile: optional; this is what the buildpack runs without one
web: bin/sovrium start app.yaml
```

:::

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

- **PostgreSQL**, because Scalingo rebuilds the container filesystem on every deploy, which would wipe a SQLite file.
- **`SOVRIUM_ENCRYPTION_KEY`**, the only secret. A generated key would change on each deploy, and stored credentials would stop opening.
- **`BASE_URL`**, the app's `https://` address. Update it when you move to your own domain.
- **`NODE_ENV=production`**, so browsers cache assets.
- **`TRUSTED_PROXY_HOPS=1`**, for Scalingo's router, so rate limits count per visitor.

:::details Pitfalls with these variables

- **A `localhost` `BASE_URL`** makes Sovrium treat a public app as local: no CSRF origin check, no `Secure` cookies.
- **`TRUSTED_PROXY_HOPS`** goes up only for your own CDN in front, never above the proxies in the path.
- **`scalingo env-set` and `scalingo env` print values.** Generate secrets inline as above, and avoid `scalingo env` in shared or recorded sessions.
- **Never commit a `.env` file.** The variables in `.env.example` are set with `env-set`.

:::

## 3. Deploy and verify

Scalingo deploys from `master`:

```bash
git push scalingo HEAD:refs/heads/master
curl -fsS https://my-app.osc-fr1.scalingo.io/ >/dev/null && echo "up"
```

## Next

- **Database Infrastructure**: how `DATABASE_URL` switches Sovrium to PostgreSQL.
- **Schema Migrations**: schema evolution applies on the next deploy's boot.
- **Environment Variables**: the secrets to set with `env-set`.
