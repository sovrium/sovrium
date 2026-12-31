# Environment Variables

> **Feature Area**: Automations - Environment Variables
> **Schema**: `src/domain/models/app/env/`

## US-AUTOMATIONS-ENVIRONMENT-VARIABLES: Environment Variables

**As a** developer,
**I want to** define environment variables for my automations,
**so that** I can manage secrets securely without hardcoding them in configuration.

### Configuration

```yaml
# Declare expected environment variables
env:
  - key: API_KEY
    description: External API authentication key
    required: true
  - key: SLACK_WEBHOOK_URL
    description: Slack incoming webhook for notifications
    default: 'https://hooks.slack.com/services/default'
  - key: SMTP_PASSWORD
    description: SMTP server password
    required: true
  - key: LOG_LEVEL
    description: Logging verbosity
    default: 'info'

# Use in actions via $env.VAR_NAME
automations:
  - name: sync-data
    trigger:
      type: cron
      expression: '0 */6 * * *'
    actions:
      - name: fetchData
        type: http
        operator: get
        props:
          url: https://api.example.com/data
          headers:
            Authorization: 'Bearer $env.API_KEY'
      - name: notifyTeam
        type: http
        operator: post
        props:
          url: $env.SLACK_WEBHOOK_URL
          body:
            text: 'Data sync completed: {{fetchData.response.body.count}} records'
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                                                              | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-ENVIRONMENT-001          | Env vars defined with uppercase snake_case keys                                                                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ENVIRONMENT-002          | Env var keys must be unique                                                                                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ENVIRONMENT-003          | $env.VAR_NAME resolves in action params                                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ENVIRONMENT-004          | Resolved env values are masked (`***`) in the durable run-history rows                                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ENVIRONMENT-005          | Required env vars validated at automation startup                                                                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ENVIRONMENT-006          | Env vars support default values as fallback                                                                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ENVIRONMENT-007          | A variable declared with no `required` key, no `default` and no value refuses boot, and the refusal names the key                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ENVIRONMENT-008          | A variable declared `required: false` with no `default` boots with its value unset                                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ENVIRONMENT-020          | An undeclared `$env` reference refuses boot wherever the configuration holds it, and the refusal names the variable to declare                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ENVIRONMENT-021          | `sovrium validate` refuses an undeclared `$env` reference wherever the configuration holds it                                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ENVIRONMENT-022          | An app declaring every variable it references boots, and other `$` tokens are not read as env references                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-ENVIRONMENT-REGRESSION-2 | An omitted `required` is enforced at boot while an explicit `required: false` is not                                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ENVIRONMENT-009          | A `$env` reference arriving in trigger data is stored literally, never resolved                                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ENVIRONMENT-010          | A `$env` reference arriving in trigger data is echoed literally by a webhook response, never resolved                                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ENVIRONMENT-011          | A `$env` reference submitted through a public form is copied literally, never resolved                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ENVIRONMENT-012          | A `$env` reference written into a record by an API caller is copied literally by a record automation, never resolved                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ENVIRONMENT-013          | An undeclared `$env` reference in caller data is kept verbatim while the authored `$env` in the same value still resolves                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ENVIRONMENT-REGRESSION-3 | Env references are resolved in authored config only, never in caller data                                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ENVIRONMENT-014          | An env value containing `{{…}}` text is used verbatim, never rendered as a template                                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ENVIRONMENT-015          | `{{…}}` text a template brings in from trigger data is stored verbatim, never rendered a second time                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ENVIRONMENT-REGRESSION-4 | An env value is used as stored, even when it contains template text                                                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ENVIRONMENT-REGRESSION-5 | Caller template text copied by a top-level action is stored as sent                                                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ENVIRONMENT-016          | An authored `$env` reference resolves in the configuration of every action type, including those that read their own properties                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ENVIRONMENT-REGRESSION-6 | Every action type resolves the env references its configuration carries                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ENVIRONMENT-017          | A regex call refused for taking its pattern from a bare `$env` reference keeps the reference, never the env value                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ENVIRONMENT-018          | An expression kept as its source text, for an unknown helper or a syntax error, never echoes the value of a bare `$env` reference                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ENVIRONMENT-019          | A bare `$env` reference passed to a helper reaches it as the env value, a string argument                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ENVIRONMENT-REGRESSION-7 | A bare `$env` reference inside an expression is read as a value, never inserted as text                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ENVIRONMENT-023          | Run history shows the value of a variable declared `secret: false` whether it comes from its default or the environment, and still masks a value a secret variable also holds                                                                                                                          | ✅     |
| APP-AUTOMATION-ENVIRONMENT-024          | Run history masks a value that is exactly a secret whatever its length, but never masks a secret shorter than six characters inside other text, so numbers, words and identifiers stay intact                                                                                                          | ✅     |
| APP-AUTOMATION-ENVIRONMENT-025          | Run history masks a secret whole even when another secret value is part of it, so no piece of the longer one shows                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ENVIRONMENT-026          | With `SECRETS_PROVIDER=vault`, a variable declared `fromStore` is read from Vault when a run needs it: the connection's request carries the stored token, Vault was asked with the operator's token, and the value is in no step's stored input                                                        | ✅     |
| APP-AUTOMATION-ENVIRONMENT-027          | Within `SECRETS_CACHE_SECONDS` two runs read the store once, and with `SECRETS_CACHE_SECONDS=0` each run reads it again                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ENVIRONMENT-028          | A key the store does not hold records the run skipped, naming the variable and its path, and sends no request; a store that answers an error fails the run before its first step, naming the variable and never the operator's token                                                                   | ✅     |
| APP-AUTOMATION-ENVIRONMENT-029          | With `SECRETS_PROVIDER=aws`, the value is read with a signed GetSecretValue call to the configured endpoint, the key picked from the secret's JSON                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ENVIRONMENT-030          | The boot is refused for an unknown `SECRETS_PROVIDER`, a Vault address over http off this host while a token is set, and a missing address or token, each naming the variable                                                                                                                          | ✅     |
| APP-AUTOMATION-ENVIRONMENT-031          | Validate refuses a `fromStore` variable read anywhere but an automation or a connection, naming the variable and where it is read                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ENVIRONMENT-032          | Validate refuses a `fromStore` variable read by an `oauth2` connection or by a trigger, naming the variable and where it is read, and accepts it in a `bearer` connection                                                                                                                              | ✅     |
| APP-AUTOMATION-ENVIRONMENT-033          | A code step calling a connection whose token is read from the store sends the value the store holds                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ENVIRONMENT-034          | Run history records a value a template helper computed from a `$env` value as the helper's result on `***`, never on the value: an uppercase or a cut of the secret reads `***` in the step record and in the approval message alike, while the request the step sends carries the value's real result | ✅     |
| APP-AUTOMATION-ENVIRONMENT-035          | Validate and start refuse a config that reads a variable the server keeps for itself, naming the variable and where it is read, and accept the same config once the app has a variable of its own                                                                                                      | ✅     |
| APP-AUTOMATION-ENVIRONMENT-036          | A config that declares a variable the server keeps for itself still starts, and a code step sees every other declared variable but not that one                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ENVIRONMENT-037          | A run follows the settings the server was started with when the config declares variables of the same names from the store, while a store variable of any other name reaches the request that reads it                                                                                                 | ✅     |
| APP-AUTOMATION-ENVIRONMENT-038          | Validate accepts a config declaring a server setting from the store and warns that it sets nothing for the server, naming the variable, the rename and the release that refuses it; a start prints the same line, and a store variable of any other name earns none                                    | ✅     |
| APP-AUTOMATION-ENVIRONMENT-REGRESSION-8 | Run history masks exactly the secret values, whole, and nothing else                                                                                                                                                                                                                                   | ✅     |

### `$env` is a config reference, never a data reference

`$env.X` is resolved in the text the author wrote, before any `{{...}}` template
is filled in. A value a template brings in from outside (a webhook body, a form
submission, a record field, a step output) is never scanned for `$env.`: a
caller who sends `$env.SECRET_TOKEN` gets those characters stored or echoed,
not the secret, and an undeclared `$env.NOT_DECLARED` in caller text is kept
verbatim rather than deleted. The same holds for a reusable template (resolved
in its body and variable defaults before runtime `vars` are spliced in), for
the actions a loop or a path branch runs, and for a code action's `inputData`.
Properties a code action passes to `context.actions` are values and are never
read for `$env.`; code that needs a runtime value reads `context.env`.

### A value is filled in once (`-014`, `-015`)

A value a template brings in is not read as a template again: `{{…}}` text in a
caller's field is stored as sent (`-015`). The same holds for an env value,
which may legitimately contain `{{` (a token, a password): it is used exactly
as stored in the environment (`-014`). The loop, path and code counterparts of
the same rule are `LOOP-EACH-006`, `PATH-BRANCH-010` and
`CODE-ACTIONS-006`/`-007`.

### Inside `{{…}}`, a bare `$env.X` is a value (`-017` to `-019`)

Inside an expression, a bare `$env.X` is read as a value under the `$env` root,
exactly as `"$env.X"` in a quoted literal is: the helper receives the env value
as a string argument (`{{uppercase $env.X}}`), and `{{$env.X}}` alone renders
it. It is never inserted into the expression's text before compile, so an
expression the engine keeps as its source text (a `regex` call refused for a
pattern that is not a quoted string, an unknown helper, a syntax error) names
the reference. A reference spliced into a dotted path
(`{{trigger.data.$env.X}}`) reads a `$env` key of the data and renders empty;
`{{lookup trigger.data $env.X}}` reads the key the variable names.

### An omitted `required` means required

An `env` entry with no `required` key is required, as the schema, the manual and the operator console say. The boot check and the console read the same decoded value, so an unset variable declared without the flag refuses the boot and is listed as required. A variable the app treats as optional says `required: false`, or carries a `default`.

### Secret redaction scope

`run/step-executor.ts` → `buildStep` is the single persistence boundary for a
step and scrubs all three runtime-data channels — `props`, `error`, and
`output` — replacing every occurrence of a resolved env value with `***`
before the step is written. The mask is a substring replacement, so
`Bearer <secret>` persists as `Bearer ***`.

What is deliberately **not** masked:

- **The live request.** The upstream call still carries the real value —
  that is the point of `$env` resolution (ENVIRONMENT-003).
- **The synchronous trigger response.** It hands the caller back what their
  own action returned, unredacted; the caller already holds the value
  (`APP-AUTOMATION-ACTION-CODE-ENV-001`).

Only the durable record is masked. `system.automation_run_steps.input` holds
the resolved props and is written but never projected by any read endpoint —
`GET /api/automations/runs/:id` maps step rows to
`{name,type,status,startedAt,completedAt,durationMs,output,error}`. The
at-rest column is therefore where ENVIRONMENT-004 asserts, since an
assertion over either runs endpoint would search a haystack the props
channel cannot reach.

**A value computed from a secret (`-034`, DEC-1492).** The substring pass above finds a secret only in the spellings it knows. A template helper can turn the secret into another one: `{{uppercase $env.X}}`, a cut of it, its base64 or its hash. What a run records (each step's props, output and error, and the approval request's message) is therefore rendered a second time against a context where every listed value is already `***`, so a helper given a secret is given `***`: an uppercase or a cut reads `***`, a base64 reads the encoding of `***`. The step itself still sends the real result. The substring pass runs after it, as the second line.

### Variables read from the operator's secret store (`-026` to `-031`)

n8n and Retool read credentials from an outside secret store (HashiCorp Vault, AWS Secrets Manager and others) at run time instead of from the environment (n8n's "External secrets" documentation, Retool's self-hosted secrets guide). A variable declared with `fromStore: 'path#key'` is read from the store the operator names (DEC-1467):

- **`SECRETS_PROVIDER`** is `vault` or `aws`. Vault reads a KV version 2 secret at `{VAULT_ADDR}/v1/{VAULT_KV_MOUNT}/data/{path}` (mount `secret` by default) with `VAULT_TOKEN`, and `VAULT_NAMESPACE` when set. AWS reads `GetSecretValue` for the secret named `path`, signed with `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` when set, in `AWS_REGION`; `SECRETS_AWS_ENDPOINT` replaces the regional address (a private endpoint). The `key` is a key of the secret's data (Vault) or of the JSON in its `SecretString` (AWS).
- **Read when a run needs it**, by automations and connections only; validate refuses a `fromStore` variable read anywhere else (a page, a webhook header, a form), naming the variable and where. Without `SECRETS_PROVIDER`, the variable is read from the environment like any other, so a developer's machine needs no store.
- **Only inside a run** (DEC-1470): step props, a code step (its `$env` and the connections its `context.actions` call receive the values the run read), agents' tools, and the props of `apiKey`, `bearer` and `basic` connections. Validate refuses a `fromStore` variable read by an `oauth2` connection (its client id or secret, its addresses), by a connection's token request, or by a trigger (a webhook's key or signing secret): those are read outside any run, where the store is not read, and a value must never be sent empty.
- **Kept `SECRETS_CACHE_SECONDS`** (300 by default, 0 to 86400) in the server's memory, never on disk; a rotated value is read once the period passes.
- **A key the store does not hold** skips the run, as an unset variable does, naming the variable and its path. **A store that does not answer, refuses or answers an error** fails the run before its first step, so nothing was sent and the run's own `retry` may try again; the error names the variable, never a token or a value, and says the same thing whether the address does not resolve, is refused by the outbound rules or refuses the connection.
- **Requests to the store** go through the outbound guard, with one deadline (`SECRETS_TIMEOUT_MS`, 5000 by default) for the whole read, an answer cut at 64 KiB, no redirect followed, and the token only in a header. A store over `http://` while a token is set refuses the boot unless it is on this host.
- **The value is a secret wherever it lands**: masked in run history as every secret variable is, and never logged.
- **The server's settings are not the app's** (`-037`, `-038`, DEC-2253): during a run they are read from the environment the server was started with. A `fromStore` variable that takes the name of one answers its `$env` references and sets nothing for the server; validate, start and build warn about it, and it is refused from 0.54.0.

### The app's variables, not the operator's (`-035`, `-036`)

`env` declares the variables of the app. Some names hold the server's own access: its database, its sessions, its storage, its AI and mail accounts. The person who runs the instance sets them, and the config never reads them (DEC-2008).

- **Declaring one is accepted.** `required` still checks at start that it is set, and `sovrium env push` still sends it to a host. Declaring it reads nothing.
- **Reading one is refused**, by `sovrium validate`, by a start and by a reload: `$env.<KEY>` anywhere in the config, or `env.<KEY>` in a code step. The refusal names the place and the variable, and says what to do: declare a variable under a name of the app's own, and set it.
- **What is left reads nothing.** The value never enters what a run, a code step, a connection, a page or a feed can see, so a name computed at run time finds no variable. A connection's token, a webhook's secret and a feed's key are filled in from the same place, and none of them falls back to the server's environment.
- **The value stays masked** in run history if it reaches a run another way (a response that prints it).
- **`SOVRIUM_PLATFORM_SSO_*` is still refused at declaration.**

The variables the server keeps for itself, one list shared with `postgres.secrets`:

| Group                              | Variables                                                                                                                                                                                |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Database and sessions              | `DATABASE_URL`, `DATABASE_READ_REPLICA_URLS`, `AUTH_SECRET`, `AUTH_ADMIN_PASSWORD`, `SOVRIUM_ENCRYPTION_KEY`                                                                             |
| Server and command line            | `INTERNAL_SCHEDULER_TOKEN`, `SOVRIUM_PREVIEW_TOKEN`, `SOVRIUM_METRICS_TOKEN`, `SOVRIUM_SEED_PASSWORD`, `SOVRIUM_DEV_PASSWORD`, `SOVRIUM_API_KEY`, `SOVRIUM_PREVIEW_API_KEY`              |
| Signatures                         | `SIGNATURE_SEAL_KEY`, `SIGNATURE_OTP_SECRET`                                                                                                                                             |
| Secret store and storage           | `VAULT_TOKEN`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `STORAGE_S3_ACCESS_KEY_ID`, `STORAGE_S3_SECRET_ACCESS_KEY` |
| AI, speech, mail and text messages | `AI_API_KEY`, `STT_API_KEY`, `SMTP_PASS`, `EMAIL_SES_ACCESS_KEY_ID`, `EMAIL_SES_SECRET_ACCESS_KEY`, `SMS_GATEWAY_TOKEN`                                                                  |
| Telemetry, browser and MCP clients | `OTEL_EXPORTER_OTLP_HEADERS`, `SOVRIUM_SECURITY_EVENTS_OTLP_HEADERS`, `BROWSER_CDP_URL`, `RENDERER_CDP_URL`, every `MCP_AUTH_TOKEN_*`                                                    |
| Addresses that may hold a login    | `SOVRIUM_EGRESS_PROXY`, `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `SMS_GATEWAY_URL`, `OFFICE_URL`, `RENDERER_URL`, `SIGNATURE_TSA_URL`                                                   |

**Still readable.** A setting that is no secret (`AI_MODEL`, `AI_PROVIDER`, `BASE_URL`, `SMTP_HOST`), and a provider's own key name, which an app legitimately holds an account under (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `BREVO_API_KEY`, `GITHUB_TOKEN`). An operator who runs a config someone else wrote gives the server its AI key as `AI_API_KEY`, which no config reads, rather than under the provider's name.

**Sign-in application secrets stay readable.** `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_SECRET`, `MICROSOFT_CLIENT_SECRET`, `SLACK_CLIENT_SECRET` and `GITLAB_CLIENT_SECRET` belong to the application the app registered with the provider, not to the server. The same registration signs people in and connects a calendar or a spreadsheet: the manual's first connection example reads `$env.GOOGLE_CLIENT_SECRET`, and so do three connections of the library. The value opens nothing of the server, is masked in run history as every secret variable is, and the server uses it only for the sign-in the config itself turns on. Sovrium Cloud's sign-in secret is another variable, refused at declaration.

**Addresses.** An address is reserved when a login it needs can only be written in the address itself: the outbound proxies, the text message gateway, the document engines and the timestamp authority. An address stays readable when its login has a variable of its own (`AI_BASE_URL`, `MCP_CLIENT_SERVERS`, `STORAGE_S3_ENDPOINT`), when a login in it refuses the start (`VAULT_ADDR`, `GEOCODER_URL`), or when it is public (`BASE_URL`, `MAP_TILES_URL`, `SENTRY_DSN`). `SOVRIUM_SEARCH_URL` is the one exception: released apps test whether it is set before they search, so it stays readable and the manual tells the operator to write no login in it.

**Unit contracts.** The list is closed under two tests: every variable of the environment model whose value is a credential, and every one whose value is an address, is either on it or named in the test with why it is not, so a new one cannot be added without the choice being made. The lookup every reader shares omits a reserved variable whether or not it is declared, and with or without a `default`. The refusal covers a reference inside `{{…}}` and inside a longer string.

### Implementation References

- **Schema**: `src/domain/models/app/env/`
- **Boot check**: `src/application/use-cases/config/validate-required-env-vars.ts`
- **Template**: `src/domain/models/app/automations/template.ts` (ENV_VAR_PATTERN)
- **Redactor**: `src/application/use-cases/automations/redact-secrets.ts`
- **Secret store**: a port beside the env lookup (`src/domain/models/app/env-reference-service.ts` builds the lookup; the store read is an infrastructure adapter), its variables in `src/domain/models/process-env/`; decision DEC-1467
- **Persistence boundary**: `src/application/use-cases/automations/run/step-executor.ts` (`buildStep`)

### Unit contracts (DEC-1470)

- **Validate**: a `fromStore` variable referenced under any prop of an `oauth2` connection, under a connection's token request, or under any trigger is refused, the message naming the variable and the place; under step props and `apiKey`, `bearer` and `basic` connection props it is accepted.
- **Code steps**: a run with a code step resolves every store variable read by any connection of the app; `context.actions` and the code's `$env` read the run's resolved lookup, never the process environment.
- **Single flight**: concurrent runs missing the cache for one `path` cause one store read; a failure answers each of them.
- **Console**: the environment page and its attention blocks report a `fromStore` variable as read from the store (with its `path#key`, never a value), not as missing.
- **`.env.example`** lists `VAULT_NAMESPACE`, `AWS_SESSION_TOKEN`, `SECRETS_AWS_ENDPOINT` and `SECRETS_TIMEOUT_MS` beside the other store variables.
- **Redaction**: a store value is masked as every secret variable is; it has no redactor of its own.

### What the manual says

- A variable read from the store is read inside a run only: by steps, by code steps and the connections they call, and by `apiKey`, `bearer` and `basic` connections.
- An `oauth2` connection and a trigger's key or signing secret read the environment, so they cannot read a store variable: validate says which one and where.
