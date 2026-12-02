# OAuth Server

> Sovrium as the authorization server: issuing tokens for downstream apps and AI clients, and the consent screen that refuses to let a client name itself.

Your app is an OAuth 2.1 and OpenID Connect authorization server. Other apps and AI clients sign users in through it. Any auth block turns it on.

```yaml
auth:
  strategies:
    - type: emailAndPassword
```

Without an auth block, every auth route answers `404`.

A client finds every endpoint in the discovery document.

```bash
curl http://localhost:3000/.well-known/openid-configuration
```

## Endpoints

| Method | Path                                      | Purpose                                       |
| ------ | ----------------------------------------- | --------------------------------------------- |
| `GET`  | `/.well-known/oauth-authorization-server` | Authorization-server metadata                 |
| `GET`  | `/.well-known/openid-configuration`       | OpenID discovery metadata                     |
| `GET`  | `/.well-known/jwks.json`                  | Public keys for verifying tokens              |
| `POST` | `/api/auth/oauth2/register`               | Dynamic client registration                   |
| `GET`  | `/api/auth/oauth2/authorize`              | The authorization endpoint                    |
| `POST` | `/api/auth/oauth2/consent`                | Consent acknowledgement                       |
| `POST` | `/api/auth/oauth2/continue`               | Resume after account select or post-login     |
| `POST` | `/api/auth/oauth2/token`                  | The token endpoint                            |
| `GET`  | `/api/auth/oauth2/userinfo`               | Claims for an access token                    |
| `POST` | `/api/auth/oauth2/introspect`             | Token introspection; the client authenticates |
| `POST` | `/api/auth/oauth2/revoke`                 | Token revocation; a `client_id` is enough     |
| `POST` | `/api/auth/oauth2/get-client`             | Client lookup helper                          |

## Defaults

| Setting                     | Default             |
| --------------------------- | ------------------- |
| Dynamic client registration | Admins only         |
| Access token lifetime       | 1 hour              |
| Refresh token lifetime      | 30 days             |
| Login page                  | `/login`            |
| Consent page                | `/oauth/consent`    |
| Proof key exchange (PKCE)   | Required            |
| Token signing               | Rotating EdDSA keys |

Lifetimes and other tuning are environment variables, never schema keys.

## Registering a client

An admin registers a client while signed in. Every other caller gets `401`, and no client is written.

AI clients such as Claude Desktop register themselves before anyone signs in. To let them, the operator sets `SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION=true`. Registration then accepts any caller.

A client's token carries the user's own role and table permissions, as in the interface.

:::details When a token cannot be revoked

- A token issued for a named resource is signed, so `/api/auth/oauth2/revoke` answers `unsupported_token_type`. Sign the user out instead: introspection checks the live session, and the token stops working at once.
- A client that asks for no resource gets an ordinary token it can revoke.

:::

## The consent screen

The screen leads with the client's registered redirect address, read from its stored record. That is where the browser goes if the user accepts. A client's own name is shown below it, quoted and escaped.

A client reads **Verified** only when a third party vouched for its details. A client that registered itself reads **Unverified**. Every scope is listed, and one the screen cannot describe shows by its raw name.

**Allow** returns to the redirect address with a code and the client's `state`. **Deny** returns `error=access_denied` and the same `state`.

Declare a sign-in form on your `/login` page. A signed-out user an application sends to authorize lands there.

```yaml
pages:
  - name: login
    path: /login
    components:
      - type: form
        action:
          type: auth
          method: login
          strategy: email
          onSuccess: { navigate: /apps } # only when no application sent the user
```

Signing in continues the request: to the consent screen, or straight back to the application. A user who is already signed in and opens the page with a request is sent on at once.

:::details What the consent screen does without a session

- It redirects to `/login` with its own path and query as `callbackURL`. The same happens when the session ends while the screen is open.
- The redirect is the same for a known and an unknown client id, and it always stays on your origin. A `callbackURL` written into the consent link is carried, never obeyed.
- A user who owes a two-step code keeps the request on the code page; checking the code continues it.
- A request altered on the way or past its lifetime is ignored: the user is signed in and goes to the form's own destination, and no application gets a code.

:::

:::details When a signed-in user still sees the sign-in form

- The application asked for a fresh sign-in (`prompt=login`) or a new account (`prompt=create`). The form shows instead.
- The request carries `max_age`. The form shows, because the page cannot tell how old the session is.

:::

## Related reading

- **Post-Login Landing**: how `callbackURL` brings a user back after sign-in.
- **Connecting a Client**: connecting an AI client over MCP.
