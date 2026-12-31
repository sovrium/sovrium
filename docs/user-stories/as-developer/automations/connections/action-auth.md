# HTTP & Webhook Actions with Connections

> **Feature Area**: Automations - Connections
> **Schema**: `src/domain/models/app/connections/`

## US-AUTOMATIONS-CONNECTIONS-ACTION-AUTH: HTTP & Webhook Actions with Connections

**As a** developer,
**I want to** reference connections in HTTP and webhook actions,
**so that** authentication headers are automatically injected into outgoing requests without hardcoding credentials.

### Overview

When an HTTP or webhook action specifies a `connection` prop, Sovrium resolves the connection, retrieves the current credentials, and injects them into the outgoing request. The injection method depends on the connection type:

| Connection Type | Injection Method                                       |
| --------------- | ------------------------------------------------------ |
| `apiKey`        | Sets `header` with `prefix + key` value                |
| `oauth2`        | Sets `Authorization: Bearer <access_token>` header     |
| `basic`         | Sets `Authorization: Basic <base64(user:pass)>` header |
| `bearer`        | Sets `Authorization: Bearer <token>` header            |

### Configuration

```yaml
automations:
  - name: sync-data
    trigger:
      type: cron
      expression: '0 * * * *'
    actions:
      # HTTP request with OAuth2 connection — token auto-injected
      - name: fetchData
        type: http
        operator: request
        props:
          url: https://api.example.com/data
          method: GET
          connection: google-drive

      # Webhook action with API key connection
      - name: notifySlack
        type: webhook
        operator: send
        props:
          url: https://hooks.slack.com/services/xxx
          method: POST
          connection: my-slack-key
          body:
            text: 'Data synced: {{fetchData.result.count}} records'
```

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                                                                                                                                     | Status |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-CONNECTION-040 | HTTP action with apiKey connection injects key in configured header with prefix                                                                                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-CONNECTION-041 | HTTP action with oauth2 connection injects Bearer token in Authorization header                                                                                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-CONNECTION-042 | HTTP action with basic connection injects Base64-encoded credentials in Authorization header                                                                                                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-CONNECTION-043 | HTTP action with bearer connection injects token in Authorization header                                                                                                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-CONNECTION-044 | Webhook action with connection injects credentials the same way as HTTP action                                                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-CONNECTION-045 | OAuth2 connection triggers automatic token refresh if access token is expired before injection                                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-CONNECTION-046 | Action fails with clear error if referenced connection does not exist                                                                                                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-CONNECTION-047 | Action fails with clear error if OAuth2 connection is disconnected (no tokens)                                                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-CONNECTION-084 | The injected header actually appears on the outbound HTTP request (verifiable on the wire) and no spurious Authorization header is added when a custom header was configured                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-CONNECTION-085 | An apiKey connection with a configured `prefix` injects `<prefix> <key>` on the outbound header: exactly one space, no leading or trailing whitespace                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-CONNECTION-086 | Outbound `Authorization: Basic <base64(user:pass)>` decodes to the configured username:password (verifiable on the wire)                                                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-CONNECTION-087 | Outbound `Authorization: Bearer <token>` matches the connection's configured token byte-for-byte (verifiable on the wire)                                                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-CONNECTION-088 | Outbound `Authorization: Bearer ...` carries the stored access token (decrypted), NOT `client_secret` or any other credential                                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-CONNECTION-089 | When the referenced connection row is deleted at runtime (race / external delete), the run records `status: failed` and `error` references the missing connection by name                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-CONNECTION-090 | Webhook send action injection observable on the wire: same headers as HTTP action, plus the rendered body                                                                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-CONNECTION-098 | apiKey connection resolves a `$env.VAR` reference in `props.key` to the environment value before injecting (the literal `$env.` string never reaches the wire)                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-CONNECTION-099 | bearer (`props.token`) and basic (`props.username` / `props.password`) connections resolve `$env.VAR` references to environment values before injecting                                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-CONNECTION-112 | When a connection's credential comes from an environment variable that is not set, a run that needs it is recorded **skipped** with a reason naming the connection and the variable; no request is sent, the run is not retried and no failure alert is emailed                                                                                               | ✅     |
| APP-AUTOMATION-CONNECTION-113 | A credential that is set but refused by the service is still a failure: the request is sent, the run fails and the failure alert is emailed                                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-CONNECTION-115 | A connection-bound http or webhook step whose URL host comes from run data (the whole URL one template, or a template in the scheme, host or port, or glued to the host before the first written `/`) is refused when the config loads, naming the automation and the step; a template in the path or query, or a URL read whole from `$env.VAR`, still loads | ✅     |
| APP-AUTOMATION-CONNECTION-116 | A connection named by an http or webhook step must declare `baseUrl`: the config is refused at load naming the automation, the step and the connection; a connection no http or webhook step names keeps `baseUrl` optional                                                                                                                                   | ✅     |
| APP-AUTOMATION-CONNECTION-117 | A step whose written URL is on another origin (scheme, host or port) than its connection's `baseUrl` is refused at load, naming that origin, unless the connection lists it in `allowedOrigins`; another path on the same origin loads                                                                                                                        | ✅     |
| APP-AUTOMATION-CONNECTION-118 | At run time an http or webhook step whose URL resolves to an origin its connection does not allow fails without sending any request, and its error names the origins the credential may go to; the bound origin still receives the credential                                                                                                                 | ✅     |
| APP-AUTOMATION-CONNECTION-119 | A 307 or 308 redirect from the bound origin to another origin is followed without the credential: neither the `Authorization` header nor an API key under its own header name reaches the other origin                                                                                                                                                        | ✅     |
| APP-AUTOMATION-CONNECTION-120 | A connection sends its credential to an origin listed in `allowedOrigins`, and a step whose URL resolves to an origin it lists nowhere sends nothing                                                                                                                                                                                                          | ✅     |

### A credential is bound to its service's origin

A connection's credential is sent only to the service it belongs to. A template placed INSIDE a URL is encoded as one path segment, but a URL that is entirely one expression is not, and a template glued to the host can extend the host name.

Three rules hold it there:

1. **When the config loads**, an http or webhook step that names a connection must have its host fixed by the config: written out, or read whole from `$env.VAR`. A template may sit in the path or the query, never in the scheme, the host or the port, and never before the first `/` that follows the host. Refused with `Automation '<automation>' action '<step>' sends the '<connection>' connection's credential to a URL whose host is not fixed in the config. Write the scheme and host literally or as $env.VAR, and put templates only in the path or query`.
2. **When the config loads**, a connection named by an http or webhook step declares `baseUrl`, the address its credential is bound to. Refused with `Automation '<automation>' action '<step>' uses connection '<connection>', which declares no baseUrl. A connection used by an http or webhook step must declare the baseUrl its credential is bound to`. When both the step URL and the `baseUrl` are written out, their origins must match, or the step's origin must be listed in `allowedOrigins`: refused with `Automation '<automation>' action '<step>' sends the '<connection>' connection's credential to <origin>, which is neither the origin of its baseUrl nor one of its allowedOrigins`. A connection no http or webhook step names keeps `baseUrl` optional.
3. **At run time**, once `$env.` and `$token.` are resolved, the credential is attached only when the request's origin is the origin of `baseUrl` or one listed in `allowedOrigins`. Otherwise the step fails and nothing is sent: `Connection '<connection>' sends its credential only to <allowed origins, comma-separated>; the request to <origin> was not sent`. A redirect to another origin is followed without the credential headers, an API key under its own header name included.

`allowedOrigins` exists for a service whose API is spread over several hosts (Google's Drive API at `www.googleapis.com`, its Sheets API at `sheets.googleapis.com`). Each entry is an origin, `https://host[:port]` with no path, or `$env.VAR`.

```yaml
connections:
  - name: google
    type: oauth2
    baseUrl: https://www.googleapis.com
    allowedOrigins: [https://sheets.googleapis.com]
    props:
      { provider: google, clientId: $env.GOOGLE_CLIENT_ID, clientSecret: $env.GOOGLE_CLIENT_SECRET }
```

A connection an http or webhook step names carries the service's API root as `baseUrl`. The comparison is by origin, so the `baseUrl` path is not a prefix the step URL must keep.

The binding is the default, with nothing to switch on: the config alone decides where a credential goes, never run data.

### `$env.` Resolution in Connection Credentials

Connection credential props are documented (`src/domain/models/app/connections/props.ts`) as supporting `$env.VAR` references so secrets stay out of config:

| Connection Type | Env-resolvable Props          |
| --------------- | ----------------------------- |
| `apiKey`        | `key`                         |
| `bearer`        | `token`                       |
| `basic`         | `username`, `password`        |
| `oauth2`        | `clientId`, `clientSecret`, … |

When an action references such a connection, Sovrium MUST resolve any `$env.VAR` reference in the credential prop to its environment value (OS env, falling back to the schema `default`) at delivery time — exactly as the webhook auth-header builder (`src/infrastructure/webhooks/auth-headers.ts`) does via `resolveEnvRef`. The literal `$env.VAR` string MUST NEVER be sent on the wire.

```yaml
env:
  - key: PARTNER_API_TOKEN
    description: API token for the partner service

connections:
  - name: partner-api
    type: apiKey
    props:
      key: $env.PARTNER_API_TOKEN # resolved to the env value before injection
      header: X-API-Key
```

### Implementation References

- **Schema**: `src/domain/models/app/connections/index.ts`, `src/domain/models/app/connections/props.ts`
- **HTTP action**: `src/domain/models/app/automations/actions/http/http-action.ts`
- **Webhook action**: `src/domain/models/app/automations/actions/webhook/webhook-action.ts`
- **Static auth-header builder**: `src/application/use-cases/automations/action-handlers/auth-headers.ts` (`buildStaticAuthHeader`)
- **Env resolution helper**: `src/application/use-cases/automations/resolve-env-vars.ts` (`resolveEnvInString` / `buildEnvLookup`)
- **Reference behavior (webhook path)**: `src/infrastructure/webhooks/auth-headers.ts` (`resolveEnvRef`)
- **Specs**: `specs/automations/connections/action-auth.spec.ts` (APP-AUTOMATION-CONNECTION-098, -099)
