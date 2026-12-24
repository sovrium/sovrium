# The Advise Rules

> Every rule `sovrium advise` runs, with its category, its severity and what it reports, and how `--database` reads the indexes.

Use when the person asks: "what does literal-secret mean?", "why is my API key flagged?", "is my form too long?", "find the indexes that slow my writes".

## Operation

No operation ships for this: the person's AI runs `sovrium advise app.yaml`, and adds `--database` for the rule that reads the indexes:

```console
$ sovrium advise app.yaml --database
```

## Security rules

- `public-table-write` (high): a table any visitor may create, update or delete records in (`create`, `update` or `delete` is `all`).
- `public-table-read` (medium): a table any visitor may read.
- `literal-secret` (high): a `token`, `secret`, `password`, `apiKey` or `clientSecret` (or the `key` of an API-key entry) written as a value instead of a `$env.` reference; a request header written as a literal when it is `Authorization`, `Proxy-Authorization`, `Cookie`, `X-Api-Key` or any header whose name holds `token`, `secret` or `key`; a `default` in the top-level `env` list for a variable whose name holds `SECRET`, `PASSWORD` or `TOKEN` or ends in `_KEY`; any string shaped like a known credential (`sk_live_`, `sk_test_`, `rk_live_`, `whsec_`, `ghp_`, `github_pat_`, `glpat-`, `xoxb-`, `xoxp-`, an `AKIA` access key id, a private key block), wherever it is written; or an address with a password in it. A `key` property elsewhere is not judged by its name. Fix: move the value to an environment variable and write `$env.NAME` in its place.
- `insecure-base-url` (high): `BASE_URL` set to an `http://` address on a host other than this machine.
- `private-connection-host` (medium): a connection whose address is written as a private host: `localhost`, a loopback, private or link-local address, or a name ending in `.local` or `.internal`.
- `admin-without-two-factor` (medium): an app that signs people in without requiring two-factor authentication of the admin role.

## Performance and form rules

- `derived-index-overflow` (performance, low): a table read in more ways than the eight indexes the engine derives on it can serve, naming the fields of each index left out and the views, data sources or rules that read them. It reads the configuration alone, so it reports without `--database`.
- `superseded-index` (performance, low): an index the engine did not create whose fields lead an index the engine keeps anyway, so it only slows writes. Needs `--database`.
- `form-many-required-questions` (forms, low): a form with more than 10 required questions.
- `form-long-single-page` (forms, low): a form with more than 20 questions and no steps.

## Constraints on `--database`

- `superseded-index` reads the indexes, with their fields in order, from the database the app runs on: `DATABASE_URL`, or the default SQLite file.
- The database is only read: SQLite opens read-only, PostgreSQL runs in a read-only transaction, and nothing runs `ANALYZE`.
- A database that cannot be opened read-only exits 1. It is never opened for writing instead.

## Prove it live

A config with a `$env.` reference in place of a literal key no longer lists `literal-secret` in `sovrium advise`.
