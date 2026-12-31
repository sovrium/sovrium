# Auth Actions: Sign-in Clients

> Register, rotate and delete OpenID Connect sign-in clients from inside a workflow, so another app signs its people in through this one.

Use when the person asks: "let each new app sign in with our accounts", "give the new site single sign-on", "rotate the client secret", "remove the sign-in client of a deleted app".

## Operation

No operation ships for this yet: edit the config below.

## Config

The app is an OpenID Connect provider. `registerOAuthClient` gives another app a client of its own.

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - name: apps
    fields:
      - { id: 1, name: slug, type: single-line-text }
      - { id: 2, name: sso_client_id, type: single-line-text }
      - { id: 3, name: sso_client_secret, type: single-line-text }
automations:
  - name: register-sign-in-client
    trigger: { type: record, table: apps, events: [create] }
    actions:
      - name: register
        type: auth
        operator: registerOAuthClient
        props:
          name: '{{trigger.data.record.slug}}'
          redirectUri: 'https://{{trigger.data.record.slug}}.riverside.example/api/auth/callback/riverside'
      - name: keep
        type: record
        operator: update
        props:
          table: apps
          filter:
            { conditions: [{ field: id, operator: equals, value: '{{trigger.data.record.id}}' }] }
          data:
            sso_client_id: '{{steps.register.clientId}}'
            sso_client_secret: '{{steps.register.clientSecret}}'
```

## Constraints

- `registerOAuthClient` (`name`, `redirectUri`) outputs `clientId` and `clientSecret`; the secret reads `***` in the run history.
- `rotateOAuthClientSecret` (`clientId`) replaces the secret at once and outputs `clientId`, `clientSecret`.
- `deleteOAuthClient` (`clientId`) outputs `clientId`, `deleted`; `deleted: false` for a client that does not exist.
- These steps run only in an automation whose every start authenticates its caller.
- `redirectUri` must be an absolute `https` address without a fragment. `http` is accepted on `localhost`, `127.0.0.1` and `[::1]` only, and the client then returns to that exact address, port included.
- The address may not use port 0, nor hold a backslash or a control character such as a tab or a line break.
- The client is fixed otherwise: PKCE, authorization code only, `openid email profile`, no consent screen, and never a client of the app's MCP server.

## Prove it live

Add an app row: its `sso_client_id` fills in, the run history shows the secret as `***`, and the other app signs in through this one with that client.
