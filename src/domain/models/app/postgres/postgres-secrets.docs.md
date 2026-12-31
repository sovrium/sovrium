# Database Function Secrets

> Hand a credential to your PostgreSQL functions and triggers without writing it into SQL: they read it with `current_setting`, only for the roles you name.

Use when the person asks: "sign a payload in the database with our partner's key", "my SQL function needs an API secret", "keep the key out of the function body".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env:
  - { key: DELIVERY_SIGNING_KEY, fromStore: 'shipping/partner#signingKey' }
postgres:
  extensions: [{ name: pgcrypto }]
  functions:
    - name: sign_delivery
      arguments: [{ name: payload, type: text }]
      returns: text
      language: sql
      body: SELECT encode(hmac(payload, current_setting('sovrium_secret.delivery_key'), 'sha256'), 'hex')
      call: [member]
  secrets:
    - { name: delivery_key, env: DELIVERY_SIGNING_KEY, roles: [member] } # or authenticated
```

A function reads it with `current_setting('sovrium_secret.<name>')`. The value reaches each call in its own transaction and is never stored in the database. Another role reads an empty string. Return what you compute from it, such as a signature, never the secret.

## Constraints on triggers and new values

- `triggers: true` also hands it to triggers, for records API writes by a listed role. Every other write reads nothing, so read it as `coalesce(current_setting('sovrium_secret.<name>', true), '')` and treat empty as no key. A value a trigger stores lands in every backup.
- A store value changes after `SECRETS_CACHE_SECONDS`, an environment value after a restart. A removed secret reads `NULL` after the next start.
- A store that cannot answer refuses the call with `500`.

## Constraints on refusals and leaks

- `sovrium validate` refuses an `env` variable that is undeclared or may be unset, one Sovrium uses itself (`DATABASE_URL`, `AUTH_SECRET`, `VAULT_TOKEN`, a storage or AWS key, `AI_API_KEY`, `STT_API_KEY`, `SMTP_PASS`, `SMS_GATEWAY_TOKEN`, any `SOVRIUM_` variable), a role the app does not declare or no `call` names (unless `triggers: true`), and `triggers: true` with no trigger declared.
- With `log_statement = all`, PostgreSQL logs values: set `log_parameter_max_length = 0`, and never `RAISE NOTICE` a value.
- A trace sent to `OTEL_EXPORTER_OTLP_ENDPOINT` can carry the database's message for a failed call. Write no function that fails on the value.

## Prove it live

`POST /api/database-functions/sign_delivery` with a member's key and `{"payload": "order-118"}` answers `{ "result": "<hex signature>" }`; the function body holds no key.
