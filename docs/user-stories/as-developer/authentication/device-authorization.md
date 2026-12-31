# Device Authorization for the `sovrium` CLI

> **Feature Area**: Authentication — Device Authorization (RFC 8628)
> **Schema**: `src/domain/models/app/auth/device-authorization.ts` (`auth.deviceAuthorization`), wire contract `src/domain/models/api/auth/auth.ts`
> **Plugin wrapper**: `src/infrastructure/auth/better-auth/plugins/device-authorization.ts`
> **API Routes**: `POST /api/auth/device/code`, `GET /api/auth/device?user_code=`, `POST /api/auth/device/approve`, `POST /api/auth/device/deny`, `POST /api/auth/device/decide` (Sovrium's, loopback return), `POST /api/auth/device/api-key` (Sovrium's), `POST /api/auth/device/token` (refused for the CLI)
> **E2E Spec**: `specs/authentication/device-authorization.spec.ts`
> **Expired-row sweep**: daily at 03:30 (operator timezone); triggered on demand by the scheduler-token gated internal prune route, which answers 404 without the token
> **Decision**: DEC-334, DEC-490 (loopback return), DEC-2028 (organisation and limits), DEC-2107 (names the routes do not know)
> **Status**: `[x]` Complete: -001 to -032 pass, a name the routes do not know (-031, -032) included.

---

## US-AUTH-DEVICE-AUTHORIZATION: The sovrium CLI signs in with a code approved in the browser and receives an API key

**As a** developer whose users run the `sovrium` CLI against my Sovrium app,
**I want to** let the CLI sign in with a request that a signed-in person approves in their browser — returned to the CLI on the same machine in one click, or approved by code when no browser can reach it — and receive an API key of that person,
**so that** nobody types a password into a terminal, the CLI holds the one long-lived credential Sovrium accepts (`x-api-key`), and every key it holds is traceable to the person who approved it.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  apiKeys: true
  deviceAuthorization: true
```

`auth.deviceAuthorization` is a bare boolean, like `apiKeys`. It **requires `apiKeys: true`**: an approved code is redeemed for an API key and for nothing else, so the option without the plugin it mints through is refused at decode. Absent (the default), every device endpoint answers **404**.

### How It Works

1. The CLI, holding no session, POSTs `/api/auth/device/code` with `client_id: "sovrium-cli"` — the only accepted client. It receives `device_code`, `user_code`, `verification_uri`, `expires_in: 1800` and `interval: 5`.
2. A signed-in person opens the app's verification page, which reads the code with `GET /api/auth/device?user_code=` — the first signed-in reader claims it — and approves (`POST /device/approve`) or denies (`POST /device/deny`) it. Only the claimant can approve.
3. The CLI polls **`POST /api/auth/device/api-key`** `{device_code, client_id}`. Once approved, the endpoint consumes the code and mints an API key **server-side** for the approving user, answering `{key, keyId, name}` exactly once. Before that it answers `400` with the RFC 8628 code: `authorization_pending`, `slow_down` (polled faster than `interval`), `access_denied`, `expired_token`, or `invalid_grant` (unknown, already redeemed, wrong client).
4. The upstream `POST /api/auth/device/token` would answer a RAW session token, which no Sovrium route accepts (no `bearer()` plugin, by design). It is refused for `sovrium-cli` codes, and the refusal does not spend the code.

### The loopback return

A request can ask for the browser to be sent back to a listener the CLI runs on this machine, so the person approves with one click and compares no code. It is a mode of the same grant: expiry, polling, denial and single use are the flow above, unchanged, and no endpoint above changes its answer for a request that does not use it.

1. **`POST /api/auth/device/code`** accepts two optional fields:
   - `redirect_uri`: exactly `http://127.0.0.1:<port>/callback` or `http://[::1]:<port>/callback`, port `1024`–`65535`. No `localhost` (a name can be re-pointed, an address cannot — RFC 8252 §8.3), no `https`, no other path, no query or fragment. Anything else answers `400` `{ error: 'invalid_request' }` and issues no code.
   - `device_name`: the machine asking, 1 to 40 characters, shown on the approval page; longer answers `400` `invalid_request`.

   When a `redirect_uri` is accepted, the answer carries the header **`Sovrium-Device-Return: loopback`**. That header is the CLI's only proof that the cloud will return the person: a cloud that predates the loopback return drops the unknown field silently and sends no header. Without a `redirect_uri`, no header.

2. **`GET /api/auth/device?user_code=`** adds, for the person who claimed the code and for nobody else, `mode` (`'loopback'` when the request named a `redirect_uri`, `'code'` otherwise), `requested_at` (ISO 8601) and `device_name` when the request named one — beside `user_code` and `status`, as the plugin spreads a grant's context. The approval page reads them to show when and from which machine the request came.
3. **`POST /api/auth/device/decide`** `{ userCode, decision: 'approve' | 'deny' }` decides a loopback request. It requires the session of the person who claimed the code, under the same origin check and rate-limit budget as `/device/approve`, and refuses a code-mode request (`400`, the request untouched), an unknown code, a request already decided, and any other `decision`.
   - **Approve** is one compare-and-set on the pending, claimed row: status `approved`, `return_code_hash` = SHA-256 of a fresh 32-byte single-use code, `expires_at` = the earlier of its current value and now + 2 minutes. It answers `200` `{ redirectTo: '<redirect_uri>?code=<code>' }`, the code base64url (43 characters). The plaintext code is in that answer only, never stored.
   - **Deny** sets status `denied` and answers `200` `{ redirectTo: '<redirect_uri>?error=access_denied' }`.
4. **`POST /api/auth/device/api-key`** stays the only place a key is minted, and accepts an optional `code`:
   - A loopback request approved at `/decide` is redeemed only with its code: without one it answers `authorization_pending` (the CLI keeps polling while the browser travels back); with a wrong one, `invalid_grant`; neither spends the request. With the right one it mints the key once, exactly as the code flow does, and a replay answers `invalid_grant`.
   - A loopback request approved at the plain `/device/approve` — an approval page older than the loopback return — is redeemed by polling without a code, as in the code flow. That keeps an older page working.

`device_code` serves as the verifier: there is no PKCE or `state` on top. A phishing link sends the victim's browser to the victim's OWN `127.0.0.1`, which signs in nobody else; a program squatting the port on the victim's machine receives the code but not the `device_code` it must be redeemed with.

### The organisation and the limits

The key the program receives may carry limits (`scoped-api-keys.md`), and in an app declaring `auth.organizations` it always works in one organisation. Both are shown before the person approves.

1. **`POST /api/auth/device/code`** accepts an optional `key_scope`: `access`, `surfaces`, `records` and `automations`, spelled as in the scope of a key. It names no organisation: the program does not know which ones the person has. A malformed one answers `400` `{ error: 'invalid_request' }` and issues no code. What the names point at is judged at the approval, since only then is it known whose they are.
2. **`GET /api/auth/device?user_code=`** adds, for the person who claimed the code, `scope` (every limit written out) and, in an app declaring `auth.organizations`, `organizations`: hers, each with her role there.
3. **`POST /api/auth/device/approve`** and **`/device/decide`** accept `organization`. She belongs to one: left out, it is that one. She belongs to several and names none: `400`, the request untouched. One she does not belong to: `404`, the request untouched. She belongs to none: `404`.
4. **`POST /api/auth/device/api-key`** answers the key with its `scope` when the program asked for limits and, in such an app, its `organization` (id, name, her role), so the program can say where it is connected. With neither, the answer is the one it was: `key`, `keyId`, `name`.

**Who approves.** Any signed-in person approves her own sign-in, a member as an owner: the key acts as her and never as more. Nobody approves for someone else. The owner of the organisation sees the key in its list and may revoke it.

Working in another organisation means approving again: a key never changes organisation.

**A name the routes do not know (DEC-2107).** What the person approves is what the program asked for, so a request is read whole or refused.

1. **`POST /api/auth/device/code`** knows `client_id`, `redirect_uri`, `device_name`, `key_name` and `key_scope`, and takes `user_id`, a name of the sign-in library that limits nothing. Any other name (`scope` and `access` included), in the body, in `key_scope` or in the `records` it names, answers `400` `{ error: 'invalid_request' }`, whose description says which, and issues no code. An empty `key_scope`, or `null`, asks for no limit, as leaving it out does.
2. **`POST /api/auth/device/approve`** knows `userCode` and `organization`; **`/device/decide`** knows `decision` too. Any other name answers the same `400`, and the request still waits.
3. **`POST /api/auth/device/api-key`** knows `device_code`, `client_id`, `code` and `grant_type`, which the standard has programs send. Any other name answers the same `400` and does not spend the code.

A program newer than the server that asks for a limit the server does not have is refused, and says so to the person, where an approval would have given a wider key.

### The name of the key

A key made by a sign-in is named `Sovrium CLI <YYYY-MM-DD HH:MM>` (UTC). A program making a key for a purpose may ask for another name, with or without organisations in the app.

1. **`POST /api/auth/device/code`** accepts an optional `key_name`: one line of 1 to 32 characters, the longest name a key takes, and not only spaces. Anything else, `null` included, answers `400` `{ error: 'invalid_request' }` and issues no code: a name is never cut or cleaned, since the person approves the one she reads.
2. **`GET /api/auth/device?user_code=`** adds `key_name` for the person who claimed the code, when the program asked for one. The page shows it as text the program chose. She approves the request with that name or denies it; she does not change it.
3. **`POST /api/auth/device/api-key`** names the key so and answers it as `name`. The person reads it in the list of her keys, and the owner in the list of the organisation's keys. Two keys may have the same name: the id tells them apart.

`device_name` stays what it was: the machine asking, shown on the approval page and not kept in the key's name. `sovrium login` sends it at every sign-in, and nobody chose it as the name of a key.

A server older than 0.52.0 drops the field and names the key after the moment. The program reads `name` in the answer to know which it got.

### Settled decisions

| Ref    | Decision                                                                                                                                                                                                                                |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **D1** | **Redeem for an API key, never a session.** The endpoint is `POST /api/auth/device/api-key`, a Better Auth plugin endpoint so it lives under `/api/auth/*` beside the upstream ones; it calls the plugin's exported `redeemDeviceCode`. |
| **D2** | **One client.** `validateClient: id => id === 'sovrium-cli'`; the engine timings stay the plugin defaults (30 minutes, 5 seconds).                                                                                                      |
| **D3** | **Errors are the plugin's.** Same RFC 8628 vocabulary, `400` JSON `{error, error_description}` — a client written against the upstream token endpoint reads them unchanged.                                                             |
| **D4** | **The lookup is rate-limited at the plugin default: 5 `GET /api/auth/device` per client address per 30-minute window, `429` beyond.** Better Auth's own limiter is off in Sovrium, so the rule lives in Sovrium's limiter.              |
| **D5** | **The key is the approver's, with their role resolved live** — exactly the key they would have minted themselves; no permissions payload, no `remaining`, no server-only field is set.                                                  |

### Acceptance Criteria

> **Status legend**: `⏳` RED (spec written, feature absent) — `✅` GREEN (implemented + passing).

| Spec ID                                  | Criterion                                                                                                                                                                                                                     | Status |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-DEVICE-AUTHORIZATION-001        | Without the option every device endpoint answers 404, and `x-api-key` authentication keeps working unchanged                                                                                                                  | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-002        | `validate` refuses `deviceAuthorization` without `apiKeys` and names `apiKeys` in the refusal                                                                                                                                 | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-003        | The sovrium CLI gets a device code without a session (30 minutes, 5-second interval), and any other client id is refused                                                                                                      | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-004        | An approved code is redeemed once for an API key of the approver that authenticates `x-api-key` requests; a replay is refused                                                                                                 | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-005        | Before approval a poll answers `authorization_pending`, and an immediate second poll answers `slow_down`                                                                                                                      | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-006        | A denied code is redeemed for `access_denied` and mints no key                                                                                                                                                                | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-007        | An approved code past its expiry is redeemed for `expired_token` and mints no key                                                                                                                                             | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-008        | The session-token endpoint refuses a sovrium-cli code without spending it                                                                                                                                                     | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-009        | Only the signed-in person who claimed a code can approve it                                                                                                                                                                   | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-010        | Looking up user codes is limited to 5 per client per window, and the sixth answers 429                                                                                                                                        | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-011        | A code request names a return address only as an IP-literal loopback callback on an unprivileged port, and the cloud confirms it with the return header                                                                       | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-012        | The person who claimed a code sees whether it returns to the CLI, when it was requested and from which machine; nobody else does                                                                                              | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-013        | Approving a loopback request sends the browser back with a single-use code, valid two minutes at most, that redeems one API key                                                                                               | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-014        | A loopback request approved in one click is not redeemed without its code or with a wrong one, and neither attempt spends it                                                                                                  | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-015        | Denying a loopback request sends the browser back with access_denied, and the CLI's poll is refused without a key                                                                                                             | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-016        | A one-click decision is refused to an anonymous visitor, to anyone but the claimant, on a code-flow request, twice, and for any other decision                                                                                | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-017        | A loopback request approved on an older approval page is still redeemed by polling, without a code                                                                                                                            | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-018        | Requesting device codes is limited to 20 per client per window, and the 21st answers 429                                                                                                                                      | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-019        | A daily sweep deletes device codes and verification rows past their expiry and keeps live ones; its on-demand trigger answers 404 without the scheduler token                                                                 | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-020        | A program asks for a sign-in limited to one record and one automation; the person sees both before approving, and the key it receives carries them and nothing wider                                                          | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-021        | A request for limits naming an unknown access or surface, or automations beside a read-only access, is refused with 400 and issues no code                                                                                    | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-022        | Approving limits that name a record she cannot read answers 404, mints no key and leaves the request open to a denial                                                                                                         | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-023        | A person of one organisation approves without naming it, and the key works in it; the program receives its id and name                                                                                                        | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-024        | A person of two organisations sees both, is refused with 400 when she names none, and the key works in the one she names and never in the other                                                                               | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-025        | Naming an organisation she does not belong to answers 404 as an unknown id does, by the plain approval and by the one-click one, and the request stays open                                                                   | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-026        | A member approves her own sign-in, the key opens nothing reserved to the owner, and the owner sees it in the organisation's keys and revokes it                                                                               | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-027        | A person who leaves the organisation between the approval and the redemption gets no key: the poll answers `access_denied`                                                                                                    | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-028        | Without `auth.organizations` the context names no organisation, an `organization` in the decision answers 400, and a request without limits is approved                                                                       | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-029        | A program names the key it asks for: the person reads the name before approving, and the key carries it in the program's answer and in the owner's list of keys                                                               | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-030        | Without organisations too, a key takes the name its program asks for, one line of up to 32 characters, or the moment it was made when none is asked for; any other name is refused with 400 and issues no code                | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-031        | A request holding a name the route does not know, in the limits, in the records they name or beside them, is refused with 400 saying which name and issues no code; every name it has is taken, and empty limits ask for none | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-032        | An approval, a decision or a redemption holding a name the route does not know is refused with 400 saying which name; the request still waits, and the code is not spent                                                      | ✅     |
| API-AUTH-DEVICE-AUTHORIZATION-REGRESSION | A CLI signs in through the device flow and every refusal holds                                                                                                                                                                | ✅     |

### Design notes

- **Storage**: table `device_code` in both dialects (PostgreSQL `auth.device_code`; SQLite beside `auth_api_key`), columns mirroring the plugin's `deviceCode` model (`device_code`, `user_code`, `user_id`, `expires_at`, `status`, `last_polled_at`, `polling_interval`, `client_id`, `scope`, timestamps). `-007` writes `expires_at` and reads `user_code` directly, so those two names are part of the contract.
- **What the redemption mints.** It passes only the claimed code's `userId` and a name to `auth.api.createApiKey`, never a client-supplied field: the request body of `/device/api-key` carries no key properties at all. `API-AUTH-API-KEYS-007` guards the browser path, which this one does not touch.
- **The refusal of `/device/token`** is the plugin's `grant.assertSessionRedemption` hook (it runs before the code is consumed or its poll is recorded, which is what lets `-008` redeem right after).
- **The verification page** is drawn by the engine ([The device approval page](./device-approval-page.md)); an app may still build its own. A page that knows the loopback return reads `mode` and calls `/device/decide`, then navigates to `redirectTo`; it shows `requested_at` and `device_name`, and « Only approve if you just ran `sovrium login` on your computer ».
- **Loopback storage**: four nullable columns on `device_code`, both dialects — `redirect_uri`, `device_name`, `return_code_hash`, `requested_at` — added through the grant's `deviceCodeSchemaFields` and persisted by its `authorizeRequest`, with a generated migration per dialect. `-013` reads `redirect_uri`, `return_code_hash` and `expires_at`, and `-011` reads `redirect_uri`, so those names are part of the contract. `return_code_hash` holds the hex SHA-256, never the code.
- **The key's name** is one more nullable column on `device_code`, `key_name`, in both dialects with a generated migration each, persisted by `authorizeRequest` beside `device_name` and read by the redemption in place of the default name. `requestedKeyNameSchema` is the one judge of it.
- **The capability header** is set by the `/device/code` endpoint only after the grant accepted the `redirect_uri`; the refusal of a bad one goes through the grant's `onRequestValidationError` as `invalid_request`.
- **`/device/decide`** lives beside `/device/api-key` as a Sovrium plugin endpoint. Its compare-and-set is the adapter's `incrementOne`-style conditional update on `status = 'pending'` and `user_id = <session user>`, so two decisions racing settle on one. Its rate-limit entry joins the device lookup in `auth-route-utils.ts`.
- **Redeeming with a code** runs inside `authorizeRedemption`: a row with a `return_code_hash` requires a matching `code` (constant-time compare of the hashes) before the plugin's one-time claim; a missing code throws `authorization_pending`, a wrong one `invalid_grant`, both before the claim, so the row survives.

### Implementation References

- **Schema**: `src/domain/models/app/auth/device-authorization.ts` (the option) and the `validateDeviceAuthorizationRequiresApiKeys` rule in `src/domain/models/app/auth/auth.ts`
- **Wire contract**: `deviceCodeRequestSchema` (`redirect_uri`, `device_name`), `deviceApiKeyRequestSchema` (`code`), `deviceApiKeyResponseSchema`, `deviceApiKeyErrorSchema`, `deviceVerificationContextSchema`, `deviceDecisionRequestSchema`, `deviceDecisionResponseSchema`, `DEVICE_RETURN_HEADER` and `isLoopbackRedirectUri` in `src/domain/models/api/auth/auth.ts`
- **Wire contract of the organisation and the limits**: `requestedKeyScopeSchema` in `src/domain/models/api/auth/api-keys/api-keys.ts`, `deviceApprovalContextFields` and `deviceApprovalRequestSchema` in `src/domain/models/api/auth/device/device-approval.ts`
- **Plugin wiring**: `src/infrastructure/auth/better-auth/plugins/device-authorization.ts` (gated like `buildApiKeyPlugin`), the adapter model map in `auth-drizzle-adapter.ts`, the `device_code` table in `schema-device-tables.ts` and the SQLite `auth-device-tables.ts`, and a migration per dialect
- **Rate limit**: Sovrium's auth rate-limit middleware (Better Auth's own limiter is disabled in `buildRateLimitConfig`)
- **Consumer**: `sovrium login` (`US-CLI-COMMANDS-LOGIN`, `docs/user-stories/as-developer/cli/commands/login.md`)
