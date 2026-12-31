# Secrets and the env block

## Contents

- Where a secret may live
- The env block
- What `$env` resolves, and what it never does
- Connections
- Secrets that are data: write-only fields
- The two deployment secrets
- The signing variables
- Backups
- Checks

Manual: `sovrium docs automations/automation-env-vars`, `sovrium docs automations/automation-connections`, `sovrium docs operations/security-hardening`, `sovrium docs cli-api/cli-admin`, `sovrium docs cli-api/backup-restore`, `sovrium docs operations/signing-keys`.

## Where a secret may live

Only in the environment: `.env` (never committed; its names listed in `.env.example`), or the host's secret store. Never inline in the config, in an ordinary record field (a write-only field is the exception, below), in a template, in a code step's source, in a URL, or in a commit message. An inlined value is an ordinary string: run history, step outputs and the configuration views print it. A value resolved from `$env` is masked in all of them.

## The env block

Every `$env.NAME` the config uses is declared in the top-level `env` block; an undeclared one refuses to boot and to validate, and `sovrium validate` names it.

```yaml
env:
  - { key: STRIPE_SECRET, description: Stripe API secret }
  - { key: SLACK_WEBHOOK_URL, description: Slack incoming webhook, required: false }
  - { key: REGION, description: Default region, required: false, default: eu-west, secret: false }
```

- `required` defaults to `true`: a required variable with no value and no `default` stops the boot, naming the key.
- `secret` defaults to `true`: a `default` is redacted wherever the configuration is shown to an operator. Set `secret: false` only for a harmless default (a region, a port, a public URL).
- Masking skips a secret shorter than six characters inside other text. Keep real credentials six characters or longer.
- A key starting with `SOVRIUM_PLATFORM_SSO_` is refused: it would expose a platform secret to every automation.

## What `$env` resolves, and what it never does

`$env.NAME` is resolved in the configuration you wrote, before any `{{…}}` template is filled. Text arriving from outside (a webhook body, a form answer, a record field, a step's output) that contains `$env.STRIPE_SECRET` stays those characters; data can never read a secret by naming it. A code step reads variables from `context.env`, never by building a `$env.` string.

## Connections

Credentials for an external service go in a connection under the top-level `connections` list, referenced as `$connection.NAME`, with every secret value an `$env.NAME`. Stored OAuth tokens are encrypted with the encryption key and never shown in the console or an export. An app-wide OAuth connection is shared by every automation that names it, including runs no person started.

## Secrets that are data: write-only fields

A secret that belongs to a record (one client secret per hosted app, one API token per customer) cannot live in `.env`. Keep it in a `single-line-text` or `long-text` field with `writeOnly: true`, and `encrypted` on a `long-text` field to keep it out of a database dump. No read returns it, to any role; pages and edit forms see only whether it is set. Manual: `sovrium docs fields/text-fields`.

Two options hand the value to an automation, and both deserve a review line of their own:

- `revealWriteOnly` on a webhook authenticating a machine, which answers the value to that caller.
- `revealWriteOnly` on a manual trigger beside `requiredRole`, which lets a run a person started read the value. Every road that starts it is held to the role, an MCP token whose owner holds the role included, and each reveal is recorded in the audit trail with the starter and the field names. Manual: `sovrium docs automation-triggers/trigger-manual-chained`.

Sovrium masks what it keeps and answers (the run history, step outputs, approval messages), but a revealing automation holds the real value: a step can send it out, write it to another field, transform it past the mask, or print it from a `code` step's console into the server log. Grant the option only to automations trusted as written, and review them as you would a script holding the secret.

## The two deployment secrets

- **The encryption key**: `SOVRIUM_ENCRYPTION_KEY`, or the `encryption-key` file Sovrium writes in the data directory when it is unset. It protects stored connection credentials. `sovrium secret generate encryption` prints a fresh one. Lose it and stored tokens are unreadable; back it up apart from the database.
- **`AUTH_SECRET`**: the session-signing secret, derived from the encryption key unless set. Leave it unset unless you need to rotate sessions and credentials separately. A new one signs everyone out and invalidates signed links.

Rotating either has a cost (people sign in again, integrations reconnect). Plan it; do it at once after a leak.

## The signing variables

An app with a signing flow reads up to four more, all optional except one:

- **`SIGNATURE_OTP_SECRET`**: required as soon as one flow declares `verify`, at least 32 characters; the server refuses to start without it and names the flow. A new one makes every code already sent fail; signers ask for another.
- **`SIGNATURE_SEAL_KEY`** with **`SIGNATURE_SEAL_CERT_CHAIN`**: the organisation's seal, both or neither. The key is a private key in clear: keep it in the host's secret store, never in a file the app's directory holds or a backup copies unencrypted. An encrypted or too weak key refuses the start with the reason.
- **`SIGNATURE_TSA_URL`**: a timestamp authority, which anchors the evidence outside the server. Without one, whoever runs the server could rewrite a request's evidence whole; say so to the operator rather than presenting the evidence as proof against the operator.

A self-signed seal is shown as untrusted by PDF readers. That is a trust choice for the operator, not a vulnerability; report it as such.

## Backups

A `sovrium backup` archive holds every row and, when the key lives in the data directory, the key file: whoever holds it can decrypt stored credentials and, unless `AUTH_SECRET` is set separately, sign a session as any user. Encrypt archives before they leave the machine, restrict who reads them, keep them off shared drives, and test a restore.

## Checks

```
- [ ] grep the config tree for key-shaped strings (sk_, pk_, ghp_, xox, Bearer, password:) → none
- [ ] every $env.NAME in the config is declared in env → sovrium validate passes
- [ ] git ls-files | grep -E '(^|/)\.env' → only .env.example
- [ ] every env entry holding a credential keeps secret at its default
- [ ] the console's environment page lists no declared variable without a use (safe to remove)
- [ ] the encryption key exists in a second, offline place
- [ ] each automation naming revealWriteOnly → read step by step: no step sends, copies, transforms or prints the value beyond its purpose
- [ ] a flow with verify → SIGNATURE_OTP_SECRET set; a seal key → held in the secret store, not on disk beside the app
```
