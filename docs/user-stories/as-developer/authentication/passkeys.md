# Passkeys

> **Feature Area**: Authentication — Passkeys (WebAuthn)
> **Schema**: `src/domain/models/app/auth/passkeys.ts` (`auth.passkeys`), controls on `src/domain/models/app/pages/components/action-operations.ts` (`method: registerPasskey`, `strategy: passkey`)
> **API Routes**: `/api/auth/passkey/generate-register-options`, `/api/auth/passkey/verify-registration`, `/api/auth/passkey/generate-authenticate-options`, `/api/auth/passkey/verify-authentication`, `/api/auth/passkey/list-user-passkeys`, `/api/auth/passkey/delete-passkey`
> **E2E Specs**: `specs/authentication/passkeys/`
> **Decision**: DEC-274, DEC-313, DEC-2055, DEC-2058, DEC-2070, DEC-2086
> **Status**: `[x]` Complete

---

## Overview

Passwords are phished, reused and forgotten. A passkey is a WebAuthn credential bound to the site that created it, held by the user's device, password manager or security key, and unlocked with a fingerprint, a face or a PIN. The server stores only a public key. Passkeys sit beside the existing strategies: an account may hold a password, two-factor and several passkeys.

### Competitive Landscape

| Platform        | Implementation                               | Strengths                              | Limitations                                 |
| --------------- | -------------------------------------------- | -------------------------------------- | ------------------------------------------- |
| **Supabase**    | WebAuthn MFA factor                          | Built into the auth service            | A second factor, not a passwordless sign-in |
| **Clerk**       | Passkeys as a first-class sign-in method     | Polished registration and sign-in UI   | Hosted SaaS                                 |
| **Keycloak**    | WebAuthn passwordless flow, per-realm policy | Can require passkeys per role          | Heavy to configure                          |
| **Better Auth** | `passkey` plugin on SimpleWebAuthn           | Registration, sign-in, management APIs | No admin-plane policy of its own            |

### Sovrium Approach

`auth.passkeys: true` (or an object adding `rpName` and `requireForAdmin`). The relying-party id and origin are derived from `BASE_URL`, never configured. Registration is a page action (`method: registerPasskey`) placed on the account page; sign-in is a strategy on the login form (`strategy: passkey`). `requireForAdmin` keeps the admin plane closed to an admin session that was not opened with a passkey — in the browser, on the admin API, and on the admin-only MCP tools, where only an OAuth access token issued from a passkey session counts.

---

## US-AUTH-PASSKEYS-001: Register and Sign In With Passkey

**As a** developer who wants users to stop typing passwords,
**I want to** enable `auth.passkeys` and place a register control on the account page and a passkey button on the sign-in page,
**so that** a signed-in user registers a passkey once and signs in with it afterwards.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  passkeys:
    rpName: Acme Back Office
```

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                                    | Status |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-PASSKEYS-001        | A signed-in user registers a passkey from the account page; the device holds it for this host and the account lists it                                                                                                       | ✅     |
| APP-AUTH-PASSKEYS-002        | After signing out, the passkey button signs the same user back in without a password                                                                                                                                         | ✅     |
| APP-AUTH-PASSKEYS-003        | The password keeps signing in beside the passkey                                                                                                                                                                             | ✅     |
| APP-AUTH-PASSKEYS-004        | Without passkeys enabled, the passkey endpoints answer 404                                                                                                                                                                   | ✅     |
| APP-AUTH-PASSKEYS-005        | With `BASE_URL` set, a passkey ceremony from any other origin is refused and nothing is stored                                                                                                                               | ✅     |
| APP-AUTH-PASSKEYS-006        | An API key cannot enrol a passkey: asking for registration options and submitting a registration both answer 404 to a keyed request, and the account holds no passkey, while the user's own session still opens the ceremony | ✅     |
| APP-AUTH-PASSKEYS-007        | Adding a passkey emails the account a notice saying a passkey was added and what to do if it was not them (remove it, change the password)                                                                                   | ✅     |
| APP-AUTH-PASSKEYS-008        | Asking for passkey sign-in options is limited to 30 per client per window, and the 31st answers 429                                                                                                                          | ✅     |
| APP-AUTH-PASSKEYS-009        | A passkey made with ES256, as Touch ID, phones and most security keys make them, signs its owner back in                                                                                                                     | ✅     |
| APP-AUTH-PASSKEYS-010        | A passkey made with RS256, as Windows Hello makes them, signs its owner back in                                                                                                                                              | ✅     |
| APP-AUTH-PASSKEYS-REGRESSION | A user registers a passkey, signs out, signs back in with it, and still has their password                                                                                                                                   | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/auth/passkeys.ts`, `src/domain/models/app/pages/components/action-operations.ts`
- **E2E Spec**: `specs/authentication/passkeys/register-and-sign-in-with-passkey.spec.ts`

---

## US-AUTH-PASSKEYS-002: Require Passkey for Admin

**As a** developer protecting an admin plane,
**I want to** set `passkeys.requireForAdmin`,
**so that** an admin reaches the admin plane only from a session opened with a passkey, without being locked out of registering one.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                          | Status |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-PASSKEYS-ADMIN-001        | An admin's password session gets 404 from the admin plane, yet can still register a passkey                                                                                                                                                                                        | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-002        | After signing in with that passkey, the same admin reaches the admin plane                                                                                                                                                                                                         | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-003        | A member's password session is unaffected by the requirement                                                                                                                                                                                                                       | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-004        | An admin password session is answered 404 by the account update route and changes no role, while the same admin signed in with a passkey changes it                                                                                                                                | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-005        | An admin password session is answered 404 by the invitation route and invites nobody, while the same admin signed in with a passkey invites                                                                                                                                        | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-006        | An admin password session is answered 404 by the account members list, which the same admin signed in with a passkey reads                                                                                                                                                         | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-007        | An admin password session is answered 404 by the account invitations list, which the same admin signed in with a passkey reads                                                                                                                                                     | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-008        | An admin password session changes no group and reads no member of the organisation, nor of a group she is not in, while the groups stay readable to her and the same admin signed in with a passkey manages them                                                                   | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-009        | An admin password session is answered 404 when it asks which groups another account is in, while it still reads its own and the same admin signed in with a passkey reads both                                                                                                     | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-015        | An admin password session is answered 404 when it reads, gives, changes or withdraws a record grant, and no grant changes, while the same admin signed in with a passkey does each; both write the app's own records                                                               | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-016        | An admin password session is answered 404 by the five webhook routes of a table and sends nothing, while the same admin signed in with a passkey manages them                                                                                                                      | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-017        | An admin password session is answered 404 when it clears somebody's two-step lock, and the lock stays, while the same admin signed in with a passkey clears it                                                                                                                     | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-018        | An admin password session is answered 404 by the list of people who connected an account, which the same admin signed in with a passkey reads                                                                                                                                      | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-019        | An admin password session is answered 404 by the click split of a link, which the same admin signed in with a passkey reads                                                                                                                                                        | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-020        | An admin's API key is answered 404 by the same five doors, whichever session minted it, and still writes the app's own tables                                                                                                                                                      | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-021        | Without the requirement, an admin password session and her API key keep these doors; a member is answered 404 by each                                                                                                                                                              | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-024        | The three addresses of the API reference are answered 404 to an admin password session and to her API key, while the same admin signed in with a passkey opens them                                                                                                                | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-025        | An admin password session and her API key read, replay and cancel only the runs she started by hand, while the same admin signed in with a passkey acts on everybody's                                                                                                             | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-026        | An admin password session keeps the runs whose approval request names her, reads them and decides the request                                                                                                                                                                      | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-027        | A form still in draft is answered to an admin password session and to her API key as an unknown form, while the same admin signed in with a passkey previews it                                                                                                                    | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-028        | An admin password session starts no link of her account to Sovrium Cloud, while the same admin signed in with a passkey does                                                                                                                                                       | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-029        | An admin password session and her API key see only the invite links she made and she revokes only those, while the same admin signed in with a passkey sees and revokes everybody's                                                                                                | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-030        | The health check tells an admin password session and her API key what it tells anybody, its status, version and database probe unchanged, while the same admin signed in with a passkey reads the detail                                                                           | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-031        | A page draws an admin password session no members list and no Access or Permissions tab on a record, as it draws a member, and draws all three to the same admin signed in with a passkey                                                                                          | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-032        | Without the requirement, an admin password session and her API key keep these doors and the detail of the health check                                                                                                                                                             | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-033        | Where the app names no maker of invite links, an admin password session and her API key are answered 404 as somebody who may not make one, and the same admin signed in with a passkey makes it                                                                                    | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-034        | An admin password session and her API key decide no request held in another's chat, nor approve her own where others may not, and the chat offers her no Approve; signed in with a passkey she decides them all                                                                    | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-035        | An admin password session and her API key are shown no access request of somebody else and are answered 404 when they decide one, while the same admin signed in with a passkey decides it                                                                                         | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-036        | An admin password session and her API key neither see nor decide an automation approval that does not ask her, a vote among other people included, and keep those that ask the administrators; signed in with a passkey she decides them all                                       | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-037        | An admin adds her first passkey from a password session; once she holds one, adding or removing a passkey there is refused with 403 and the page tells her to sign in with her passkey, from which both work                                                                       | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-038        | An admin password session starts no scheduled automation, registers no outside application, and reads the activity feed and the directory of people as a member does; signed in with a passkey the same admin has all four                                                         | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-039        | An admin password session is told of a run started by a record button, of a press sent again and of a form's questions what a member is told, while the same admin signed in with a passkey is told the whole                                                                      | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-040        | An admin password session and her API key have an agent open no account, give no role and ban nobody: the chat shows the call refused, as to a member. The same admin signed in with a passkey has all three done                                                                  | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-041        | An admin password session and her API key are answered 403 when they approve an account an agent waits to open, whoever asked for it; she may reject it, and approving another call lets the agent open none                                                                       | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-042        | An admin password session reads the applications she registered and is answered 401 when she changes one, its secret, or deletes it, even where anybody may register one; signed in with a passkey she does all three                                                              | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-043        | An admin password session and her API key read a record's history without its share entries, as a member does, and still read who it is shared with; signed in with a passkey the same admin reads the entries                                                                     | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-044        | The passkey routes answer a key made from an administrator's account id alike whether she holds a passkey or not                                                                                                                                                                   | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-045        | An agent that reads or moves files on the server is an unknown agent to an admin password session and to her API key, which may only reject the calls it holds; signed in with a passkey the same admin uses it                                                                    | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-046        | An admin password session and her API key start by hand the schedule of an agent that opens accounts, and it opens none; signed in with a passkey the same admin has it open the account                                                                                           | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-047        | A question of an agent that reads files on the server is an unknown one to an admin password session and to her API key, and an answer she gives another agent from there lets it open no account                                                                                  | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-048        | A past conversation with an agent that reads files on the server is one the app does not have to an admin password session and to her API key, even once the agent no longer reads them; signed in with a passkey she reads it                                                     | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-049        | The data an admin exports from a password session or with her API key leaves out her conversations with an agent that reads files on the server, and what that agent remembers of her, and says a passkey session exports them; her passkey session and a member export everything | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-050        | What an agent that reads files on the server remembers of an admin is not recalled through another agent sharing its memory to her password session or to her API key, even once the agent no longer reads them; signed in with a passkey she recalls it                           | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-051        | The held calls of an agent only automations run are answered as an undeclared agent's to an admin password session and to her API key, while the same admin signed in with a passkey decides them                                                                                  | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-052        | Rebuilding the knowledge is answered 404 to an admin password session and to her API key, while the same admin signed in with a passkey rebuilds it                                                                                                                                | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-REGRESSION | An admin is held at the door until they sign in with a passkey, while members carry on                                                                                                                                                                                             | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/auth/passkeys.ts`
- **E2E Spec**: `specs/authentication/passkeys/require-passkey-for-admin.spec.ts`

---

## US-AUTH-PASSKEYS-003: Require Passkey for Admin Over MCP

**As a** developer who set `passkeys.requireForAdmin` and also turned the MCP server on,
**I want to** have the admin-only MCP tools demand the same passkey proof the admin plane demands,
**so that** an AI client holding an admin's API key, or a token authorised from a password session, cannot read what the browser keeps behind the passkey door.

The admin-only tools are the admin reads (`{app}_admin_*`), the internals (`{app}_auth_*`, `{app}_system_*`), the tool-call ledger (`{app}_system_ai_tool_calls_list`) and the config read tools (`{app}_config_*`). Under `requireForAdmin` an admin-tier credential reaches them only when it is an OAuth access token issued from a session the admin opened with a passkey. An API key never qualifies, whichever session minted it, exactly as the admin API already answers every key 404. The app's own table tools are untouched, and nothing changes when `requireForAdmin` is off.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  apiKeys: true
  passkeys:
    requireForAdmin: true
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                           | Status |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-PASSKEYS-MCP-001        | Under requireForAdmin an admin API key minted from a password session is not offered the admin-only tools and is refused them by name, yet keeps the table tools                    | ✅     |
| APP-AUTH-PASSKEYS-MCP-002        | An admin API key minted from a passkey session is refused the admin-only tools all the same, as the HTTP admin plane refuses it                                                     | ✅     |
| APP-AUTH-PASSKEYS-MCP-003        | An OAuth access token authorised from the admin password session is not offered the admin-only tools and is refused them by name, yet keeps the table tools                         | ✅     |
| APP-AUTH-PASSKEYS-MCP-004        | An OAuth access token authorised from a passkey session is offered the admin-only tools and may call them                                                                           | ✅     |
| APP-AUTH-PASSKEYS-MCP-005        | Without requireForAdmin an admin API key minted from a password session keeps every admin-only tool                                                                                 | ✅     |
| APP-AUTH-PASSKEYS-MCP-006        | With MCP_EXPOSE_INTERNALS off a password key is refused on the passkey requirement first, and a passkey token on the switch                                                         | ✅     |
| APP-AUTH-PASSKEYS-MCP-007        | The console MCP tools listing answers 404 to an admin password session and lists the admin tools to a passkey session                                                               | ✅     |
| APP-AUTH-PASSKEYS-MCP-008        | An automation run by an admin API key answers people by name without their address, as a member reads it, and whole to a token authorised from a passkey session                    | ✅     |
| APP-AUTH-PASSKEYS-MCP-009        | An admin API key and a token authorised from her password session are offered the app's tables and automations alone, so only an automation its author wrote opens an account there | ✅     |
| APP-AUTH-PASSKEYS-MCP-REGRESSION | An operator AI client reaches the admin tools only through a passkey-authorised token while keys keep the table tools                                                               | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/auth/passkeys.ts`
- **E2E Spec**: `specs/authentication/passkeys/require-passkey-for-admin-over-mcp.spec.ts`

---

## US-AUTH-PASSKEYS-004: Require Passkey for Admin With Customers

**As a** developer whose app serves customer organisations and sets `passkeys.requireForAdmin`,
**I want to** have what an administrator does to the organisations of others ask for her passkey,
**so that** a password session opens, names and staffs customer organisations only as any other person may.

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                                                                                                                                                                                | Status |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-PASSKEYS-ADMIN-010                      | In an app that serves customer organisations, an admin password session is answered 404 when it opens an organisation for somebody else, and nothing is opened, while the same admin signed in with a passkey opens it                                                                   | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-011                      | Where only staff open an organisation, an admin password session is told it may not open one and is answered 404 when it tries, while the same admin signed in with a passkey is told it may and opens her own                                                                           | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-012                      | An admin password session is answered 404 when it changes a role in an organisation she does not own, and the role stays, while the same admin signed in with a passkey changes it                                                                                                       | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-013                      | An admin who owns an organisation renames, exports and closes it from her password session, as any other owner does                                                                                                                                                                      | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-022                      | An admin password session that opens an organisation is answered 404 when it gives the organisation's record a value only staff set, or a name the table does not declare, and nothing is opened, while the same admin signed in with a passkey sets the first and is told of the second | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-023                      | Where a person opens her first organisation at sign-up, an admin password session opens it with a verified address, and is answered 404 for a further one or with an address not verified, while the same admin signed in with a passkey opens a further one                             | ✅     |
| APP-AUTH-PASSKEYS-ADMIN-ORGANIZATIONS-REGRESSION | An admin password session opens, describes and staffs customer organisations as any other person does, while her passkey session acts as staff                                                                                                                                           | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/auth/passkeys.ts`
- **E2E Spec**: `specs/authentication/passkeys/require-passkey-for-admin-with-customers.spec.ts`

---

## Implementation notes

- **Plugin**: `@better-auth/passkey` with `rpID` = the host of `BASE_URL` (`localhost` without it), `origin` = `BASE_URL` (without it, the address the server bound, a bind on every address read as `localhost` on its port; never a request header, DEC-1617), `rpName` = `auth.passkeys.rpName` or the app name. Without `auth.passkeys` the plugin is not mounted.
- **Session provenance** for `requireForAdmin`: the session created by `/passkey/verify-authentication` is marked (a session field set in an `after` hook); the admin-plane guard reads it for admin-tier roles. The passkey registration routes stay reachable to an unmarked admin session.
- **MCP** (US-AUTH-PASSKEYS-003): the proof is read off the session an OAuth access token is bound to (its `sid`), at every request, so it lasts exactly as long as that passkey session. An API key carries no session of its own and never counts. A refused call answers JSON-RPC `-32603` with a message naming the passkey requirement; the requirement is checked before `MCP_EXPOSE_INTERNALS`, so an unproven credential never learns how that switch is set.
