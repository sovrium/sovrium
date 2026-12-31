# OAuth2 Client Credentials Grant

> **Feature Area**: Automations - Connections
> **Schema**: `src/domain/models/app/connections/props.ts` (`grantType`, already accepted)
> **E2E Specs**: `specs/automations/connections/client-credentials.spec.ts`
> **Decision**: `docs/user-stories/decisions.md` DEC-158

## US-AUTOMATIONS-CONNECTIONS-CLIENT-CREDENTIALS: Machine-to-Machine OAuth2 Without a Consent Step

**As a** developer connecting a server-to-server API,
**I want to** declare a connection with `grantType: clientCredentials` that obtains its own token from the provider's token endpoint, with no user consenting in a browser,
**so that** machine APIs — analytics exports, CRM personal access, payment platforms — work from any automation, including scheduled ones.

### Overview

A connection with `grantType: clientCredentials` asks the token endpoint for its own token, with no authorization step.

```yaml
connections:
  - name: contentsquare
    type: oauth2
    props:
      grantType: clientCredentials
      clientId: $env.CONTENTSQUARE_CLIENT_ID
      clientSecret: $env.CONTENTSQUARE_CLIENT_SECRET
      tokenUrl: https://api.contentsquare.com/v1/oauth/token
      scopes: [data-export]
```

| Step                  | Behaviour                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First call            | Sovrium posts `grant_type=client_credentials` to `tokenUrl`, with the client credentials as `authenticationMethod` says (HTTP Basic by default), `scope` and `audience`.                                                                                                                                                                                                                                                      |
| Token storage         | The token is stored encrypted, like any connection token, as the app's shared token.                                                                                                                                                                                                                                                                                                                                          |
| Later calls           | The stored token is reused until it expires; no token request is made while it is valid.                                                                                                                                                                                                                                                                                                                                      |
| Configuration change  | A token is reused only if it was obtained under the connection's current client configuration — client id, secret, token endpoint, scopes, audience, extra token params and `authenticationMethod`. Change any of them (a rotated secret, an added scope) and the next call requests a new token, even though the stored one has not expired. Only a hash of that configuration is stored beside the token, never the secret. |
| Expiry                | An expired token is replaced by a new client-credentials request — there is no refresh token in this grant.                                                                                                                                                                                                                                                                                                                   |
| Failure               | A token endpoint refusing the credentials fails the step, naming the connection, and no request is made to the API.                                                                                                                                                                                                                                                                                                           |
| No authorization step | `authorizationUrl` and `redirectUri` are not needed; the connect endpoint is not used for this grant.                                                                                                                                                                                                                                                                                                                         |

### Acceptance Criteria

| Spec ID                                                 | Criterion                                                                                                                                                                                                                                                                                                                                                  | Status |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-001        | The first call obtains a token with `grant_type=client_credentials` and HTTP Basic client credentials, and uses it                                                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-002        | A valid token is reused: a second run makes no new token request                                                                                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-003        | The token request carries the scopes and the audience                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-004        | With `authenticationMethod: body`, the client id and secret travel in the form body                                                                                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-005        | A refused token request fails the step, naming the connection, and makes no API request                                                                                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-006        | A change of the client configuration makes the next call request a new token instead of reusing the stored one                                                                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-007        | `$env.VAR` references in the client id, the client secret and the token URL are resolved before the token request; with `authenticationMethod: body` the resolved values travel in the form body and the literal `$env.` never reaches the wire                                                                                                            | ✅     |
| APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-008        | With the default HTTP Basic method, `$env.VAR` references in the client id and secret are resolved before they are sent                                                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-009        | A client id or secret reading a variable that is not set skips the run, naming the connection and the variable, with no token request and no retry                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-010        | On a deployment whose address is not local, a token shaped like the test placeholder is refused at storage, even without `NODE_ENV=production`: the run fails, nothing is stored and the API is not called. A local deployment still stores it                                                                                                             | ✅     |
| APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-011        | Before its first call, the connection reads `active` in the console with no expiry, renews automatically, offers no Connect, and is not counted in "Connections to reconnect"; its own status reads `connected` with no expiry, and reading it requests no token                                                                                           | ✅     |
| APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-012        | Once it holds a token, the connection reads `active` in the console with the token's expiry, renews automatically and offers no Reconnect or Disconnect; after that token expires it still reads `active` and is still not counted in "Connections to reconnect", since the next call asks again; its own status reads `connected` with the token's expiry | ✅     |
| APP-AUTOMATION-CONNECTION-CLIENT-CREDENTIALS-REGRESSION | An automation can call a machine API authenticated by client credentials, reusing the token                                                                                                                                                                                                                                                                | ✅     |

### Credentials from the environment (`-007`, `-008`)

`clientId`, `clientSecret` and `tokenUrl` are resolved from the environment before every
client-credentials token request — the first one and each renewal (DEC-452).

### A credential variable that is not set (DEC-857)

A connection whose credential reads a variable the instance does not set is an integration the
operator has not switched on, not a failure. As for `apiKey`, `bearer` and `basic` connections
(`APP-AUTOMATION-CONNECTION-112`), the run is recorded **skipped** with the reason
`Connection "<label or name>" is not configured: <VARIABLE> is not set`: no token request leaves, the API is
not called, the run is not retried and no failure alert is sent. Only a variable that resolves to
nothing qualifies; a credential that is set and refused by the service still fails the step
(`-005`).

### A test placeholder token on a public deployment (`-010`)

The E2E harness writes a placeholder access token for the accounts it creates, so the
specs have something to decrypt. No real provider returns one, and the server refuses to
store one as a connection token. The refusal follows the deployment's posture: it
applies unless the server's address is strictly local (a loopback address and no
declared proxy), whatever `NODE_ENV` says. The client-credentials grant is the road a spec can drive without a
consent step, and it writes the app's shared token, where a placeholder would make every
automation look connected at once.

### E2E Spec File

- `specs/automations/connections/client-credentials.spec.ts`

### Implementation References

- **No schema change**: `grantType` already accepts `clientCredentials`, and `tokenUrl`, `scopes`, `audience` and `authenticationMethod` already exist.
- **Runtime**: the connection auth injection used by the `http` actions and the `connection` / `call` action, and the token refresh path.
