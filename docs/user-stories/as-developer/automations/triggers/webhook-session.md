# Webhook Session Authentication and `trigger.user`

> **Feature Area**: Automations - Triggers
> **Schema**: `src/domain/models/app/automations/trigger/webhook.ts` (`auth.type: session`, `auth.requiredRole`, `auth.runAs`)
> **E2E Specs**: `specs/automations/triggers/webhook-session.spec.ts`
> **Decision**: DEC-335, DEC-879 (`auth.runAs: system`), DEC-1539 Amendment A3 (a cookie with no sign of its origin)
> **Status**: `[x]` Complete

## US-AUTOMATIONS-TRIGGERS-WEBHOOK-SESSION: A webhook only signed-in callers can run, that knows who called

**As a** developer exposing an automation to my own users' tools — a CLI, a script, a button on a page,
**I want to** require a Sovrium identity on the webhook (a session cookie or a user's API key) instead of a secret shared with one sender, and read who called inside the run,
**so that** each user calls with their own credential, the run's record writes are attributed to them, and nobody can claim to be somebody else by what they post.

### Overview

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  apiKeys: true
automations:
  - name: deploy
    trigger:
      type: webhook
      method: POST
      auth: { type: session, requiredRole: member }
    actions:
      - name: record
        type: record
        operator: create
        props:
          table: deployments
          data: { title: '{{trigger.data.body.title}}', caller_id: '{{trigger.user.id}}' }
          runAs: triggering-user
```

| Request                                                                    | Answer                                                               |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| No credential, an unknown `x-api-key`, an expired session                  | `404`, no run row — the same answer as a webhook that does not exist |
| A valid session cookie or `x-api-key` whose user lacks `requiredRole`      | `404`, no run row                                                    |
| A valid session cookie or `x-api-key` (and the role, when one is required) | The run, with `trigger.user = { id, role }` of that user             |

- **`requiredRole`** is judged as a manual trigger's `requiredRole` is (an admin-equivalent role satisfies any requirement). Omitted, any signed-in user may call. It is refused on every other `auth.type`.
- **`session` needs an `auth` block on the app**; a session webhook in an app nobody can sign in to is refused at `validate`.
- **On a webhook that is not `session`, only an API key names the caller.** A public webhook called with a key (and no session cookie) names the caller too; an anonymous call names nobody (`{{trigger.user.id}}` renders empty and `runAs: triggering-user` falls back to the system actor). A session cookie names nobody there, because a browser sends it with every request to the app, whoever asked for it. Only a `session` webhook takes its caller from a cookie.
- **A cookie-carrying call another site sent is refused.** On a deployment whose transport is not relaxed (an https canonical origin), any call to a webhook, whatever its method, that carries the session cookie and is marked `Sec-Fetch-Site: cross-site` or names a foreign `Origin` answers `403` before any run starts. A `GET` that carries the session cookie but neither an `Origin` nor a `Sec-Fetch-Site` header is refused `403` the same way, since every browser in support sends one of the two with a link it follows (DEC-1539 Amendment A3). The same call from the app's own pages, and a server-to-server call with neither a cookie nor browser headers, are served.
- **The body cannot set it.** Body scalars are flattened into `trigger.data`, where the body wins a key collision; `trigger.user` is a top-level key of the trigger context, outside `trigger.data`, so a posted `user` field is only ever `trigger.data.body.user` / `trigger.data.user`.
- **404, not 401.** The four shared-secret modes answer `401` on a bad secret; `session` answers `404`, because an identity-gated endpoint must not confirm its own existence to someone who cannot use it.

- **A machine's run may act as the system: `auth.runAs: system`** (DEC-879). A machine reporting with its own API key and a dedicated role (`requiredRole: node`) may need to write rows its role deliberately holds no grant on — a grant would also open the records API to it. With `runAs: system` its run uses the system's authority, while `trigger.user` still names it so the run attributes its writes. Accepted only beside a `requiredRole` other than the app's default sign-up role, and refused at `validate` without one, beside the sign-up role, or on any other `auth.type`. It applies only to a caller presenting an API key: a session cookie — with or without a key beside it — still runs as the person. Only an admin reads the runs of such a webhook, a cookie caller's run included, and `respondImmediately: true` changes none of this (SESSION-010 to -014).

The caller is `trigger.user` = `{ id, role, email, name }` (DEC-577, `-008`): the email and the name of the account the session or the key belongs to, so a release note can address the person who shipped, as a record trigger and a form trigger can.

### Acceptance Criteria

| Spec ID                                           | Criterion                                                                                                                                                                                                                                                                          | Status |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-001        | An anonymous caller or an unknown key gets 404 and no run, while a signed-in caller runs it                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-002        | A call with a member API key runs as that member: `trigger.user` names them and `runAs: triggering-user` writes as them                                                                                                                                                            | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-003        | A call carrying a session cookie runs as the signed-in user                                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-004        | `requiredRole: admin` refuses a member with 404 and no run, and runs for an admin                                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-005        | A `user` object posted in the body neither passes the role gate nor changes `trigger.user`                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-006        | A webhook without auth still names a caller who presents a key, and names nobody for an anonymous call or a call carrying only a session cookie                                                                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-007        | `validate` refuses a session webhook in an app without auth and a `requiredRole` on another auth type                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-008        | The run reads the caller's email and name on `trigger.user` beside the id and role                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-009        | A `session` webhook runs as its caller, started by hand: a member reads and changes only the records she may, a record hidden from her answers as one that does not exist, and she reads the run it started                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-010        | A `session` webhook declaring `runAs: system` runs as the system for a caller presenting an API key, writing where its role holds no grant, while `trigger.user` names the caller and only an admin reads the run                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-011        | A `session` webhook declaring `runAs: system` still runs as the person for a caller signed in with a session cookie, with or without a key beside it                                                                                                                               | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-012        | `validate` refuses `runAs: system` without a `requiredRole`, beside the role every sign-up receives, and on a webhook whose auth is not `session`                                                                                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-013        | A run that a caller signed in with a session cookie started on a `session` webhook declaring `runAs: system`, acting as her, is read by an admin only: she gets 404 on it and does not find it listed                                                                              | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-014        | A `session` webhook answering immediately and declaring `runAs: system` runs as the system for a caller presenting an API key, writing where its role holds no grant, and only an admin reads the run                                                                              | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-015        | On a public deployment, a signed-in visitor’s cookie-carrying `GET` to a webhook that another site sent (marked cross-site, or naming a foreign `Origin`) is refused `403` and starts no run, while the same `GET` from the app’s own pages and a server-to-server call are served | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-016        | On a public deployment, a signed-in visitor's cookie-carrying `GET` to a webhook that names neither an `Origin` nor a `Sec-Fetch-Site` is refused `403` and starts no run, while the same `GET` without the cookie is served                                                       | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-017        | A protected webhook judges the caller before the method: a caller who may not run it gets the answer it gets on the method the webhook takes, whatever method she sends, and only a caller it admits learns which method it takes                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SESSION-REGRESSION | A deploy intake admits only identified callers, attributes their writes, and cannot be spoofed                                                                                                                                                                                     | ✅     |

### E2E Spec File

- `specs/automations/triggers/webhook-session.spec.ts`

### Implementation References

- **Schema**: `src/domain/models/app/automations/trigger/webhook.ts` — `auth.type: session`; `auth.requiredRole` (string, the manual trigger's vocabulary).
- **Gate**: `src/presentation/api/automations/webhook-auth.ts` (a `session` branch that resolves the session from the cookie or `x-api-key` and answers 404) and `webhook-handler.ts` (the refusal is `webhookNotFound`, not `webhookUnauthorized`, and it runs before any run row is created).
- **Trigger data**: `src/application/use-cases/automations/resolve-trigger-data.ts` — `user` is a top-level key of `buildAutomationContext`, and the code sandbox's trigger view (`buildCodeTriggerView`) exposes it the same way.
- **Role decision**: the manual trigger's role evaluation (`src/domain/models/app/automations/manual-trigger-role-service.ts`).
- **Config refusals**: the two `validate` rules of `-007`, in the AppSchema filter.
- **`runAs: system`** (`-010` to `-012`): the run-starter decision that makes a `revealWriteOnly` run act as the system for an API-key caller (`run-starter-service.ts`, `webhook-sync-response.ts`) holds this option too; the `validate` refusal follows the `revealWriteOnly` caller rule (`trigger-reveal-validation.ts`); run visibility is the runs API's read gate.
