# Upgrade to 0.48: sign-in and connection keys removed

> The sign-in and outside-database connection keys Sovrium 0.48 removes, now one value for every app.

Use when the person asks: "maxPasswordLength is refused since 0.48", "how long does a magic link last now?", "where do I set the Postgres connection pool?".

## Operation

No operation ships for this yet: delete each key where `sovrium validate` points.

```bash
sovrium validate app.yaml   # with 0.48: names each removed key and its replacement
```

## Upgrading from 0.47 to 0.48: authentication

| Removed                                                            | Replace with                                                                                                                      |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `auth.strategies[].maxPasswordLength` (`emailAndPassword`)         | Nothing: a password is at most 128 characters on every app. Delete the key; `minPasswordLength` still sets the fewest characters. |
| `auth.strategies[].minPasswordLength` below 8 (`emailAndPassword`) | 8 or more: a password needs at least 8 characters on every app.                                                                   |
| `auth.strategies[].expirationMinutes` (`magicLink`)                | Nothing: a sign-in link always lives 15 minutes and is used once. Delete the key.                                                 |
| `auth.strategies[].codeMinutes` (`phone`)                          | Nothing: a texted code always lives 5 minutes and three tries. Delete the key.                                                    |

## Upgrading from 0.47 to 0.48: connections

| Removed                                                                                        | Replace with                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `connections[].props._test` (`seedExpired`, `seedExpiredFor`)                                  | Nothing: it was a test-only switch with no effect on a running app. Delete the key.                                                                            |
| `connections[].props.pool` (`max`, `idleTimeoutSeconds`) on a `postgres` or `mysql` connection | Nothing: the engine sizes the pool itself, at most 5 connections to one outside database, one idle for 30 seconds closed. Delete the key.                      |
| `connections[].props.statementTimeoutMs` on a `postgres` or `mysql` connection                 | `SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS` on the server: it bounds every statement on an outside database, 10000 when unset and at most 60000. Delete the key. |

## Prove it live

`sovrium validate app.yaml` with 0.48 prints `Valid configuration: <app name>`.
