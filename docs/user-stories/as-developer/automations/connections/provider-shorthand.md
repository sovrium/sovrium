# OAuth2 Provider Shorthand

> **Feature Area**: Automations - Connections
> **Schema**: `src/domain/models/app/connections/props.ts` (`provider`)
> **E2E Specs**: `specs/automations/connections/provider-shorthand.spec.ts`
> **Decision**: `docs/user-stories/decisions.md` DEC-158

## US-AUTOMATIONS-CONNECTIONS-PROVIDER-SHORTHAND: Name a Known Provider Instead of Its Endpoints

**As a** developer connecting a well-known service,
**I want to** write `provider: google` and have Sovrium supply the authorization and token endpoints,
**so that** I do not copy two URLs from the provider's documentation, and the documented shorthand does what it says.

### Overview

The `provider` property is a shorthand: it fills both endpoints for the known providers, at the authorize step, at the code exchange and at every token refresh; an explicit `authorizationUrl` or `tokenUrl` still wins.

| `provider`   | Authorization endpoint                                           | Token endpoint                                               |
| ------------ | ---------------------------------------------------------------- | ------------------------------------------------------------ |
| `airtable`   | `https://airtable.com/oauth2/v1/authorize`                       | `https://airtable.com/oauth2/v1/token`                       |
| `github`     | `https://github.com/login/oauth/authorize`                       | `https://github.com/login/oauth/access_token`                |
| `google`     | `https://accounts.google.com/o/oauth2/v2/auth`                   | `https://oauth2.googleapis.com/token`                        |
| `hubspot`    | `https://app.hubspot.com/oauth/authorize`                        | `https://api.hubapi.com/oauth/v1/token`                      |
| `linkedin`   | `https://www.linkedin.com/oauth/v2/authorization`                | `https://www.linkedin.com/oauth/v2/accessToken`              |
| `microsoft`  | `https://login.microsoftonline.com/common/oauth2/v2.0/authorize` | `https://login.microsoftonline.com/common/oauth2/v2.0/token` |
| `notion`     | `https://api.notion.com/v1/oauth/authorize`                      | `https://api.notion.com/v1/oauth/token`                      |
| `salesforce` | `https://login.salesforce.com/services/oauth2/authorize`         | `https://login.salesforce.com/services/oauth2/token`         |
| `slack`      | `https://slack.com/oauth/v2/authorize`                           | `https://slack.com/api/oauth.v2.access`                      |

Facebook is deliberately absent: Meta puts the Graph API version in both endpoints (`/v19.0/dialog/oauth`), so a preset would pin a version that Meta retires on its own schedule. A Meta connection names its two endpoints, with the version the developer chose.

Any other provider name is a **label**. It is accepted when the connection sets both endpoints itself — `provider: pennylane` beside Pennylane's two URLs names the service and changes nothing else. It is refused when the config loads if an endpoint is missing, because there is then nothing to fill it from; the refusal names the provider and lists the ones Sovrium knows.

### Acceptance Criteria

| Spec ID                                                 | Criterion                                                                                        | Status |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-CONNECTION-PROVIDER-SHORTHAND-001        | `provider: google` with no endpoints sends the user to Google's authorization endpoint           | ✅     |
| APP-AUTOMATION-CONNECTION-PROVIDER-SHORTHAND-002        | An explicit `authorizationUrl` wins over the provider's                                          | ✅     |
| APP-AUTOMATION-CONNECTION-PROVIDER-SHORTHAND-003        | Refuses to start an app whose unknown provider leaves an endpoint missing, naming the known ones | ✅     |
| APP-AUTOMATION-CONNECTION-PROVIDER-SHORTHAND-004        | An unknown provider name is accepted as a label when both endpoints are set                      | ✅     |
| APP-AUTOMATION-CONNECTION-PROVIDER-SHORTHAND-REGRESSION | A known provider needs no endpoints, and an unknown one is refused                               | ✅     |

### E2E Spec File

- `specs/automations/connections/provider-shorthand.spec.ts`

### Implementation References

- **Schema**: the known-provider list and the load-time refusal live with the connection schema's checks.
- **Runtime**: the authorize and callback handlers, and the token refresh, resolve the endpoints from the provider when the connection does not name them.
