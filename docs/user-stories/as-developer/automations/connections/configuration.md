# Connection Configuration

> **Feature Area**: Automations - Connections
> **Schema**: `src/domain/models/app/connections/`

## US-AUTOMATIONS-CONNECTIONS-CONFIGURATION: Connections

**As a** developer,
**I want to** define reusable connection configurations for external services,
**so that** automations can authenticate with third-party APIs using OAuth2, API keys, basic auth, or bearer tokens.

### Overview

Connections are top-level configuration objects that define how Sovrium authenticates with external services. They are referenced by name from automation actions (e.g., AI actions, HTTP actions) to provide credentials without hardcoding secrets in action definitions.

Each connection has a `name`, `type`, and type-specific `props`. Connection names must be unique across the configuration, and any action referencing a connection must use a name that exists in the `connections` array.

### Configuration

```yaml
connections:
  # API key authentication — header-based
  - name: my-openai
    type: apiKey
    props:
      key: $env.OPENAI_API_KEY
      header: Authorization
      prefix: 'Bearer'

  # OAuth2 authentication — authorization code with PKCE and extra params.
  # baseUrl binds the credential to the service's origin; allowedOrigins
  # adds the other hosts of the same API (see action-auth.md).
  - name: google-drive
    type: oauth2
    baseUrl: https://www.googleapis.com
    allowedOrigins: [https://sheets.googleapis.com]
    props:
      clientId: $env.GOOGLE_CLIENT_ID
      clientSecret: $env.GOOGLE_CLIENT_SECRET
      authorizationUrl: https://accounts.google.com/o/oauth2/v2/auth
      tokenUrl: https://oauth2.googleapis.com/token
      scopes:
        - https://www.googleapis.com/auth/drive
      redirectUri: https://myapp.example/api/connections/google-drive/callback
      grantType: authorizationCode
      pkce: S256
      audience: https://www.googleapis.com
      authenticationMethod: header
      extraAuthParams:
        access_type: offline
        prompt: consent
      extraTokenParams:
        include_granted_scopes: 'true'

  # OAuth2 authentication — client credentials grant
  - name: m2m-service
    type: oauth2
    props:
      clientId: $env.SERVICE_CLIENT_ID
      clientSecret: $env.SERVICE_CLIENT_SECRET
      tokenUrl: https://auth.example.com/oauth/token
      grantType: clientCredentials
      audience: https://api.example.com
      authenticationMethod: body

  # Basic authentication — username + password
  - name: legacy-erp
    type: basic
    props:
      username: $env.ERP_USERNAME
      password: $env.ERP_PASSWORD

  # Bearer token authentication — static token
  - name: internal-api
    type: bearer
    props:
      token: $env.INTERNAL_API_TOKEN
```

### Connection Types

| Type     | Props                                                                                                                                                                                        | Use Case                                |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `apiKey` | `key`, `header`, `prefix`                                                                                                                                                                    | API key in custom header (e.g., OpenAI) |
| `oauth2` | `clientId`, `clientSecret`, `authorizationUrl`, `tokenUrl`, `scopes`, `redirectUri`, `grantType`, `pkce`, `audience`, `authenticationMethod`, `extraAuthParams`, `extraTokenParams`, `scope` | OAuth2 flows (e.g., Google, GitHub)     |
| `basic`  | `username`, `password`                                                                                                                                                                       | HTTP Basic auth (legacy systems)        |
| `bearer` | `token`                                                                                                                                                                                      | Static bearer token                     |

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                          | Status |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-CONNECTION-001                | Connections defined as top-level array with name, type, and props                                  | ✅     |
| APP-AUTOMATION-CONNECTION-002                | Connection names must be unique across the configuration                                           | ✅     |
| APP-AUTOMATION-CONNECTION-003                | apiKey connection supports key, header, and prefix props                                           | ✅     |
| APP-AUTOMATION-CONNECTION-004                | oauth2 connection supports clientId, clientSecret, authorizationUrl, tokenUrl, scopes, redirectUri | ✅     |
| APP-AUTOMATION-CONNECTION-005                | basic connection supports username and password props                                              | ✅     |
| APP-AUTOMATION-CONNECTION-006                | bearer connection supports token prop                                                              | ✅     |
| APP-AUTOMATION-CONNECTION-007                | Connection props support $env.VAR_NAME references for secrets                                      | ✅     |
| APP-AUTOMATION-CONNECTION-008                | Actions referencing a connection must use a name that exists in connections                        | ✅     |
| APP-AUTOMATION-CONNECTION-009                | Connection secret values are never exposed in run history or logs                                  | ✅     |
| APP-AUTOMATION-CONNECTION-010                | oauth2 connection supports grantType (authorizationCode, clientCredentials)                        | ✅     |
| APP-AUTOMATION-CONNECTION-011                | oauth2 connection supports pkce (S256, plain, none) for authorization code flows                   | ✅     |
| APP-AUTOMATION-CONNECTION-012                | oauth2 connection supports audience parameter for token requests                                   | ✅     |
| APP-AUTOMATION-CONNECTION-013                | oauth2 connection supports authenticationMethod (header, body) for client credentials              | ✅     |
| APP-AUTOMATION-CONNECTION-014                | oauth2 connection supports extraAuthParams as key-value pairs on authorization URL                 | ✅     |
| APP-AUTOMATION-CONNECTION-015                | oauth2 connection supports extraTokenParams as key-value pairs on token requests                   | ✅     |
| APP-AUTOMATION-CONNECTION-016                | oauth2 connection accepts explicit scope: app for admin-only authorization                         | ✅     |
| APP-AUTOMATION-CONNECTION-017                | oauth2 connection accepts scope: user for per-user token storage                                   | ✅     |
| APP-AUTOMATION-CONNECTION-018                | oauth2 connection with omitted scope defaults to app behavior                                      | ✅     |
| APP-AUTOMATION-CONNECTION-REGRESSION         | Regression test for connection configuration                                                       | ✅     |
| APP-AUTOMATION-CONNECTION-ACTIONS-REGRESSION | Regression test for connection action authentication                                               | [ ]    |

### Implementation References

- **Schema**: `src/domain/models/app/connections/index.ts`
- **Cross-validation**: Actions with `connection` prop must reference a valid connection name
