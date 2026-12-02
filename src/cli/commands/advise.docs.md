# Reviewing an App

> List what is risky, slow or long to answer in an app with `sovrium advise`, each finding with its severity, where it is in the configuration and what to change.

`sovrium advise` reads the config as `sovrium validate` does and runs a set of rules over it. It changes nothing and uses no network.

```text
Usage: sovrium advise [config] [--database] [--json] [--strict]
```

```console
$ sovrium advise app.yaml
HIGH  security  public-table-write
  tables.orders.permissions.create
  Any visitor, signed in or not, may create records in the table "orders".
  Fix: Set permissions.create to 'authenticated' or to a list of roles.

HIGH  security  literal-secret
  automations.stripe-events.trigger.auth.token
  A credential is written as a literal value, so it travels with the configuration file.
  Fix: Move the value to an environment variable and write $env.NAME in its place.

2 findings: 2 high, 0 medium, 0 low

Performance rules need --database.
```

Each finding gives a rule, a category, a severity, the config path, what is wrong and what to change, highest severity first. A clean config prints `No findings.` A config that does not validate gets the validation report and exits 1.

## The rules

| Rule                           | Category    | Severity | What it reports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------ | ----------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `public-table-write`           | security    | high     | A table any visitor may create, update or delete records in (`create`, `update` or `delete` is `all`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `public-table-read`            | security    | medium   | A table any visitor may read                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `literal-secret`               | security    | high     | A `token`, `secret`, `password`, `apiKey` or `clientSecret` (or the `key` of an API-key entry) written as a value instead of a `$env.` reference; a request header written as a literal when it is `Authorization`, `Proxy-Authorization`, `Cookie`, `X-Api-Key` or any header whose name holds `token`, `secret` or `key`; a `default` in the top-level `env` list for a variable whose name holds `SECRET`, `PASSWORD` or `TOKEN` or ends in `_KEY`; any string shaped like a known credential (`sk_live_`, `sk_test_`, `rk_live_`, `whsec_`, `ghp_`, `github_pat_`, `glpat-`, `xoxb-`, `xoxp-`, an `AKIA` access key id, a private key block), wherever it is written; or an address with a password in it. A `key` property elsewhere is not judged by its name |
| `insecure-base-url`            | security    | high     | `BASE_URL` set to an `http://` address on a host other than this machine                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `private-connection-host`      | security    | medium   | A connection whose address is written as a private host: `localhost`, a loopback, private or link-local address, or a name ending in `.local` or `.internal`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `admin-without-two-factor`     | security    | medium   | An app that signs people in without requiring two-factor authentication of the admin role                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `derived-index-overflow`       | performance | low      | A table read in more ways than the eight indexes the engine derives on it can serve, naming the fields of each index left out and the views, data sources or rules that read them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `superseded-index`             | performance | low      | An index the engine did not create whose fields lead an index the engine keeps anyway, so it only slows writes, with `--database`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `form-many-required-questions` | forms       | low      | A form with more than 10 required questions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `form-long-single-page`        | forms       | low      | A form with more than 20 questions and no steps                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

A secret finding names the path, never the value. Hosts are judged as written and never resolved, so the report is the same offline.

## Performance, with `--database`

```bash
sovrium advise app.yaml --database
```

`derived-index-overflow` reads the configuration alone. `superseded-index` reads the indexes, with their fields in order, from the database the app runs on: `DATABASE_URL`, or the default SQLite file. The database is only read: SQLite opens read-only, PostgreSQL runs in a read-only transaction, and nothing runs `ANALYZE`.

:::details When `--database` refuses

- **A database that cannot be opened read-only** exits 1. It is never opened for writing instead.
- **Without `--database`**, the report says `Performance rules need --database.` once and makes no finding that needs the database.

:::

## In CI

```bash
sovrium advise app.yaml --json --strict
```

`--json` prints only this document on standard output:

```json
{
  "findings": [
    {
      "rule": "public-table-write",
      "category": "security",
      "severity": "high",
      "path": "tables.orders.permissions.create",
      "message": "Any visitor, signed in or not, may create records in the table \"orders\".",
      "fix": "Set permissions.create to 'authenticated' or to a list of roles."
    }
  ],
  "summary": { "high": 1, "medium": 0, "low": 0 }
}
```

`--strict` exits 1 when at least one finding is high. Otherwise the command exits 0 whenever it prints a report.
