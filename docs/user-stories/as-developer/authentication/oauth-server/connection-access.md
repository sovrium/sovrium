# OAuth Server — What a Connected AI Client May Do

> **Feature Area**: Authentication - OAuth Server Mode (connection access)
> **Schema**: none (engine behaviour; the consent screen, the connected apps page and the MCP token check)
> **E2E Specs**: `specs/authentication/oauth-server/connection-access.spec.ts`

---

## Overview

The person who connects an AI client chooses, on the consent screen, whether it may only read or may also change what her account can, and changes that choice later on the connected apps page, as an API key can be minted to read only. The sign-in library's own endpoints that change or delete a consent end its tokens as the page does.

---

## US-AUTH-OAUTH-SERVER-CONNECTION-ACCESS: Choose whether a connected AI client may change anything

**As a** person connecting Claude, or any AI client, to her account on an app,
**I want to** choose whether it may only read or may also change what my account can, and change my mind later without reconnecting,
**so that** I can let an assistant look at my data without handing it the power to edit or create records.

### How It Works

- **The question.** The consent screen asks what the client may do: "Read only" or "Read and change". "Read only" is chosen when the screen opens. An account the AI tools let change nothing is not asked; the screen says the client will only read.
- **The rule.** A read-only connection is offered, and may call, only the tools that change nothing: the same rule as a read-only API key. A tool that changes something answers as a tool the server does not have.
- **Reach is an intersection** (DEC-1741). With no AI-specific key in the config, what a connection reaches is the account's role permissions intersected with this choice: "read and change" reaches everything the account may do through the records API and the automation trigger route; "read only" reaches the tables the account may read, and no manual automation, since an automation is never read-only.
- **It belongs to the connection.** The choice is stored with the consent, not in the token, and read on every MCP call. A refresh keeps it; a change takes effect on the client's next call.
- **Seen and changed in one place.** The connected apps page shows it on each row and changes it there, asking before widening. The account API answers it as `access` (`read` or `full`, the words of an API key's scope) and changes it with `PATCH`. The operator's list shows it and does not change it.
- **Connections made before.** A consent with no choice recorded reads and changes, which is what the screen promised when it was given. A new Allow that arrives with no valid choice (a tab opened before the choice existed, a hand-made request) is recorded read only, the screen's own starting choice; she can widen it on the connected apps page.
- **The screen claims nothing the choice can narrow.** The sentence above the tables says where the client acts, through the AI tools on the tables listed; only the choice says what it may do.
- **Read whole or refused** (DEC-2107). A consent holding a name the endpoint does not know (`acces`, `scopes`, `organisation`, `tables`) answers 400 and sends no code, and a `PATCH` of a connection holding one answers 400 and changes nothing. The endpoint knows `accept`, `oauth_query`, `scope`, `claims`, `access` and `organization`. `scope` and `claims` are how an Allow gives less than the client asked for: `scope: "openid"` for a client that also asked to stay connected and for the console gives neither. A missing `access`, or a value it does not know, is still recorded read only. The consent screen and the connected apps page post none but the names listed.
- **One door.** The library's `delete-consent` and `update-consent` answer 404; ending or changing a connection goes through the engine, which ends tokens too.

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                                                                                                                                                                                                                                                 | Status |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-OAUTH-SERVER-ACCESS-001                   | The consent screen asks whether the client may read only or read and change, read only chosen to start with, and a read-only connection is offered and may call only the tools that change nothing                                                                                                        | ✅     |
| APP-AUTH-OAUTH-SERVER-ACCESS-002                   | A person who chooses read and change connects a client that is offered and may call the tools that change what her account can change                                                                                                                                                                     | ✅     |
| APP-AUTH-OAUTH-SERVER-ACCESS-003                   | A read-only connection stays read only after the client refreshes its token, and a connection that may change stays so                                                                                                                                                                                    | ✅     |
| APP-AUTH-OAUTH-SERVER-ACCESS-004                   | The connected apps page, the account API and the operator list each say whether a connection may read only or read and change                                                                                                                                                                             | ✅     |
| APP-AUTH-OAUTH-SERVER-ACCESS-005                   | A person changes what a connection may do on the connected apps page, without reconnecting, and the client sees the change on its next call with the token it holds                                                                                                                                       | ✅     |
| APP-AUTH-OAUTH-SERVER-ACCESS-006                   | The account API changes what one of the caller's connections may do, refuses a value it does not know, and answers another person's connection or an unknown id with the same 404                                                                                                                         | ✅     |
| APP-AUTH-OAUTH-SERVER-ACCESS-007                   | An account the AI tools let change nothing is asked no question, its connection is read only, and it stays read only when the account is later allowed to change                                                                                                                                          | ✅     |
| APP-AUTH-OAUTH-SERVER-ACCESS-008                   | A new consent that reaches the server with no valid choice is recorded read only, and a consent left holding no choice at all, as an Allow interrupted after the sign-in library wrote it leaves one, also reads only                                                                                     | ✅     |
| APP-AUTH-OAUTH-SERVER-ACCESS-009                   | The sign-in library's own endpoints that delete or change a consent answer 404, its read of the caller's consents still answers, and the connection keeps working                                                                                                                                         | ✅     |
| APP-AUTH-OAUTH-SERVER-ACCESS-010                   | The consent screen's sentence about what the client reaches names where it acts and never what it may do, so with read only chosen to start with nothing above the choice says the client will change anything                                                                                            | ✅     |
| APP-AUTH-OAUTH-SERVER-ACCESS-011                   | An account whose only way to change something through the AI tools is a manual automation, not a table tool, is asked what the client may do, and a read-only connection is not offered that automation                                                                                                   | ✅     |
| APP-AUTH-OAUTH-SERVER-ACCESS-012                   | When a client asks for the consent screen again, the screen starts on the access the connection already has and says so, so Allow keeps a read-and-change connection as it is                                                                                                                             | ✅     |
| APP-AUTH-OAUTH-SERVER-ACCESS-013                   | The sign-in library's read of one consent by id answers 404 for the caller's own consent, another person's and an id nobody holds alike, so it tells no one which consent ids exist                                                                                                                       | ✅     |
| APP-AUTH-OAUTH-SERVER-ACCESS-014                   | A consent holding a name the endpoint does not know is refused with 400 saying which name and sends no code; one giving less than the client asked for, by the names it has, gives that and no more; a change of what a connection may do holding an unknown name is refused with 400 and changes nothing | ✅     |
| APP-AUTH-OAUTH-SERVER-CONNECTION-ACCESS-REGRESSION | A person connects one client read only and one to read and change, sees both on the connected apps page, widens the first, and each client gets what she chose                                                                                                                                            | ✅     |

### Implementation Notes

- **Where the choice lives.** On the consent, in an engine-owned column or table keyed by the consent, never in a scope. Values: `read`, `full`. A consent with none recorded reads `read` (fail safe, DEC-1729 A5); the migration that adds the column records every consent given before it as `full`, on both dialects (`MIGRATION-POPULATED-UPGRADE-004` for PostgreSQL; the SQLite half is a case in `src/infrastructure/database/drizzle/migrate-upgrade-path.test.ts`).
- **Carrying it.** The consent screen posts the choice with Allow (`access`). The engine records it before or with the library's consent; a consent POST without a valid `access` (absent or unknown) records `read` (DEC-1729 A1).
- **Reading it.** The MCP token check already reads the consent (connection standing). It also sets the caller's `readOnly` from it, so `tools/list` and `tools/call` apply the read-key rule unchanged.
- **The viewer case.** "Changes nothing" is judged as the tools judge it (DEC-1729 A3): the tools `tools/list` would offer the account on a read-and-change connection hold none that `read-key-tools.ts` counts as changing something. Every family counts: table writes, manual automations, and any family added later (action templates are not tools, DEC-1741). Such an account's connection is stored `read`.
- **A re-consent.** A consent screen opened for a client the person already connected starts on that connection's access and says so (DEC-1729 A4); the viewer case still overrides it.
- **Changing it.** `PATCH /api/account/connected-apps/{id}` with `{ "access": "read" | "full" }` answers the updated row; 400 for another value; 401 without a session; the canonical 404 for an id that is not one of the caller's connections. On the page, widening asks first ("Allow changes"), narrowing does not.
- **Unknown names.** Judged in the engine's own consent door (`src/presentation/api/auth/oauth-consent-doors.ts`), which every app has; the organisation hook runs only where `auth.organizations` is declared.
- **Closed doors.** `POST /api/auth/oauth2/delete-consent`, `/update-consent` and `GET /api/auth/oauth2/get-consent` (one consent by id, DEC-1729 A6) answer the canonical 404 for every caller. `GET /api/auth/oauth2/get-consents` stays.

### Implementation References

- **Decisions**: DEC-1729 and DEC-2107 (`docs/user-stories/decisions.md`), DEC-1725, DEC-1726 A4 point 4
- **Read-only rule**: `src/presentation/api/mcp/read-key-tools.ts`, `src/presentation/api/mcp/tool-visibility.ts`
- **Token check**: `src/presentation/api/mcp/auth.ts`, `src/presentation/api/runtime/oauth-caller-standing.ts`
- **Consent screen**: `src/presentation/api/auth/oauth-consent-routes.ts`, `src/presentation/render/page/oauth-consent-document.ts`
- **Connected apps**: `src/presentation/api/auth/oauth-connected-apps-routes.ts`, `src/domain/models/api/auth/connected-apps/connected-apps.ts`
- **Operator list**: `src/domain/models/api/admin/mcp/connected-clients.ts`
- **Sibling story**: `US-AUTH-OAUTH-SERVER-CONNECTED-APPS` (`connected-apps.md`)

---

## Coverage Summary

| User Story                             | Title                                                    | Spec Count        | Status   |
| -------------------------------------- | -------------------------------------------------------- | ----------------- | -------- |
| US-AUTH-OAUTH-SERVER-CONNECTION-ACCESS | Choose whether a connected AI client may change anything | 14 + 1 regression | Complete |
