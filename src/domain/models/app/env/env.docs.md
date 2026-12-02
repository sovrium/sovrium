# Environment Variables

> Declare the variables and secrets an app needs under `env`, then reference them with `$env.NAME`, resolved at runtime and redacted from every log.

`env` lists the environment variables your app needs. Reference one anywhere a template or a connection property is accepted with `$env.NAME`.

```yaml
env:
  - { key: SLACK_WEBHOOK_URL, description: Slack incoming webhook URL, required: false }
  - { key: STRIPE_SECRET, description: Stripe API secret, required: true }
  - { key: REGION, description: Default region, required: false, default: eu-west, secret: false }
```

<!-- sovrium:options EnvVarSchema -->

`key` is uppercase snake case, unique across the app. `required` defaults to `true`, so a missing value with no `default` stops the server at startup, naming the key. `secret` defaults to `true`, which hides the `default` in the operator console; set `secret: false` only for a harmless value such as a region.

:::details Upgrading from 0.28 or earlier

A variable declared without `required` used to be optional. It is now required, so the app stops at boot when it has no value and no `default`. Mark each optional variable `required: false`.

:::

## Referencing a value

```yaml
env:
  - { key: OPENAI_API_KEY, description: OpenAI API key }
  - { key: SLACK_WEBHOOK_URL, description: Slack incoming webhook URL, required: false }

tables:
  - id: 1
    name: orders
    fields:
      - { id: 1, name: reference, type: single-line-text }

connections:
  - name: openai-key
    type: bearer
    props: { token: $env.OPENAI_API_KEY }

automations:
  - name: notify
    trigger: { type: record, table: orders, events: [create] }
    actions:
      - name: ping
        type: http
        operator: post
        props:
          url: $env.SLACK_WEBHOOK_URL
          body: { text: 'New order {{trigger.data.id}}' }
```

`$env.NAME` and `{{…}}` mix in one value: `$env.BASE_URL/rate?ticket={{trigger.data.record.id}}`. A `code` action reads `context.env` instead.

Only text you wrote is resolved. A webhook body, form answer, record field or step output containing `$env.STRIPE_SECRET` stays as those characters, never the secret. An env value is used as stored, so a password holding `{{` is never read as a template.

:::details When a reference is refused or left as written

- A `$env.NAME` that `env` does not declare stops the boot. `sovrium validate` names the variable to declare.
- A `default` is used as written, so one variable cannot default to another.
- `sovrium` `validateConfig` checks its `config` without resolving references. A property that needs the literal text `$env.NAME` takes it from data, which is never scanned.
- Inside `{{…}}`, `$env.NAME` is a value (`{{uppercase $env.REGION}}`), never part of the expression. `{{trigger.data.$env.FIELD}}` reads a key named `$env`; use `{{lookup trigger.data $env.FIELD}}`.

:::

`GET /api/admin/env`, behind the console's environment page, lists in `usedBy` every place that references each variable, such as `Connection 'crm' props.clientSecret`. An empty `usedBy` means the variable is unused and safe to remove.

`usedByPlaces` names them in words: `CRM → Client secret`.

## Secrets never reach a log

A value resolved from `$env` is masked in run logs, step outputs and the runs API. Put credentials in `env` or a connection: a secret written inline in an action is an ordinary string and prints everywhere.

:::details What masking does not cover

- A `secret: false` variable is shown as is.
- A secret shorter than six characters is not masked inside other text, so `step 3` stays readable. Keep credentials six characters or longer.
- A helper's result on a secret (`{{uppercase $env.X}}`) is recorded on `***`; the step still sends the real value.
- A service's answer, a `code` step's return and error text are masked only where the value appears as written, JSON-escaped or URL-encoded. A transformed echo is recorded as it came back.

:::

## Reading a value from a secret store

`fromStore` reads a variable from HashiCorp Vault or AWS Secrets Manager, as `path#key`. References to it stay `$env.NAME`.

```yaml
env:
  - { key: CRM_TOKEN, description: CRM API token, fromStore: 'sales/crm#token' }
```

Without a store on the instance, the variable comes from the environment and its `default`, so a developer needs none. A run reads its store variables once, before its first step, and keeps them in memory for `SECRETS_CACHE_SECONDS`. A rotated secret shows once that time has passed.

| Variable                | Default                                         | Description                                                                                                                                            |
| ----------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SECRETS_PROVIDER`      | unset                                           | `vault` or `aws`. Unset, there is no store. Any other value refuses to start                                                                           |
| `VAULT_ADDR`            | unset                                           | Vault's address, read through the KV version 2 engine. An `http` address off this host, or a user, password, query or fragment in it, refuses to start |
| `VAULT_TOKEN`           | unset                                           | The token the server reads Vault with: a secret of its own, never logged. Required with `vault`                                                        |
| `VAULT_KV_MOUNT`        | `secret`                                        | The mount of the KV version 2 engine                                                                                                                   |
| `VAULT_NAMESPACE`       | unset                                           | Sent as `X-Vault-Namespace` when set                                                                                                                   |
| `AWS_REGION`            | unset                                           | The region of the secrets. Required with `aws`                                                                                                         |
| `AWS_ACCESS_KEY_ID`     | unset                                           | The access key that signs the reads. Required with `aws`                                                                                               |
| `AWS_SECRET_ACCESS_KEY` | unset                                           | The key that signs the reads: a secret of its own, never sent and never logged. Required with `aws`                                                    |
| `AWS_SESSION_TOKEN`     | unset                                           | A temporary session's token, signed with each read; never logged                                                                                       |
| `SECRETS_AWS_ENDPOINT`  | `https://secretsmanager.<region>.amazonaws.com` | Another address answering as Secrets Manager does, under the same address rules as `VAULT_ADDR`                                                        |
| `SECRETS_CACHE_SECONDS` | `300`                                           | How long a secret read is kept in memory, 0 to 86400; 0 reads the store for every run. Never written to disk                                           |
| `SECRETS_TIMEOUT_MS`    | `5000`                                          | One deadline for a whole read, 500 to 30000                                                                                                            |

With `aws`, the key is read from the JSON object in the secret's `SecretString`. Give the store credential only the paths the app needs: it reads them whoever a run acts as.

:::details Where a store variable is refused, and when a run fails

- Only steps, code steps and `apiKey`, `bearer` and `basic` connections read a store variable, plus `postgres.secrets` when a database function runs. `sovrium validate` refuses one read by a page, a form, a table, an outgoing webhook, an `oauth2` connection or a trigger's key, naming the place.
- A path or key the store does not hold skips the run, naming the variable and `path#key`.
- A store that times out, refuses or errors fails the run before its first step, so nothing was sent and `retry` may try again.
- The startup check for required variables does not read the store.
- A store on a private network needs its host in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`. A read follows no redirect and reads at most 64 KiB.

:::

## The app's variables, not the operator's

`env` declares what your app needs. Instance settings (`ECO_*`, the database URL, the storage provider) are set by whoever runs the deployment, outside the app schema.

:::details When a key is refused

A key starting with `SOVRIUM_PLATFORM_SSO_` is refused. Sovrium Cloud sets those for an app it hosts, and declaring one would expose its client secret to every automation.

:::
