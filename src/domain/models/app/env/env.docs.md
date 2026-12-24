# Environment Variables

> Declare the variables and secrets an app needs under `env`, then reference them with `$env.NAME`, resolved at runtime and redacted from every log.

Use when the person asks: "keep my Stripe key out of the config", "the Slack webhook address should come from the server", "use a different region per server".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env:
  - { key: STRIPE_SECRET, description: Stripe API secret }
  - { key: SLACK_WEBHOOK_URL, description: Slack incoming webhook URL, required: false }
  - { key: REGION, description: Default region, required: false, default: eu-west, secret: false }
tables:
  - name: orders
    fields: [{ id: 1, name: reference, type: single-line-text }]
connections:
  - name: stripe
    type: bearer
    props: { token: $env.STRIPE_SECRET }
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

<!-- sovrium:options EnvVarSchema -->

`$env.NAME` works wherever a template or a connection property is accepted, and mixes with `{{…}}` in one value: `$env.BASE_URL/rate?ticket={{trigger.data.record.id}}`. A `code` action reads `context.env` instead. To read a value from Vault or AWS Secrets Manager, see **Environment Variables: Secret Stores**.

## Constraints

- `key` is uppercase snake case, unique across the app. A key starting with `SOVRIUM_PLATFORM_SSO_` is refused: the hosting platform sets those.
- `required` defaults to `true`: a missing value with no `default` stops the server at startup, naming the key. Mark each optional one `required: false`.
- `secret` defaults to `true`, which hides the `default` in the operator console. Set `secret: false` only for a harmless value such as a region.
- A `$env.NAME` that `env` does not declare stops the boot; `sovrium validate` names the variable to declare.
- A `default` is used as written, so one variable cannot default to another.
- Only text you wrote is resolved. A webhook body, form answer, record field or step output holding `$env.STRIPE_SECRET` stays those characters. A value is used as stored, so a password holding `{{` is never read as a template.
- Inside `{{…}}`, `$env.NAME` is a value (`{{uppercase $env.REGION}}`), never part of the expression: `{{trigger.data.$env.FIELD}}` reads a key named `$env`; write `{{lookup trigger.data $env.FIELD}}`.
- `env` holds the app's own variables. Instance settings (`ECO_*`, the database URL, the storage provider) are set by whoever runs the deployment, outside the config.
- Refused: reading a variable the server keeps for itself (`DATABASE_URL`, `AUTH_SECRET`, `AI_API_KEY`, `SMTP_PASS`) or an address that may hold a login (`SMS_GATEWAY_URL`, `RENDERER_URL`, `HTTPS_PROXY`), as `$env.NAME` or in a code step. Declare a variable under a name of your own and set it.
- Declaring one is accepted: a start checks it is set, and `sovrium env push` sends it. `AI_MODEL`, `BASE_URL`, `OPENAI_API_KEY` and `GOOGLE_CLIENT_SECRET` stay readable.

## Constraints on logs

- A value resolved from `$env` is masked in run logs, step outputs and the runs API. A secret written inline in an action is an ordinary string and prints everywhere.
- A `secret: false` variable is shown as is.
- A secret shorter than six characters is not masked inside other text, so `step 3` stays readable.
- A helper's result on a secret (`{{uppercase $env.X}}`) is recorded as `***`; the step still sends the real value.
- A service's answer, a `code` step's return and error text are masked only where the value appears as written, JSON-escaped or URL-encoded.

## Prove it live

`sovrium validate` passes. `GET /api/admin/env`, behind the console's environment page, lists in `usedBy` each place that reads a variable (`Connection 'stripe' props.token`) and names it in `usedByPlaces`; an empty `usedBy` means the variable is unused and safe to remove.
