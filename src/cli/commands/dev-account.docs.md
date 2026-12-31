# The Dev Account and Dev Mode

> The account `sovrium dev` creates, when it refuses because others can reach it, the dev panel, and the session on PostgreSQL.

Use when the person asks: "what password do I sign in with?", "hide the dev panel", "share the demo on a public address", "run it on my Postgres database".

## Operation

No operation ships for this: the person's AI sets the password, then runs `sovrium dev`:

```console
$ SOVRIUM_DEV_PASSWORD='<generate-a-password>' sovrium dev --external-database
```

## The account

- With `auth`, `sovrium dev` creates an admin named after the app (`admin@crm.local` for `crm`) with the password `sovrium-dev-password`. `seed/users.yaml` accounts get it too. Without `auth`, there is no account and the browser opens the home page.
- `--as <email>` seeds as that account (as `sovrium seed --as`); it must exist once `seed/users.yaml` has run.
- `SOVRIUM_DEV_PASSWORD`, for example in `.env.local`, sets another password. It reaches the account through standard input, never the command line. A password shorter than the app's minimum is refused before anything is deleted.

## Constraints when others can reach it

With `auth`, `SOVRIUM_DEV_PASSWORD` is needed whenever other machines can reach the app, since the default password is public. Four roads are read, in order:

1. a bind address off loopback (`SOVRIUM_BIND_HOST` other than `localhost`, `127.0.0.0/8` or `::1`);
2. a Unix socket (`SOVRIUM_LISTEN_UNIX`, which a proxy publishes);
3. a declared proxy (`TRUSTED_PROXY_HOPS` of 1 or more);
4. a `BASE_URL` or `SOVRIUM_BASE_URL` whose host is not loopback, or that `sovrium dev` cannot read as an address.

On the first one found, without a password of its own, it exits 1 before creating anything and names the variable it read, printing the address without its credentials. A loopback `BASE_URL` or `SOVRIUM_BASE_URL` changes nothing, and an app without `auth` is served on every road as is.

Off loopback with no `BASE_URL`, sign in at `http://localhost:<port>` on that computer; a page at another `http` address (`0.0.0.0`, `127.0.0.1`, a network one) is refused. Another device uses the `https` address set as `BASE_URL`.

## Dev mode

- Every page shows a panel at the bottom-left: dev mode, disposable data, the account to use. On the sign-in page, **Fill sign-in form** fills in the email and password without submitting.
- Closing it with **Dev** keeps it closed in that browser, across pages and reloads, until it is reopened.
- `sovrium dev` sets these; a value already in the environment wins: `SOVRIUM_DEV_MODE` (`on`), `SOVRIUM_DEV_NAME` (the app's name), `SOVRIUM_DEV_URL` (the manual's page on Sovrium's website), `SOVRIUM_DEV_EMAIL` and `SOVRIUM_DEV_PASSWORD` (the dev account's, when the app declares `auth`).
- The panel never shows `AUTH_ADMIN_EMAIL` or `AUTH_ADMIN_PASSWORD`. **Environment Variables: Development Mode and Seeding** covers dev mode without `sovrium dev`.
- When the public origin (the host of `BASE_URL`, else the bind address) is not loopback, the banner warns that the sign-in page shows the dev account to every visitor, and to unset `SOVRIUM_DEV_MODE` before launch.
- For a deliberate public demo, `SOVRIUM_DEV_PUBLIC=on` removes the warning and keeps the site out of search engines: `X-Robots-Tag: noindex`, a `noindex` meta, and a `/robots.txt` that disallows everything. It does nothing unless `SOVRIUM_DEV_MODE` is on.

## On PostgreSQL

- With `DATABASE_URL` set, `sovrium dev` refuses to start unless `--external-database` is passed. With `auth`, it also needs `SOVRIUM_DEV_PASSWORD`; the default password is never used there. Each refusal exits 1 before touching the database.
- It then drops nothing: it keeps the database, creates the dev account if missing, and seeds only empty tables. The `Data` row says `kept`, and it warns that `sovrium seed --mode replace` resets the seeded tables and that `SOVRIUM_ENCRYPTION_KEY` makes dev and start read one key.

## Prove it live

The `Sign in` row prints the account; on the sign-in page, **Fill sign-in form** fills it in.
