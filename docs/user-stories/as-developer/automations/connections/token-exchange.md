# Token Exchange Connection

> **Feature Area**: Automations - Connections
> **Schema**: `src/domain/models/app/connections/connection.ts` (`TokenExchangeConnectionSchema`), `src/domain/models/app/connections/props.ts` (`TokenExchangePropsSchema`)
> **E2E Specs**: `specs/automations/connections/token-exchange.spec.ts`
> **Decision**: `docs/user-stories/decisions.md` DEC-158

## US-AUTOMATIONS-CONNECTIONS-TOKEN-EXCHANGE: Trade a Stored Credential for a Short-Lived Token

**As a** developer connecting an API that hands out access tokens for an API key or a client id and secret, without being an OAuth2 provider,
**I want to** declare where to send the credential and where the token is in the answer,
**so that** Sovrium fetches the token, reuses it while it is valid, and fetches a new one when it expires — without an automation doing it by hand before every call.

### Overview

Spendesk and a number of business back-offices authenticate in two steps: post a credential to a token endpoint, get back a bearer valid for a few minutes or hours, and send that bearer on every call. `bearer` holds a token that never changes, and `oauth2` expects an OAuth2 token endpoint; `tokenExchange` is the type for these services.

```yaml
connections:
  - name: spendesk
    type: tokenExchange
    baseUrl: https://public-api.spendesk.com/v1
    props:
      tokenUrl: https://public-api.spendesk.com/v1/auth/token
      body:
        client_id: $env.SPENDESK_CLIENT_ID
        client_secret: $env.SPENDESK_CLIENT_SECRET
```

| Property        | Default         | Meaning                                                                      |
| --------------- | --------------- | ---------------------------------------------------------------------------- |
| `tokenUrl`      | —               | Where the credential is posted.                                              |
| `body`          | —               | The fields posted, values resolved first (`$env`).                           |
| `bodyType`      | `json`          | `json` or `form`.                                                            |
| `tokenPath`     | `access_token`  | Dot path of the token in the JSON answer (`data.token`).                     |
| `expiresInPath` | `expires_in`    | Dot path of the lifetime in seconds. Without it, the token is kept one hour. |
| `header`        | `Authorization` | Header carrying the token on each call.                                      |
| `prefix`        | `Bearer`        | Text before the token in that header; `''` sends the token alone.            |

The token is stored encrypted as the connection's shared token, exactly like a client-credentials token: requested on the first call, reused until it expires, requested again after, and requested again at once if the connection's `tokenUrl` or `body` changes. A refused token request fails the step naming the connection, and the API is not called. The token never appears in a step's output or in the run history.

### Acceptance Criteria

| Spec ID                                             | Criterion                                                                                                                                                                                                                 | Status |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-001        | The first call posts the credential as JSON to `tokenUrl` and sends the returned token as a bearer                                                                                                                        | ✅     |
| APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-002        | A valid token is reused: a second run makes no new token request                                                                                                                                                          | ✅     |
| APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-003        | A form body, a nested token path and a custom header without prefix are honoured                                                                                                                                          | ✅     |
| APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-004        | A token past its expiry is replaced by a new token request before the call                                                                                                                                                | ✅     |
| APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-005        | A refused token request fails the step naming the connection, and the API is not called                                                                                                                                   | ✅     |
| APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-006        | A credential reading a variable that is not set skips the run, naming the connection and the variable, with no token request and no retry                                                                                 | ✅     |
| APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-007        | A token endpoint that answers the credential with a 307 or 308 to another origin is not followed: the credential is never re-sent there, the step fails naming the connection and the redirect, and the API is not called | ✅     |
| APP-AUTOMATION-CONNECTION-TOKEN-EXCHANGE-REGRESSION | An automation can call an API whose token is exchanged for a stored credential                                                                                                                                            | ✅     |

### A credential variable that is not set (DEC-857)

A connection whose credential reads a variable the instance does not set is an integration the
operator has not switched on, not a failure. As for `apiKey`, `bearer` and `basic` connections
(`APP-AUTOMATION-CONNECTION-112`), the run is recorded **skipped** with the reason
`Connection "<label or name>" is not configured: <VARIABLE> is not set`: no token request leaves, the API is
not called, the run is not retried and no failure alert is sent. Only a variable that resolves to
nothing qualifies; a credential that is set and refused by the service still fails the step
(`-005`).

### A token request that is redirected to another origin

The token request carries the credential in its body. A 301, 302 or 303 answer turns the next request into a body-less GET, but a 307 or 308 re-sends the same body, so following one to another origin would hand the credential to that origin. The token request is therefore never re-sent to another origin on a 307 or 308: the step fails naming the connection and saying the token request was redirected to another origin, and the API is not called. The same holds for the OAuth2 token refresh and the client-credentials grant, whose bodies carry a secret too.

### E2E Spec File

- `specs/automations/connections/token-exchange.spec.ts`

### Implementation References

- **Schema**: the `tokenExchange` connection type and its props.
- **Runtime**: the connection auth resolution used by the `http` actions and by `connection` / `call`, sharing the client-credentials path's storage, lock and configuration fingerprint; the token request passes the outbound-address guard.
- **Admin**: the console lists the new type like `oauth2` client-credentials connections — nothing to connect, a token that renews itself.
