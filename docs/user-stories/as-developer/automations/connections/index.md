# Connections Overview

> **Feature Area**: Automations - Connections
> **Schema**: `src/domain/models/app/connections/`

## Connection Types Index

Connections are top-level configuration objects that define how Sovrium authenticates with external services. They are referenced by name from automation actions (e.g., AI actions, HTTP actions) to provide credentials without hardcoding secrets in action definitions.

| Story                          | Topic                                   | User Story                                     |
| ------------------------------ | --------------------------------------- | ---------------------------------------------- |
| US-AUTOMATIONS-CONNECTIONS-001 | Connection Configuration                | [configuration.md](configuration.md)           |
| US-AUTOMATIONS-CONNECTIONS-002 | OAuth2 Authorization Code Flow          | [oauth2-flow.md](oauth2-flow.md)               |
| US-AUTOMATIONS-CONNECTIONS-003 | OAuth2 Token Refresh                    | [token-refresh.md](token-refresh.md)           |
| US-AUTOMATIONS-CONNECTIONS-004 | HTTP & Webhook Actions with Connections | [action-auth.md](action-auth.md)               |
| US-AUTOMATIONS-CONNECTIONS-005 | Client Credentials Grant                | [client-credentials.md](client-credentials.md) |
| US-AUTOMATIONS-CONNECTIONS-006 | Custom OAuth2 Parameters                | [custom-params.md](custom-params.md)           |
| US-AUTOMATIONS-CONNECTIONS-007 | Per-User Connection Tokens              | [per-user-tokens.md](per-user-tokens.md)       |
| US-AUTOMATIONS-CONNECTIONS-008 | App-Scoped Connection Tokens            | [app-scoped-tokens.md](app-scoped-tokens.md)   |

## Connection Type Summary

| Type     | Props                                                                                                                                                                                        | Use Case                                |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `apiKey` | `key`, `header`, `prefix`                                                                                                                                                                    | API key in custom header (e.g., OpenAI) |
| `oauth2` | `clientId`, `clientSecret`, `authorizationUrl`, `tokenUrl`, `scopes`, `redirectUri`, `grantType`, `pkce`, `audience`, `authenticationMethod`, `extraAuthParams`, `extraTokenParams`, `scope` | OAuth2 flows (e.g., Google, GitHub)     |
| `basic`  | `username`, `password`                                                                                                                                                                       | HTTP Basic auth (legacy systems)        |
| `bearer` | `token`                                                                                                                                                                                      | Static bearer token                     |

## Usage in Actions

Connections are referenced by name in action props:

```yaml
automations:
  - name: ai-workflow
    trigger:
      type: webhook
    actions:
      # AI action references connection by name
      - name: generateSummary
        type: ai
        operator: generate
        props:
          prompt: 'Summarize: {{trigger.data.text}}'
          connection: my-openai

      # HTTP action can also reference a connection
      - name: uploadToGDrive
        type: http
        operator: request
        props:
          url: https://www.googleapis.com/upload/drive/v3/files
          method: POST
          connection: google-drive
          body:
            name: 'summary.txt'
            content: '{{generateSummary.result}}'
```

## Architecture Note

Connections are documented under `automations/connections/` in user stories because they primarily enable action authentication. However, they are implemented as a **top-level schema concern** (`src/domain/models/app/connections/`, `specs/automations/connections/`, YAML key `connections:`) because connections can be reused independently of automations (e.g., AI features, future integrations). This mirrors how `tables:` is top-level even though Records API is a separate feature area.

## Implementation References

- **Schema**: `src/domain/models/app/connections/index.ts`
- **Cross-validation**: Actions with `connection` prop must reference a valid connection name
