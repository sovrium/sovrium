# Long-Lived Token Exchange

> **Feature Area**: Automations - Connections
> **Schema**: `src/domain/models/app/connections/props.ts` (`longLivedToken`)
> **E2E Specs**: `specs/automations/connections/long-lived-token.spec.ts`
> **Decision**: `docs/user-stories/decisions.md` DEC-158

## US-AUTOMATIONS-CONNECTIONS-LONG-LIVED-TOKEN: Keep a Meta Connection Alive Beyond the First Hour

**As a** developer publishing to a Facebook Page from my app,
**I want to** have the short-lived token of the Meta sign-in exchanged for a long-lived one, and renewed while the connection is in use,
**so that** my Page connection keeps working for weeks instead of dying an hour after I authorized it.

### Overview

Meta's code exchange returns a user token valid for about an hour, and no refresh token. A long-lived token — about 60 days — has to be asked for separately, by exchanging the short one with `grant_type=fb_exchange_token`. A connection that stops at the code exchange therefore works during the demo and fails the next morning, and nothing can renew it.

```yaml
connections:
  - name: facebook
    type: oauth2
    props:
      clientId: $env.META_APP_ID
      clientSecret: $env.META_APP_SECRET
      authorizationUrl: https://www.facebook.com/v21.0/dialog/oauth
      tokenUrl: https://graph.facebook.com/v21.0/oauth/access_token
      scopes: [pages_manage_posts, pages_read_engagement]
      longLivedToken: { style: meta }
```

| Moment                                                  | What Sovrium does                                                                                                                                                                                       |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Callback                                                | Redeems the code, then immediately sends `GET tokenUrl?grant_type=fb_exchange_token&client_id&client_secret&fb_exchange_token=<short token>` and stores only the long-lived token, with its own expiry. |
| Exchange refused at the callback                        | Stores nothing and answers the callback with the same error as a failed code exchange: a connection that would die within the hour is not a connection.                                                 |
| A call, more than `renewWithinDays` left                | Uses the stored token as it is.                                                                                                                                                                         |
| A call, `renewWithinDays` left or fewer (30 by default) | Exchanges the stored long-lived token for a fresh one first, replaces it, and calls with the new token. A refused renewal leaves the stored token in place and the call proceeds with it.               |
| The token has lapsed                                    | Nothing can renew it: the connection reports `reconnect-needed` and a step fails asking for a reconnection.                                                                                             |

Renewal happens only when the connection is used, which is how Meta expects it. A Page connection nobody calls for 60 days lapses, and the `reconnect-needed` status says so a week before.

### Acceptance Criteria

| Spec ID                                               | Criterion                                                                                                  | Status |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-CONNECTION-LONG-LIVED-TOKEN-001        | The callback exchanges the short-lived token with `fb_exchange_token` and a call uses the long-lived token | ✅     |
| APP-AUTOMATION-CONNECTION-LONG-LIVED-TOKEN-002        | The stored token carries the long-lived token's expiry, about 60 days away                                 | ✅     |
| APP-AUTOMATION-CONNECTION-LONG-LIVED-TOKEN-003        | A call inside the renewal window exchanges the stored token first and uses the new one                     | ✅     |
| APP-AUTOMATION-CONNECTION-LONG-LIVED-TOKEN-004        | A call outside the renewal window makes no exchange                                                        | ✅     |
| APP-AUTOMATION-CONNECTION-LONG-LIVED-TOKEN-005        | A refused exchange at the callback stores no token                                                         | ✅     |
| APP-AUTOMATION-CONNECTION-LONG-LIVED-TOKEN-REGRESSION | A Facebook Page connection keeps a long-lived token and renews it while in use                             | ✅     |

### E2E Spec File

- `specs/automations/connections/long-lived-token.spec.ts`

### Implementation References

- **Schema**: `src/domain/models/app/connections/props.ts` — `longLivedToken` (`style: meta`, optional `renewWithinDays`) on OAuth2 props.
- **Runtime**: the app and console callbacks run the exchange after the code exchange; the token resolution used by every connection call renews inside the window, under the same lock as a refresh.
- **Relation**: a lapsed long-lived token is the `reconnect-needed` case of `US-AUTOMATIONS-CONNECTIONS-RECONNECT-NEEDED`.
