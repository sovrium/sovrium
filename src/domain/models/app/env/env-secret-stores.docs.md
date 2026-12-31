# Environment Variables: Secret Stores

> Read an app variable from HashiCorp Vault or AWS Secrets Manager instead of the server's environment, with `fromStore`.

Use when the person asks: "our API keys live in Vault", "read the CRM token from AWS Secrets Manager", "rotate a secret without restarting the app".

## Operation

No operation ships for this yet: edit the config below; the store itself is the operator's, set by environment variables.

## Config

```yaml
env:
  - { key: CRM_TOKEN, description: CRM API token, fromStore: 'sales/crm#token' }
```

```bash
SECRETS_PROVIDER=vault VAULT_ADDR=https://vault.internal:8200 VAULT_TOKEN=... sovrium start
```

`fromStore` names `path#key` in the store. References stay `$env.CRM_TOKEN`. Without a store on the instance, the variable comes from the environment and its `default`, so a developer needs none.

A server setting's name (`SOVRIUM_*`, `BASE_URL`, `SMS_FROM`…) declared with `fromStore` sets nothing for the server, which reads its settings from its own environment. `sovrium validate` and the start warn about it, and it is refused from 0.54.0: give the variable another name.

## Variables

- `SECRETS_PROVIDER` (unset: no store): `vault` or `aws`. Any other value refuses to start.
- `VAULT_ADDR`: Vault's address, read through the KV version 2 engine. `VAULT_TOKEN`: the token the server reads with, required with `vault`, never logged. `VAULT_KV_MOUNT` (`secret`): the engine's mount. `VAULT_NAMESPACE`: sent as `X-Vault-Namespace` when set.
- `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`: required with `aws`; the secret key signs the reads and is never sent or logged. `AWS_SESSION_TOKEN`: a temporary session's token. `SECRETS_AWS_ENDPOINT` (`https://secretsmanager.<region>.amazonaws.com`): another address answering as Secrets Manager does.
- `SECRETS_CACHE_SECONDS` (`300`): how long a read is kept in memory, 0 to 86400; 0 reads the store for every run. Never written to disk.
- `SECRETS_TIMEOUT_MS` (`5000`): one deadline for a whole read, 500 to 30000.

## Constraints

- An `http` store address off this host, or a user, password, query or fragment in it, refuses to start. A store on a private network needs its host in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`. A read follows no redirect and reads at most 64 KiB.
- With `aws`, the key is read from the JSON object in the secret's `SecretString`.
- A run reads its store variables once, before its first step. A rotated secret shows once `SECRETS_CACHE_SECONDS` has passed.
- Only steps, code steps, `apiKey`, `bearer` and `basic` connections, and `postgres.secrets` when a database function runs read a store variable. `sovrium validate` refuses one read by a page, a form, a table, an outgoing webhook, an `oauth2` connection or a trigger's key, naming the place.
- A path or key the store does not hold skips the run, naming the variable and `path#key`.
- A store that times out, refuses or errors fails the run before its first step, so nothing was sent and `retry` may try again.
- The startup check for required variables does not read the store.
- The store credential reads its paths whoever a run acts as: give it only the paths the app needs.

## Prove it live

`sovrium validate` passes. With the store set, `sovrium automations test <name>` on an automation that reads `$env.CRM_TOKEN` runs its first step; with the path missing, the run is skipped, naming `CRM_TOKEN` and `sales/crm#token`.
