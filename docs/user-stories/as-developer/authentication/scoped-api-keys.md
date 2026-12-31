# Scoped API Keys

> **Feature Area**: Authentication - API Keys
> **Schema**: no app schema (a scope is chosen per key at run time, DEC-1694 point 1); wire contract `src/domain/models/api/auth/api-keys/api-keys.ts` (`apiKeyScopeSchema`), plugin wrapper `src/infrastructure/auth/better-auth/plugins/api-key.ts`
> **API Routes**: `POST /api/auth/api-key/create` (`scope`), `GET /api/auth/api-key/list`, `GET /api/auth/api-key/get`
> **E2E Specs**: `specs/authentication/scoped-api-keys.spec.ts`
> **Status**: `[x]` Complete (DEC-1694, DEC-2028, DEC-2040, DEC-2107)

---

## Context

**The need.** A person who connects an AI client or a script to the app wants that credential to do less than she can: read and list only, or only through `/mcp`. Without a limit, a key carries its owner's full, live role on every surface (`api-keys.md`, D10 and D11).

**Why existing pieces are not enough.**

- A dedicated low-role account per member breaks row rules keyed on `$currentUser.id` (her own rows) and doubles the accounts.
- The config does not narrow an AI: an AI connected to an account does exactly what that account may do (DEC-1741). Narrowing is the person's own choice about one credential, which is what a scoped key is.
- A custom role applies to the person, not to one credential.
- Reading every owner's rows needs an admin-equivalent role, so no role is "reads everything, writes nothing" (`row-level-top-role-bypass.md`).

**The shape chosen (DEC-1694).** The owner asks, when minting, for a key narrower than herself. The key still acts as its owner for everything it may do, and the scope is intersected with her live role on every request, so it only ever narrows. That keeps D10 intact: D10 stops a caller widening a key. The scope is not app configuration: the author has nothing to declare about it, and `auth.apiKeys` stays a boolean (ADR-069, C1).

```json
{ "name": "Claude Desktop", "scope": { "access": "read", "surfaces": ["mcp"] } }
```

| `scope` member | Values                                 | Default          | Means                                                                    |
| -------------- | -------------------------------------- | ---------------- | ------------------------------------------------------------------------ |
| `access`       | `read`, `full`                         | `full`           | `read`: the key reads what its owner reads and changes nothing, anywhere |
| `surfaces`     | non-empty list of `api`, `mcp`, unique | `["api", "mcp"]` | where the key authenticates; elsewhere it is no credential at all        |

**Three more limits (DEC-2028).** A key handed to a build server or an assistant often concerns one thing: one app, one project, one endpoint.

```json
{
  "name": "Build server",
  "scope": {
    "records": { "table": "apps", "ids": ["17"] },
    "automations": ["push-draft"]
  }
}
```

| `scope` member | Values                                                  | Default        | Means                                                                                                     |
| -------------- | ------------------------------------------------------- | -------------- | --------------------------------------------------------------------------------------------------------- |
| `records`      | `{ table, ids }`, 1 to 100 records of one table, unique | no limit       | the key reaches these records and the records linking directly to them; every other record answers 404    |
| `automations`  | 1 to 50 automation names, unique                        | no limit       | the key changes nothing except by starting these; it keeps reading what its owner reads                   |
| `organization` | the id of one of its owner's organisations              | her active one | the one organisation the key works in, in an app declaring `auth.organizations`; any other app refuses it |

- The limits add up: a key passes every one it has, and never more than its owner may do now.
- `records` in an app serving several organisations leaves the shared tables her role reads readable. Every other table answers 404.
- **The organisation narrows everybody** (DEC-2040). It holds for an administrator as for anyone, on every surface, the console's included. A key never reads as staff do: an administrator who belongs to no organisation has none to give a key, so she is refused one, and what covers every organisation is done by an automation declaring `organizations: all` or on the command line.
- `automations` beside `access: read` is refused with 400: a key that changes nothing starts nothing.
- A limit follows the key into the run it starts. The run reads it as `{{trigger.key.scope}}`, with `{{trigger.key.id}}` and `{{trigger.key.name}}`, so an endpoint can answer by it.
- There is no word for "draft only": a key that may only push a draft names the endpoint that pushes drafts.

**A name the routes do not know (DEC-2107).** A person who writes a limit reads its effect or a refusal, never a key without it.

- A `scope` holding a name it does not have, or `records` holding one besides `table` and `ids`, is refused with 400 `INVALID_API_KEY_SCOPE`. The message says which name. A known name beside it changes nothing: no key is created.
- The whole body is read so: `scopes`, or `access` written outside `scope`, is refused alike, and so is `organizationId`, whose place is `scope.organization`. The other names of the sign-in library's own create body keep the answer they had.
- An empty scope is no unknown name: `{}` asks for no limit and makes a full key, as leaving `scope` out does.
- An update is read so too. It takes no limit: one naming a `scope` is refused with 400 and changes nothing, the new name sent beside it included.
- A key that exists is not judged again: it keeps the scope its list shows.

**Who creates a limited key.** Any signed-in person, for herself: a limit only takes away from what she may do, so it needs no owner's leave. She creates it on her account page, or a program asks for the limits and she approves them in the browser (`device-authorization.md`). A key never creates or lists keys, whatever its limits. In an organisation, the owner lists every key working in it and revokes any of them (`organization-members.md`).

**When a limited key stops.** When its owner leaves the organisation or is removed, when the organisation closes, or when every record it names is deleted for good. It answers 401 from then on.

**What "changes nothing" covers.** The engine decides by what a request does, not by a list of routes, so a route added later is covered on arrival. The roads a read key is refused on:

| Road                       | Requests                                                                                                                                                                     |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Records                    | create, update, delete, batch create / update / delete / restore, upsert, import, restore, duplicate, button fields, history                                                 |
| Record conversation        | comments, comment read marks, record read marks, sheet operations                                                                                                            |
| Files                      | upload to a bucket, an upload signature, a signed upload, a file delete                                                                                                      |
| Automations and agents     | a manual trigger, a form action, a webhook or function call by any method (GET and HEAD included), a run replay, cancel, approve or reject, an agent run or schedule trigger |
| Forms                      | a submission, a draft, an autosave, a step advance made with the key                                                                                                         |
| The person's own state     | notifications marked read, notification preferences, favourites, recents, the active scope, being shown as present on a page                                                 |
| Administration             | every `/api/admin/*` write (groups, links, connections, automation pause and retry, design-system shares)                                                                    |
| MCP                        | every write tool and every automation or action tool; read and list tools stay                                                                                               |
| Reads that travel by POST  | stay open: the batched page read, list and search bodies                                                                                                                     |
| The key's own `/api/auth/` | stays open: reading its own session and revoking itself (D14)                                                                                                                |

---

## US-AUTH-SCOPED-API-KEYS: A user mints a key narrower than her role

**As a** user who hands a key to an AI client, an agent or a reporting job,
**I want to** mint a key that can only read, or that works only on the API or only through MCP,
**so that** a leaked key or an agent's mistake cannot change my data, and a client reaches only the surface I gave it.

### Acceptance Criteria

> **Status legend**: `⏳` RED (spec written, feature absent) — `✅` GREEN (implemented + passing).

| Spec ID                             | Criterion                                                                                                                                                                                                                            | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-AUTH-SCOPED-API-KEYS-001        | A user mints a key that only reads and works only through MCP; the create answer, the key list and the key read show that scope, and a key minted without one shows full access everywhere                                           | ✅     |
| API-AUTH-SCOPED-API-KEYS-002        | A scope naming an unknown access level, no surface or an unknown surface is refused with 400, and no key is created                                                                                                                  | ✅     |
| API-AUTH-SCOPED-API-KEYS-003        | A read-only key reads the records its owner reads, the list and a single record answering exactly as her full key's do                                                                                                               | ✅     |
| API-AUTH-SCOPED-API-KEYS-004        | A read-only key's create, update, delete, batch create and upsert on the records API are each answered as for a reader whose role cannot write, and nothing is written                                                               | ✅     |
| API-AUTH-SCOPED-API-KEYS-005        | Over MCP a read-only key is offered only the read and list tools, even where the table and the role allow writes, and a write tool called by name answers as a tool the server lacks                                                 | ✅     |
| API-AUTH-SCOPED-API-KEYS-006        | An administrator's read-only key starts no automation and uploads no file: the trigger and the upload are refused, and no run starts                                                                                                 | ✅     |
| API-AUTH-SCOPED-API-KEYS-007        | A key minted for MCP only is refused with 401 on the records API, a key minted for the API only is refused with 401 at MCP, and each still reads its own session and revokes itself                                                  | ✅     |
| API-AUTH-SCOPED-API-KEYS-008        | The owner cannot widen a minted key: an update asking for full access leaves it read-only, and its writes are still refused                                                                                                          | ✅     |
| API-AUTH-SCOPED-API-KEYS-009        | A read-only key's GET and HEAD to an automation webhook and to a function endpoint are refused and start no run, while its owner's full key starts one                                                                               | ✅     |
| API-AUTH-SCOPED-API-KEYS-010        | A key minted for MCP only is answered as a visitor on a members-only page and on that page's automation button, and starts no run                                                                                                    | ✅     |
| API-AUTH-SCOPED-API-KEYS-011        | An administrator's key sent with a made-up session cookie is answered 404 when it makes an invite link or approves an access request, and nothing changes                                                                            | ✅     |
| API-AUTH-SCOPED-API-KEYS-012        | A read-only key may read who is on a page with presence, but its owner is never shown there as present because of it, while her full key shows her                                                                                   | ✅     |
| API-AUTH-SCOPED-API-KEYS-013        | A person mints a key limited to two records of a table and to one automation; the create answer, the key list and the key read show both limits, and a key minted without them shows neither                                         | ✅     |
| API-AUTH-SCOPED-API-KEYS-014        | A limit naming no record, a table or a record she cannot read, an automation the app lacks, a name twice, or automations beside a read-only access is refused with 400, and no key is created                                        | ✅     |
| API-AUTH-SCOPED-API-KEYS-015        | A key limited to one record lists, reads and changes that record alone; another record of the table answers 404 as a missing one, and her full key reaches both                                                                      | ✅     |
| API-AUTH-SCOPED-API-KEYS-016        | A key limited to one record reaches the records linking directly to it, in lists, counts, searches, exports and files, and a record two links away answers 404                                                                       | ✅     |
| API-AUTH-SCOPED-API-KEYS-017        | A key limited to one record gets 404 on every table that neither is its own nor links to it, and reads a shared table her role opens                                                                                                 | ✅     |
| API-AUTH-SCOPED-API-KEYS-018        | A key limited to one automation starts it; starting another, creating a record and uploading a file are refused, nothing is written, and it still reads the records its owner reads                                                  | ✅     |
| API-AUTH-SCOPED-API-KEYS-019        | A run started by a limited key reads the key's id, name and limits, and its record steps reach only what the key may                                                                                                                 | ✅     |
| API-AUTH-SCOPED-API-KEYS-020        | Over MCP a limited key is offered the read tools and the one automation it names, and a tool called on another record answers as on a missing one                                                                                    | ✅     |
| API-AUTH-SCOPED-API-KEYS-021        | An update asking for another record, another automation or another organisation leaves the key's limits as they were, and they still hold                                                                                            | ✅     |
| API-AUTH-SCOPED-API-KEYS-022        | A person of two organisations mints a key in the one she works in; it serves that one's records after she switches to the other, and never the other's                                                                               | ✅     |
| API-AUTH-SCOPED-API-KEYS-023        | Naming an organisation she does not belong to answers 404 as an unknown id does, naming one in an app without `auth.organizations` answers 400, and no key is created                                                                | ✅     |
| API-AUTH-SCOPED-API-KEYS-024        | A key stops with 401 when its holder leaves the organisation or is removed, while her key in another organisation still works                                                                                                        | ✅     |
| API-AUTH-SCOPED-API-KEYS-025        | A key whose every named record is deleted for good stops with 401; while one of them remains it still serves that one                                                                                                                | ✅     |
| API-AUTH-SCOPED-API-KEYS-026        | A member who is not the owner mints a limited key for herself, and it opens nothing reserved to `organization:owner`                                                                                                                 | ✅     |
| API-AUTH-SCOPED-API-KEYS-027        | A key with any limit is refused when it creates or lists keys, exactly as a full one is, and no key is created                                                                                                                       | ✅     |
| API-AUTH-SCOPED-API-KEYS-028        | An administrator's key limited to an organisation reads that one alone, and answers 401 once she belongs to it no longer, though she then reads them all; one who belongs to none is refused a key with 404                          | ✅     |
| API-AUTH-SCOPED-API-KEYS-029        | An administrator's key limited to an organisation reads that one alone when it asks as a page of the console does, while her own session reads them all there                                                                        | ✅     |
| API-AUTH-SCOPED-API-KEYS-030        | An administrator’s key limited to an organisation reads the runs of that one alone in the console: the list, a run (404 for another’s), the counts and the runs of a form submission, while her own session reads them all           | ✅     |
| API-AUTH-SCOPED-API-KEYS-031        | An administrator’s key limited to an organisation starts a run of that one again from the console, and asked for a run of another, or for the report of one, answers 404 and starts nothing, while her own session starts both again | ✅     |
| API-AUTH-SCOPED-API-KEYS-032        | The page of a record in the console, opened with an administrator’s key limited to an organisation, answers 404 for a record of another, while her own session opens both                                                            | ✅     |
| API-AUTH-SCOPED-API-KEYS-033        | An administrator’s key limited to an organisation is answered 404 when it changes what serves the whole app: pausing an automation, adding a short link, writing again to an address, while her own session makes each change        | ✅     |
| API-AUTH-SCOPED-API-KEYS-034        | An administrator’s key limited to an organisation gets 404 for the copy of what the app holds on a person, one of that organisation included, while her own session is handed it for anyone                                          | ✅     |
| API-AUTH-SCOPED-API-KEYS-035        | An administrator’s key limited to an organisation gets 404 when it joins or cuts the account of an outside service the whole app shares, while her own session does both                                                             | ✅     |
| API-AUTH-SCOPED-API-KEYS-036        | An administrator’s key limited to an organisation gets 404 for every figure of the visits to the app, while her own session reads them                                                                                               | ✅     |
| API-AUTH-SCOPED-API-KEYS-037        | A scope holding a name it does not have, alone, beside a known one or inside the records it names, is refused with 400 saying which name, and no key is created; an empty scope makes a full key                                     | ✅     |
| API-AUTH-SCOPED-API-KEYS-038        | A creation holding a name the route does not know beside the scope, or an organisation outside it, is refused with 400 saying which name, and no key is created; the lifetime and the prefix are taken                               | ✅     |
| API-AUTH-SCOPED-API-KEYS-039        | An update naming a limit, or any name the route does not know, is refused with 400 saying which name and changes nothing, the new name sent with it included; the new name alone is taken                                            | ✅     |
| API-AUTH-SCOPED-API-KEYS-REGRESSION | A user mints scoped keys, reads with them, is refused every write and every other surface, and cannot widen them                                                                                                                     | ✅     |

### Implementation References

- **Key minting and its permissions column**: `src/infrastructure/auth/better-auth/plugins/api-key.ts` (`permissionsForRole`, the "honest limit"). The vendor's create body strips unknown members, so `scope` has to be read before the vendor parses the body, then stored server-side beside `permissions`, never in the client-writable `metadata`.
- **Wire contract**: `src/domain/models/api/auth/api-keys/api-keys.ts` (`apiKeyScopeSchema`)
- **Key verification into a session**: `src/infrastructure/auth/better-auth/auth.ts`; the session a key fabricates must carry its scope to every gate that follows
- **Records write gates**: `src/presentation/api/tables/record-routes.ts`, `src/presentation/api/tables/batch-routes.ts`
- **MCP tool filtering by role**: `src/presentation/api/mcp/tool-visibility.ts`, MCP authentication `src/presentation/api/mcp/auth.ts`
- **The key story this narrows**: `api-keys.md` in this directory (D10, D11, D14)
- **Presence (-012)**: `src/presentation/api/tables/presence-handlers.ts` (`joinPresence` announces the caller; a read key watches without joining)
- **Storage of the limits**: `src/domain/models/app/auth/api-key-scope-service.ts` (`encodeStoredApiKeyScope`, `decodeStoredApiKeyScope`)
- **Decision of the three limits**: DEC-2028 in `docs/user-stories/decisions.md`
- **Decision**: DEC-1694 in `docs/user-stories/decisions.md` (amendment A1: a read key's GET to a run-starting address, a key off its surfaces on pages, a cookie beside a key, and presence)
