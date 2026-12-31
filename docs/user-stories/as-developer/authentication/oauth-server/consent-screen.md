# OAuth Server — The Consent Screen a Person Actually Reaches

> **Feature Area**: Authentication - OAuth Server Mode (consent screen)
> **Schema**: none (engine behaviour; route `src/presentation/api/auth/oauth-consent-routes.ts`)
> **E2E Specs**: `specs/authentication/oauth-server/consent-screen.spec.ts`

---

## Overview

The parent story (`US-AUTH-OAUTH-SERVER`, -041…-044) says what the consent screen shows. Most of its specs run on PostgreSQL and reach the library's consent endpoint without opening the page. This story walks the page the way a person does, on SQLite, the engine an app runs on by default, for a registered client and for a client identified by its metadata document. It also holds the screen to the tools: the tables and manual automations it names are exactly those whose tools the client will be offered.

---

## US-AUTH-OAUTH-SERVER-CONSENT-SCREEN: Connect a client through the consent screen on any engine

**As a** developer whose app runs on the default SQLite database,
**I want to** a person to connect Claude, or any OAuth client, by signing in and clicking Allow on the consent screen,
**so that** the connection works on the engine the app runs on, and the screen promises exactly the reach the client gets.

### How It Works

- **Every engine.** The consent screen reads the client's registered redirect URIs from the client table. On SQLite the sign-in library stores each list column as JSON text inside a JSON column; the screen reads that shape as the library does (DEC-1724). Nothing is migrated.
- **The whole way.** Consent screen, Allow, the code on the redirect URI, the token, a refresh, and a call to the MCP endpoint with the token, on SQLite.
- **The tools decide.** The screen names a table if and only if `tools/list` would offer the signed-in account a tool of it (DEC-1717, amended): the tools' row and field checks included.
- **The full list is the grant** (DEC-1741). With no AI-specific key left, every table the account reaches is named, and beneath them every manual automation the account may start (the trigger route's rule). The list is not shortened: it is what the person is granting. The access choice below it (`connection-access.md`) then says what the client may do there; a "read only" connection is offered the read tools of those tables and no automation.

- **One organisation per connection** (DEC-2028; DEC-2040, points 85 and 87). In an app declaring `auth.organizations`, the screen names the organisation the client will work in. A person of several chooses one there, each time the client asks, and the tables, automations and access it lists are those of the one chosen. The connection and every token of it are tied to that organisation, whichever one she works in later, and stop when she leaves it. It holds for an administrator too, on every surface: a connection never reads as staff do (DEC-2040).

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                                                                                                                                                       | Status |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-OAUTH-SERVER-049                       | On SQLite, a person signed in to an app opens the authorize link of a registered client, sees the consent screen naming its registered redirect origin, clicks Allow, and the client exchanges the code for a token and refreshes it                            | ✅     |
| APP-AUTH-OAUTH-SERVER-050                       | On SQLite, a person connects a client identified by its metadata document through the consent screen ("Identified by" its host), and the token it obtains lists the MCP tools                                                                                   | ✅     |
| APP-AUTH-OAUTH-SERVER-051                       | The consent screen names a table if and only if the AI tools offer the signed-in account a tool of it: a table whose read the role passes but none of whose fields it may read is not named, and neither is a table out of its reach                            | ✅     |
| APP-AUTH-OAUTH-SERVER-076                       | The consent screen never shows or loads the logo a client names for itself (`logo_uri`): it names the client in text, no image points at the logo, and neither the browser nor the server asks the client's host for it                                         | ✅     |
| APP-AUTH-OAUTH-SERVER-078                       | With no AI-specific key in the config, the consent screen names every table the signed-in account reaches and every manual automation it may start, and no automation it may not start                                                                          | ✅     |
| APP-AUTH-OAUTH-SERVER-081                       | On an instance whose operator set `MCP_ENABLED=true` with `MCP_TRANSPORT=stdio`, which serves no AI tool over HTTP, the consent screen names no table and no automation, as when MCP is off                                                                     | ✅     |
| APP-AUTH-OAUTH-SERVER-083                       | In an app serving several organisations, the consent screen names the organisation of a person who has one, and lets a person of two choose; the token reads that one's records and never the other's                                                           | ✅     |
| APP-AUTH-OAUTH-SERVER-084                       | A connection keeps its organisation when the person switches to another, through a refresh of its token, and appears with its name in her connected apps                                                                                                        | ✅     |
| APP-AUTH-OAUTH-SERVER-085                       | When the person leaves the organisation or it closes, the connection's token answers 401 and its refresh is refused with `invalid_grant`, while her connection to the other organisation still works                                                            | ✅     |
| APP-AUTH-OAUTH-SERVER-086                       | A consent naming an organisation she does not belong to is refused and sends no code, and a person of no organisation is told she has none, with no Allow button                                                                                                | ✅     |
| APP-AUTH-OAUTH-SERVER-087                       | A client an administrator connected to one organisation reads that one alone, and never becomes a client of them all: it reads nothing once that one is closed, and answers 401 once she belongs to it no longer                                                | ✅     |
| APP-AUTH-OAUTH-SERVER-088                       | A client an administrator connected to one organisation reads that one alone when it asks as a page of the console does                                                                                                                                         | ✅     |
| APP-AUTH-OAUTH-SERVER-089                       | A person who owns one organisation and is a member of another sees on the consent screen what the client may do in the one named beside "Allow", the list following her choice, whichever she works in at that moment; the connection is given that and no more | ✅     |
| APP-AUTH-OAUTH-SERVER-090                       | For a person of two organisations, each of her connections names the tables and automations it reaches in its own organisation, in her connected apps and in the account API, whichever organisation she works in at that moment                                | ✅     |
| APP-AUTH-OAUTH-SERVER-CONSENT-SCREEN-REGRESSION | A person connects a registered client and Claude through the consent screen on SQLite, and the screen names only the tables the tools offer                                                                                                                     | ✅     |

### Implementation Notes

- **SQLite list columns.** `oauth_client` (`redirect_uris`, `post_logout_redirect_uris`, `grant_types`, `response_types`, `scopes`, `contacts`, `client_credentials_scopes`), `oauth_consent.scopes`, and `scopes`, `resources`, `requested_user_info_claims` of both token tables hold a JSON string of a JSON array. One decoder reads them in Sovrium's own code; the library's reads already work.
- **Engine per call.** The specs boot SQLite with `startServerWithSchema(app, { databaseEngine: 'sqlite' })`; a metadata-document client needs the spawned server the file runs by default (`specs/fixtures/metadata-document-host.ts`).

- **No client logo (-076).** A client's logo would be a request to a host it chose at the moment a person decides, mixed content, and a borrowed brand for an unverified client. DEC-1737.

- **What the screen shows (-083, -086).** The organisation is in the element of test id `oauth-consent-organization`: her one organisation by name, or one radio button per organisation when she has several, each named after it. A person of none sees `oauth-consent-no-organization` and no Allow button.
- **What the decision sends.** `POST /api/auth/oauth2/consent` accepts `organization`, the id chosen. One she does not belong to answers 404, as an unknown one does.

### Implementation References

- **Decisions**: DEC-1724, DEC-1717 (amended), DEC-1741, DEC-2028 (`docs/user-stories/decisions.md`)
- **Consent route**: `src/presentation/api/auth/oauth-consent-routes.ts` (`aiTablesFor`)
- **Client read**: `src/infrastructure/database/repositories/auth/oauth-server-repository-live.ts` (`toRedirectUris`, `findAccessToken`)
- **SQLite columns**: `src/infrastructure/database/drizzle/schema-sqlite/auth-tables.ts`
- **The tools' reach**: `src/presentation/api/mcp/table-tool-reach.ts` (`callerListsTable`, `listedTableFor`)
- **Parent story**: `US-AUTH-OAUTH-SERVER` (`docs/user-stories/as-developer/authentication/oauth-server.md`)

---

## Coverage Summary

| User Story                          | Title                                                     | Spec Count        | Status   |
| ----------------------------------- | --------------------------------------------------------- | ----------------- | -------- |
| US-AUTH-OAUTH-SERVER-CONSENT-SCREEN | Connect a client through the consent screen on any engine | 14 + 1 regression | Complete |
