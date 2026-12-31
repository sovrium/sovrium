# Action Type: Auth — Sign-In Clients

> **Feature Area**: Automations - Auth Action - OAuth Clients
> **Schema**: `src/domain/models/app/automations/actions/auth/register-oauth-client.ts`, `src/domain/models/app/automations/actions/auth/rotate-oauth-client-secret.ts`, `src/domain/models/app/automations/actions/auth/delete-oauth-client.ts`
> **E2E Specs**: `specs/automations/actions/auth/oauth-client.spec.ts`
> **Decision**: DEC-492
> **Status**: `[x]` Complete

## US-AUTOMATIONS-ACTIONS-AUTH-OAUTH-CLIENT: Register, rotate and delete a sign-in client

**As a** developer of an app that other apps sign in with,
**I want to** register, rotate and delete an OpenID Connect client from an automation,
**so that** every app my platform creates gets its own client the moment it is created, with nobody pasting secrets between two consoles.

### Overview

An app with authentication is already an OpenID Connect provider: it serves discovery, keys, an authorization endpoint with PKCE, a token endpoint and user info. Three `auth` operators let a workflow manage the clients of that provider.

- `registerOAuthClient` registers a client for one other app: `name` (shown nowhere a user can be phished, since consent is skipped) and `redirectUri`, the one address the client may return to. Output: `{ clientId, clientSecret }`.
- `rotateOAuthClientSecret` replaces a client's secret: `clientId`. Output: `{ clientId, clientSecret }`. The old secret stops working at once.
- `deleteOAuthClient` deletes a client: `clientId`. Output: `{ clientId, deleted }`. Its tokens stop working.

The client is fixed, not configurable: it is confidential (it holds a secret), skips the consent screen, requires PKCE, may use the `authorization_code` grant only, may ask for `openid email profile` only, and returns to exactly the registered `redirectUri` — no other address, no prefix match. The rendered `redirectUri` must be an absolute `https` address without a fragment (`http` only on a loopback host); anything else fails the step and registers nothing.

**A registered client is never a client of the app's MCP server.** A token it obtains is refused at `/mcp`, whatever `resource` it asks for.

**The secret never reaches the run record.** The step's output carries it to the next step, which stores it where the workflow means it to go; the recorded run shows the client id and `***` for the secret.

### Configuration

```yaml
automations:
  - name: register-sign-in-client
    trigger:
      type: record
      table: apps
      events: [create]
    actions:
      - name: register
        type: auth
        operator: registerOAuthClient
        props:
          name: '{{trigger.data.record.slug}}'
          redirectUri: 'https://{{trigger.data.record.slug}}.cloud.example.com/api/auth/callback/sovrium-cloud'
      - name: keep
        type: record
        operator: update
        props:
          table: apps
          filter:
            conditions: [{ field: id, operator: equals, value: '{{trigger.data.record.id}}' }]
          data:
            sso_client_id: '{{steps.register.clientId}}'
            sso_client_secret: '{{steps.register.clientSecret}}'
```

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                                                                                                      | Status |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-AUTH-OAUTH-CLIENT-001        | registerOAuthClient registers a confidential client that skips consent, requires PKCE, uses the authorization code only, for exactly one address                                                                                                               | ✅     |
| APP-AUTOMATION-AUTH-OAUTH-CLIENT-002        | The registered client signs a user in with no consent screen and receives an ID token and the user's email, name and id                                                                                                                                        | ✅     |
| APP-AUTOMATION-AUTH-OAUTH-CLIENT-003        | The client is refused another return address, a request without PKCE, another grant and a scope beyond openid email profile                                                                                                                                    | ✅     |
| APP-AUTOMATION-AUTH-OAUTH-CLIENT-004        | A token the registered client obtains is refused by the MCP server, even when it asks for the MCP resource                                                                                                                                                     | ✅     |
| APP-AUTOMATION-AUTH-OAUTH-CLIENT-005        | rotateOAuthClientSecret replaces the secret, the old one stops working, and neither secret is written to the run record                                                                                                                                        | ✅     |
| APP-AUTOMATION-AUTH-OAUTH-CLIENT-006        | deleteOAuthClient deletes the client, its sign-in stops working, and an address that is not absolute https fails registerOAuthClient                                                                                                                           | ✅     |
| APP-AUTOMATION-AUTH-OAUTH-CLIENT-007        | A client registered with an http address on localhost, 127.0.0.1 or [::1] signs a user in through that exact address and receives an ID token                                                                                                                  | ✅     |
| APP-AUTOMATION-AUTH-OAUTH-CLIENT-008        | A client registered on a loopback http address returns no code to the same address on another port, under another loopback spelling or with another path, and an http address on a host that only looks like loopback fails registerOAuthClient                | ✅     |
| APP-AUTOMATION-AUTH-OAUTH-CLIENT-009        | A loopback client returns the code to its address when the person signs in through single sign-on on the way                                                                                                                                                   | ✅     |
| APP-AUTOMATION-AUTH-OAUTH-CLIENT-010        | registerOAuthClient refuses an address on port 0, or one holding a control character or a backslash, and registers nothing                                                                                                                                     | ✅     |
| APP-AUTOMATION-AUTH-OAUTH-CLIENT-011        | A sign-in client step behind a webhook that checks no credential is refused at validate and at start, naming the automation, the step, its operator and what to change, while the same step behind a webhook checking a shared token validates                 | ✅     |
| APP-AUTOMATION-AUTH-OAUTH-CLIENT-012        | A sign-in client step reached from a start anyone can make (a public endpoint, a session webhook or a manual run any member passes, or an automation an open webhook calls) is refused naming every automation on the way, and an admin-only start is accepted | ✅     |
| APP-AUTOMATION-AUTH-OAUTH-CLIENT-REGRESSION | A platform registers a client for a new app, signs a user in through it, rotates its secret and deletes it                                                                                                                                                     | ✅     |

### Implementation References

- **Schemas**: `src/domain/models/app/automations/actions/auth/` (register-oauth-client, rotate-oauth-client-secret, delete-oauth-client)
- **Provider**: the app's OAuth server, which links the clients it registers to the MCP resource by default; that link is removed for these clients.

### Inspiration

- Auth0 Management API `POST /clients`, Keycloak admin `clients` resource, Zitadel management API: clients created by automation, secrets rotated by a call, never retyped.
