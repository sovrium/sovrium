# Custom OAuth2 Parameters

> **Feature Area**: Automations - Connections
> **Schema**: `src/domain/models/app/connections/`

## US-AUTOMATIONS-CONNECTIONS-CUSTOM-PARAMS: Custom OAuth2 Parameters

**As a** developer,
**I want to** pass custom parameters to OAuth2 authorization and token endpoints,
**so that** I can work with providers that require non-standard parameters (e.g., Google's `access_type=offline`).

### Overview

Many OAuth2 providers accept or require additional parameters beyond the standard OAuth2 spec. For example:

- Google requires `access_type=offline` to receive a refresh token
- Google requires `prompt=consent` to force re-consent
- Some providers require `include_granted_scopes=true` for incremental authorization

The `extraAuthParams` and `extraTokenParams` props allow developers to pass arbitrary key-value pairs to the authorization and token endpoints respectively.

### Configuration

```yaml
connections:
  - name: google-drive
    type: oauth2
    props:
      clientId: $env.GOOGLE_CLIENT_ID
      clientSecret: $env.GOOGLE_CLIENT_SECRET
      authorizationUrl: https://accounts.google.com/o/oauth2/v2/auth
      tokenUrl: https://oauth2.googleapis.com/token
      scopes:
        - https://www.googleapis.com/auth/drive
      redirectUri: https://myapp.example/api/connections/google-drive/callback
      extraAuthParams:
        access_type: offline
        prompt: consent
      extraTokenParams:
        include_granted_scopes: 'true'
```

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                      | Status |
| ----------------------------- | ---------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-CONNECTION-060 | extraAuthParams key-value pairs are appended as query parameters to the authorization URL      | ✅     |
| APP-AUTOMATION-CONNECTION-061 | extraTokenParams key-value pairs are included in the token exchange request body               | ✅     |
| APP-AUTOMATION-CONNECTION-062 | extraAuthParams does not override standard OAuth2 parameters (client_id, scope, state, etc.)   | ✅     |
| APP-AUTOMATION-CONNECTION-063 | extraTokenParams does not override standard OAuth2 parameters (grant_type, code, redirect_uri) | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/connections/index.ts`
- **Parameter merging**: Standard params take precedence over extra params
