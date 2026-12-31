# Token Response Fields

> **Feature Area**: Automations - Connections
> **Schema**: `src/domain/models/app/connections/props.ts` (`tokenFields`), `src/domain/models/app/connections/connection.ts` (`baseUrl`)
> **E2E Specs**: `specs/automations/connections/token-response-fields.spec.ts`
> **Decision**: `docs/user-stories/decisions.md` DEC-158

## US-AUTOMATIONS-CONNECTIONS-TOKEN-RESPONSE-FIELDS: Call the API Root the Provider Returns With the Token

**As a** developer connecting Salesforce,
**I want to** keep the `instance_url` Salesforce returns with each token and use it as the connection's base URL,
**so that** my calls reach my own org's API without a hand-maintained environment variable that breaks when the org moves.

### Overview

Some providers return more than a token. Salesforce answers every token request with `instance_url`, the root of the org's API, and that root is not known in advance — it depends on which org consented, and it changes when Salesforce moves the org. An OAuth2 connection can keep named fields of the token response, and its `baseUrl` can read one:

```yaml
connections:
  - name: salesforce
    type: oauth2
    baseUrl: $token.instance_url
    props:
      clientId: $env.SALESFORCE_CLIENT_ID
      clientSecret: $env.SALESFORCE_CLIENT_SECRET
      authorizationUrl: https://login.salesforce.com/services/oauth2/authorize
      tokenUrl: https://login.salesforce.com/services/oauth2/token
      scopes: [api, refresh_token]
      tokenFields: [instance_url]
    operations:
      - name: create-lead
        method: POST
        path: /services/data/v60.0/sobjects/Lead
        params:
          LastName: { in: body, type: string, required: true }
          Company: { in: body, type: string, required: true }
```

The kept fields are stored with the token, encrypted like it, and replaced by the fields of each new token — a refresh that returns a new `instance_url` moves the connection with it. A `baseUrl` reading a field the connection does not keep is refused when the config loads.

### Acceptance Criteria

| Spec ID                                                    | Criterion                                                                                    | Status |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-CONNECTION-TOKEN-RESPONSE-FIELDS-001        | An operation call is sent to the API root the provider returned with the token               | ✅     |
| APP-AUTOMATION-CONNECTION-TOKEN-RESPONSE-FIELDS-002        | Refuses to start an app whose baseUrl reads a token field the connection does not keep       | ✅     |
| APP-AUTOMATION-CONNECTION-TOKEN-RESPONSE-FIELDS-REGRESSION | A Salesforce-style connection reaches its org's API through the root returned with its token | ✅     |

### E2E Spec File

- `specs/automations/connections/token-response-fields.spec.ts`

### Implementation References

- **Schema**: `src/domain/models/app/connections/props.ts` holds the optional token-field list on the OAuth2 props, and `src/domain/models/app/connections/connection.ts` lets `baseUrl` read one as `$token.FIELD`; the load-time check lives beside the operations checks in `src/domain/models/app/connections/operations.ts`.
- **Runtime**: the token exchange and the refresh store the kept fields with the token; the `connection` / `call` handler resolves `$token.FIELD` from the stored token of the caller (or of the app, for an app-scoped connection).
