# Reconnect Needed

> **Feature Area**: Automations - Connections
> **Schema**: `src/domain/models/api/connections/connections.ts` (`connectionCallerStatusSchema`), `src/domain/models/api/admin/connections/connections.ts` (`connectionStatusSchema`)
> **E2E Specs**: `specs/automations/connections/reconnect-needed.spec.ts`
> **Decision**: `docs/user-stories/decisions.md` DEC-158

## US-AUTOMATIONS-CONNECTIONS-RECONNECT-NEEDED: Warn Before a Token Nothing Can Renew Stops Working

**As a** team member whose LinkedIn (or Meta) connection holds a token that expires after 60 days with no refresh token,
**I want to** see the connection's status say "reconnect needed" before the token lapses, and a failing call to say the same thing,
**so that** I authorize again in time instead of discovering it when posts stop going out.

### Overview

Most OAuth2 providers return a refresh token, and Sovrium renews their access tokens on its own: an `expired` access token is routine and fixes itself on the next call. LinkedIn and Meta return none — the access token lives for weeks and then simply stops working. The status tells the two apart.

`reconnect-needed` names the second case. It is reported when a stored token **has no refresh token** and expires within the next 7 days — the same window the console uses for `expiring-soon` — or has already expired.

| Where                                                         | A token with a refresh token             | A token with none                                            |
| ------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------ |
| `GET /api/connections/<name>/status` (the caller's own token) | `connected` until expiry, then `expired` | `reconnect-needed` from 7 days before expiry onwards         |
| `GET /api/admin/connections` (the connection's health)        | `expiring-soon`, then `expired`          | `reconnect-needed`, with the row offering `reconnect`        |
| A step calling the API with the lapsed token                  | refreshes the token first                | fails naming the connection and saying it needs reconnecting |

A token with no refresh token that is further than 7 days from its expiry is `connected` / `active`: warning weeks ahead would be noise.

### Acceptance Criteria

| Spec ID                                               | Criterion                                                                                                              | Status |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-CONNECTION-RECONNECT-NEEDED-001        | A token with no refresh token expiring within 7 days reports `reconnect-needed` to its owner                           | ✅     |
| APP-AUTOMATION-CONNECTION-RECONNECT-NEEDED-002        | The same token 30 days from its expiry reports `connected`                                                             | ✅     |
| APP-AUTOMATION-CONNECTION-RECONNECT-NEEDED-003        | An expired token that carries a refresh token still reports `expired`, not `reconnect-needed`                          | ✅     |
| APP-AUTOMATION-CONNECTION-RECONNECT-NEEDED-004        | The console's connection list reports `reconnect-needed` and offers `reconnect` for such a connection                  | ✅     |
| APP-AUTOMATION-CONNECTION-RECONNECT-NEEDED-005        | A step using a lapsed token with no refresh token fails naming the connection as needing reconnection, calling nothing | ✅     |
| APP-AUTOMATION-CONNECTION-RECONNECT-NEEDED-REGRESSION | A connection whose token cannot be renewed is flagged before it lapses and named when it has                           | ✅     |

### E2E Spec File

- `specs/automations/connections/reconnect-needed.spec.ts`

### Implementation References

- **Wire schemas**: `connectionCallerStatusSchema` and `connectionStatusResponseSchema` (the caller's status route, whose OpenAPI entry should reference them), and `reconnect-needed` in the console's `connectionStatusSchema`. The console's `GET /api/admin/connections` read deliberately has no OpenAPI entry: the public contract for the status is the caller's route (DEC-160).
- **Runtime**: the status derivation reads from the token repository whether a stored token has a refresh token; the admin row action maps `reconnect-needed` to `reconnect`; the refresh path's refusal message names the reconnection.
- **Console**: the connections page's status labels and badge colours carry the value.
