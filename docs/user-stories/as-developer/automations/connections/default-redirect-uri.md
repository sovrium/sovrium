# Default OAuth2 Redirect URI

> **Feature Area**: Automations - Connections
> **Schema**: `src/domain/models/app/connections/props.ts` (`redirectUri`, already optional)
> **E2E Specs**: `specs/automations/connections/default-redirect-uri.spec.ts`
> **Decision**: `docs/user-stories/decisions.md` DEC-158

## US-AUTOMATIONS-CONNECTIONS-DEFAULT-REDIRECT-URI: The Callback Address Is Derived, Not Typed

**As a** developer configuring an OAuth2 connection,
**I want to** leave out `redirectUri` and have Sovrium use its own callback address,
**so that** the only address I copy anywhere is the one I register with the provider, and a typo in my config cannot break the flow.

### Overview

`redirectUri` is optional. Sovrium derives the callback itself whenever `redirectUri` is left out, and uses the same address when it sends the user to the provider and when it redeems the code — the two must match, or the provider refuses the exchange. An explicit `redirectUri` still wins.

A connection can be authorized from two places, and each one has its own derived callback, so whoever started the flow lands back where they started:

| Started from                                          | Derived callback                                             | Where the user lands afterwards |
| ----------------------------------------------------- | ------------------------------------------------------------ | ------------------------------- |
| The app (`/api/connections/<name>/authorize`)         | `<the app's base URL>/api/connections/<name>/callback`       | The app                         |
| The operator console (the connections page's Connect) | `<the app's base URL>/api/admin/connections/<name>/callback` | The console's connections page  |

The base URL is `BASE_URL` when it is set, otherwise the origin the request arrived on. Register with the provider the callback of every place you connect from — most providers accept several redirect addresses for one client. An explicit `redirectUri` replaces the derived address in both places, so set one only when the app is reached through a different origin than the one it sees, and make it name the callback of the place you connect from.

### Acceptance Criteria

| Spec ID                                                   | Criterion                                                                                                                        | Status |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-CONNECTION-DEFAULT-REDIRECT-URI-001        | Without `redirectUri`, the authorize redirect names the app's own `/api/connections/<name>/callback`                             | ✅     |
| APP-AUTOMATION-CONNECTION-DEFAULT-REDIRECT-URI-002        | The code exchange sends the same derived callback address to the token endpoint                                                  | ✅     |
| APP-AUTOMATION-CONNECTION-DEFAULT-REDIRECT-URI-003        | Connecting from the operator console derives the console's own callback, redeems the code with it, and lands back in the console | ✅     |
| APP-AUTOMATION-CONNECTION-DEFAULT-REDIRECT-URI-REGRESSION | A connection with no redirectUri completes the authorization flow                                                                | ✅     |

### E2E Spec File

- `specs/automations/connections/default-redirect-uri.spec.ts`

### Implementation References

- **No schema change**: `redirectUri` is optional.
- **Runtime**: the authorize and callback handlers of both surfaces resolve the default from the app's base URL, the same one the rest of the server uses to build absolute URLs, each with its own callback path.
