# App-Scoped Connection Tokens

> **Feature Area**: Automations - Connections
> **Schema**: `src/domain/models/app/connections/props.ts` (`scope` field on `OAuth2PropsSchema`)
> **API Routes**: `GET /api/connections/:name/authorize`, `GET /api/connections/:name/callback`, `POST /api/admin/connections/:id/disconnect`

## US-AUTOMATIONS-CONNECTIONS-APP-SCOPED-TOKENS: App-Scoped Connection Tokens

**As a** developer,
**I want to** declare an OAuth2 connection with `scope: app` and have an operator authorize it once,
**so that** every automation can use it — including the unattended ones that run on a schedule, on an inbound webhook from a third party, or when an approval resumes hours later.

### Overview

`scope: app` describes a credential the **company** owns, not a person: the shared Slack bot, the team Google Drive, the billing provider. The operator clicks Connect once on the Admin Dashboard, consents in the browser, and from that moment the whole app can act as that identity.

The distinguishing property is that it must work with **no user in the request at all**. That is the normal condition for the automations app-scoped connections exist to serve:

| Trigger                        | Actor               | Why there is no user                                             |
| ------------------------------ | ------------------- | ---------------------------------------------------------------- |
| `cron`                         | none, by definition | `run-cron-automation.ts` passes `userId: undefined`              |
| `webhook` with no trigger auth | none                | `webhook-handler.ts` reads `session?.userId` from an anon caller |
| approval resume                | none at resume time | `resolve-automation-approval.ts` passes `userId: undefined`      |

### Two scopes, two refusals

`user` scope keeps refusing an actor-less run, and keeps refusing it in the same words — `connection <name>: no user context (cron/system trigger)`. A per-user credential genuinely cannot be chosen when there is no user, and choosing one anyway would let a cron job act as whichever employee happened to authorize first.

`app` scope runs with no user. When it has nothing to inject it says the operator-facing thing — **not connected — an administrator must connect it from the Connections page** — because that sends the reader to the one action that fixes it, while `no user context` sends them looking for a user who is not the problem.

**Neither scope ever falls back to the other's token**, in either direction. A member's personal Google account silently writing to the company spreadsheet — or the company credential silently acting as a member — is privilege confusion, not convenience.

### Token Storage

App-scoped tokens live in their own single-row-per-connection store rather than in `connection_tokens`, whose `user_id` is `NOT NULL` and `ON DELETE cascade`. Parking a company-wide credential under the row of whichever operator clicked Connect means **offboarding that operator silently deletes it** — weeks later, with nothing linking the two events.

| Property                               | `scope: app`                                      | `scope: user`                     |
| -------------------------------------- | ------------------------------------------------- | --------------------------------- |
| Rows                                   | One per connection                                | One per (connection, user)        |
| Keyed on                               | `connection_id`                                   | `connection_id` + `user_id`       |
| Who may authorize                      | An admin who may edit operations (others get 404) | Any authenticated user            |
| Survives offboarding of the authorizer | Yes                                               | N/A — the row _is_ that user's    |
| At rest                                | Encrypted, `v2:<keyId>:` envelope                 | Encrypted, `v2:<keyId>:` envelope |

### Who connects, replaces, disconnects and reads it

An app-scoped connection is the company's credential, so changing it is an operational write, like re-firing a run or re-pointing a link (DEC-1452 point 1):

- **Connecting, replacing and disconnecting** it (`GET /api/connections/{name}/authorize`, `DELETE /api/connections/{name}/disconnect`) need an admin who may edit operations, the read-only admin tier excluded, and, where the app sets `auth.passkeys.requireForAdmin`, a session opened with a passkey.
- **Reading its status** (`GET /api/connections/{name}/status`) is a read: any admin tier may, the read-only tier included, with the same passkey rule as every admin read. The status it reads is the shared token's, the same for every reader.
- Everyone else is answered `404`, as if the connection did not exist.

### Upgrade Path

An installation that authorized an app-scoped connection **before** shared-token storage existed has its credential in `connection_tokens` under the authorizing operator's `user_id`. The server adopts it into the shared store, so its automations keep working with nothing for the operator to do.

The adoption runs when the server starts, not in a SQL migration. `scope` lives in app config, not in the database, so a migration cannot tell which existing rows belong to app-scoped connections and which are genuine per-user tokens it must not touch. See `APP-AUTOMATION-CONNECTION-110`.

### Scope of this story

Operator-OAuth only. Service-account and JWT-bearer (RS256) machine credentials are explicitly **not** in scope; an app-scoped connection is always something a human consented to once in a browser.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                           | Status |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-CONNECTION-101 | A cron-triggered automation injects the shared app token in the outbound `Authorization: Bearer` header (verifiable on the wire)                                                                                                                    | ✅     |
| APP-AUTOMATION-CONNECTION-102 | An unauthenticated webhook trigger injects the shared app token                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-CONNECTION-103 | An app-scoped connection with no shared token refuses with "not connected — an administrator must connect it", never "no user context"                                                                                                              | ✅     |
| APP-AUTOMATION-CONNECTION-104 | A `scope: user` connection on a cron trigger still refuses with the exact legacy message `no user context (cron/system trigger)`                                                                                                                    | ✅     |
| APP-AUTOMATION-CONNECTION-105 | The shared app token is encrypted at rest under the versioned envelope and round-trips through `decryptToken`                                                                                                                                       | ✅     |
| APP-AUTOMATION-CONNECTION-106 | Concurrent actor-less automations sharing an expired app token coalesce into exactly ONE upstream `/token` refresh                                                                                                                                  | ✅     |
| APP-AUTOMATION-CONNECTION-107 | A permanent 4xx refresh deletes the shared token row and the dashboard row action returns to `connect` with `tokenCount` 0                                                                                                                          | ✅     |
| APP-AUTOMATION-CONNECTION-108 | Admin authorize → callback on an app-scoped connection writes the shared row, ZERO rows in `connection_tokens`, and `tokenCount` reads 1                                                                                                            | ✅     |
| APP-AUTOMATION-CONNECTION-109 | Disconnecting an app-scoped connection clears the shared token, and actor-less automations then refuse with the operator-facing message                                                                                                             | ✅     |
| APP-AUTOMATION-CONNECTION-110 | An app-scoped connection authorized BEFORE shared-token storage existed keeps working after the upgrade, with no operator intervention                                                                                                              | ✅     |
| APP-AUTOMATION-CONNECTION-131 | An app-scoped connection is connected, replaced and disconnected only by an admin who may edit operations, with the passkey the app requires for admins, while a read-only admin reads its shared status as connected and is answered 404 elsewhere | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/connections/props.ts` (`scope` field on `OAuth2PropsSchema`)
- **Parent story**: [US-AUTOMATIONS-CONNECTIONS-OAUTH2-FLOW](oauth2-flow.md)
- **Sibling story**: [US-AUTOMATIONS-CONNECTIONS-PER-USER-TOKENS](per-user-tokens.md)
- **Admin gate on authorize**: `src/presentation/api/connections/routes.ts` (`effectiveScope`)
- **Injection path**: `src/application/use-cases/automations/action-handlers/auth-headers.ts` (`resolveOAuth2AccessToken`)
- **Actor-less trigger sites**: `run-cron-automation.ts`, `resolve-automation-approval.ts`, `presentation/api/automations/webhook-handler.ts`
- **Shared token storage**: `system.connection_app_tokens` (both dialects)
- **E2E specs**: `specs/automations/connections/app-scoped-tokens.spec.ts`
