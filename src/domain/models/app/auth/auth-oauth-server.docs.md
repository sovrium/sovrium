# OAuth Server

> Sovrium as the authorization server: issuing tokens for downstream apps and AI clients, and the consent screen that refuses to let a client name itself.

Your app is an OAuth 2.1 and OpenID Connect authorization server. Other apps and AI clients sign users in through it. Any auth block turns it on.

```yaml
auth:
  strategies:
    - type: emailAndPassword
```

Without an auth block, every auth route answers `404`. A client finds every endpoint in the discovery document, whose issuer is `<your address>/api/auth`. It also answers at `/.well-known/oauth-authorization-server/api/auth`, `/.well-known/openid-configuration/api/auth` and `/api/auth/.well-known/openid-configuration`.

```bash
curl http://localhost:3000/.well-known/openid-configuration
```

## Endpoints

| Method | Path                                      | Purpose                                                                                         |
| ------ | ----------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `GET`  | `/.well-known/oauth-authorization-server` | Authorization-server metadata                                                                   |
| `GET`  | `/.well-known/openid-configuration`       | OpenID discovery metadata                                                                       |
| `GET`  | `/.well-known/jwks.json`                  | Public keys for verifying tokens                                                                |
| `POST` | `/api/auth/oauth2/register`               | Dynamic client registration                                                                     |
| `GET`  | `/api/auth/oauth2/authorize`              | The authorization endpoint; a form `POST` to it is refused `405`                                |
| `POST` | `/api/auth/oauth2/consent`                | Consent acknowledgement                                                                         |
| `POST` | `/api/auth/oauth2/continue`               | Resume after account select or post-login                                                       |
| `POST` | `/api/auth/oauth2/token`                  | The token endpoint                                                                              |
| `GET`  | `/api/auth/oauth2/userinfo`               | Claims for an access token                                                                      |
| `POST` | `/api/auth/oauth2/introspect`             | Token introspection, for a client holding a secret; a public client is refused `invalid_client` |
| `POST` | `/api/auth/oauth2/revoke`                 | Token revocation; a `client_id` is enough                                                       |
| `POST` | `/api/auth/oauth2/get-client`             | Client lookup helper                                                                            |

## Defaults

| Setting                     | Default                 |
| --------------------------- | ----------------------- |
| Dynamic client registration | Admins only             |
| Access token lifetime       | 1 hour                  |
| Refresh token lifetime      | 30 days                 |
| Login page                  | `/login`                |
| Consent page                | `/oauth/consent`        |
| Connected apps page         | `/oauth/connected-apps` |
| Proof key exchange (PKCE)   | Required                |
| Token signing               | Rotating EdDSA keys     |

Lifetimes and other tuning are environment variables, never schema keys.

## Registering a client

An admin registers a client while signed in. Every other caller gets `401`, and no client is written. With `SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION=true`, registration accepts any caller. A client's token carries the user's own role and table permissions, as in the interface.

When the server serves its AI tools (`MCP_ENABLED=true`, on the default `streamable-http` transport), a client such as Claude needs no registration. It names the `https` address of its metadata document as its `client_id`, and the server reads that document as the client's details. One client record serves everyone who connects it.

:::details Limits on what a client says about itself, and when its metadata document is refused

- A name of at most 100 characters, without line breaks or text-direction characters. A name left blank counts as no name.
- At most 10 redirect URIs of at most 2048 characters each, each host at most 253 characters.
- Client, logo, policy and terms addresses of at most 2048 characters each.
- Characters are Unicode code points, so an emoji counts as one. A registration beyond a limit answers `400 invalid_client_metadata` and nothing is stored.
- A name stored before the 100-character limit is shown cut to 100 characters and "…" on the consent screen, the connected apps page and its API, and the console's list. The record is unchanged.
- For a client known by its metadata document, the authorize request answers `400 invalid_client` when the document cannot be read, answers with a redirect, is not JSON, is larger than 5 KiB, names another `client_id` than its own address, or goes beyond the limits a registration is held to. No client is stored for it.
- A redirect URI the document does not list stops on the error page with `invalid_redirect`, before any consent screen.
- A private address is refused even with `SOVRIUM_ALLOW_PRIVATE_OUTBOUND`, unless `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lists its host and port. `SOVRIUM_EGRESS_ALLOW_HOSTS` and `SOVRIUM_EGRESS_PROXY` apply as to every outbound request.

:::

## The consent screen

The screen leads with the client's registered redirect address, where the browser goes on **Allow**. The client's own name follows, quoted and escaped. No client reads as verified: one known by its metadata document reads **Identified by** the host serving that document, and a registered client reads **Unverified**.

The screen names the signed-in account and its role. When the server serves its AI tools (`MCP_ENABLED=true`, on the default `streamable-http` transport), it lists the tables the account can use and the manual automations it may start, and asks whether the client may read only or read and change, starting on **Read only**. A read-only client sees and calls only the tools that change nothing, as a read-only API key does.

- An account that may change nothing through the AI tools is not asked. The client only reads, and stays read only if the account later gets more rights.
- An Allow with no choice, or an unknown value, connects read only. Connections made before this choice existed read and change.
- A client that asks again finds the screen on its current access, with a line saying so.
- A client whose every redirect is on this computer gets a warning: any program on the device can claim to be it. A scope the screen cannot describe shows by its raw name.

**Allow** returns to the redirect address with a code and the client's `state`. **Deny** returns `error=access_denied` and the same `state`. Under the buttons, a link leads to the connected apps page. The screen speaks the app's default language, English or French built in; reword it under `sovrium.oauthConsent.<key>` in `languages.translations`.

A signed-out user an application sends to authorize lands on your sign-in page (`auth.loginPage`, `/login` unless set), or on the engine's own when you declare none (**The built-in sign-in page** below). To brand it, declare a sign-in form on a page at that path.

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

Every way in on that page continues the request to the consent screen or the application: a password, a passkey, a single sign-on or social provider, a sign-in link, a sign-up, and the two-step code that finishes any of them. Cancelling at a provider returns to the sign-in page with the request. A signed-in user is sent on at once.

:::details What the consent screen and the sign-in page do with a pending request

- It redirects to `/login` with its own path and query as `callbackURL`, also when the session ends while the screen is open. The redirect is the same for a known and an unknown client, and stays on your origin. A `callbackURL` written into the consent link is carried, never obeyed.
- A user who owes a two-step code keeps the request on the code page.
- A user already signed in still sees the sign-in form when the application asked for a fresh sign-in (`prompt=login`) or a new account (`prompt=create`), or when the request carries `max_age`: the page cannot tell how old the session is.
- A request altered on the way or past its lifetime is ignored: the user is signed in to the form's own destination, and no application gets a code. A sign-in link checks the request again when it is opened.

:::

:::details When connecting fails

- Every failure on the way to the consent screen ends on a page of your app naming one reason and what to do: an unknown client, an unreadable metadata document, an unregistered redirect address, an altered or expired request, AI connections off, or an account with no access to share. That last page's **Back to** tells the client `access_denied`.
- Where the client and its redirect address are both registered, the client is told instead, with the OAuth error and its `state` (`invalid_target` when AI connections are off, as they are on the `stdio` transport). Otherwise nothing reaches the link's address.
- The page speaks the app's default language, is reworded under `sovrium.oauthError.<key>`, and never shows text carried in the link. `/api/auth/error` answers with it.
- A sign-in that fails at a provider with no application behind it ends on the same page, saying only that signing in did not go through, with a link back to the sign-in page.
- A suspended account is told, after the right password only, to contact the administrator. A sign-in refused by an allowed-domain or network rule only says it failed.
- A network rule on the API also blocks hosted AI clients, which call from their own servers.

:::

## The built-in sign-in page

With sign-in on and no page at the sign-in path, the engine serves its own in the app's default language, with the ways in the app enables: single sign-on and social providers, a passkey, email and password, a sign-in link, and the two-step code form. An open app adds a sign-up form; a closed one says to ask the administrator.

Opened directly, it signs the user in to `auth.landingPath`, else to `/`, and so does a code typed there. A page you declare at that path replaces it; `sovrium validate` and the server's start warn while the engine's page is served. Its password form links to your reset page when one exists and `SMTP_HOST` is set.

Reword it under `sovrium.signInPage.<key>`: `title`, `sendLink`, `secondStep`, `signUp` and `signUpClosed`. The forms keep their own `auth.*`, `passkey.*`, `sso.*` and `twoFactor.*` words.

```yaml
languages:
  default: fr
  supported: [{ code: fr, locale: fr-FR, label: Français }]
  translations:
    fr:
      sovrium.signInPage.title: Accès à l’atelier
```

## Connected apps

`/oauth/connected-apps` lists the clients the signed-in user connected, newest first: who vouches for each, when she connected it, when it last obtained access, its role and, when the server serves its AI tools (`MCP_ENABLED=true` on the default transport), what it reaches: on a read-only connection the tables the account may read, on a read-and-change one every table the account can use and the manual automations it may start. A signed-out visitor is sent to sign in and brought back. Reword it under `sovrium.oauthConnectedApps.<key>`.

Each row says whether the client may read only or read and change. **Change access** changes it without reconnecting, from the client's next call, and asks first before allowing changes. The operator's list (`GET /api/admin/mcp/clients`) shows it and cannot change it. **Disconnect** asks first, then ends the connection; connecting again shows the consent screen again.

The same list is an API for the signed-in user. Each row carries `access`, `read` or `full`. Another user's connection, or an id that does not exist, answers the same `404`; another `access` value answers `400`.

```bash
GET    /api/account/connected-apps        # { "connections": [ ... ] }
PATCH  /api/account/connected-apps/{id}   # { "access": "read" } answers the row
DELETE /api/account/connected-apps/{id}   # { "disconnected": true }
```

The library's `/api/auth/oauth2/delete-consent`, `/api/auth/oauth2/update-consent` and `/api/auth/oauth2/get-consent` are closed: use the page or its API, which end or change the tokens too. `/api/auth/oauth2/get-consents` still lists the user's own consents.

:::details When a connection ends, and what outlives it

- An ended connection's refresh tokens stop working, its access tokens are refused at the MCP endpoint and the claims endpoint, and a code not yet exchanged is refused `invalid_grant`, even after the user connects the client again. Introspection answers `{ "active": false }`.
- Signing out ends nothing: a client that asked for `offline_access` gets a new access token with its refresh token.
- These end every connection the account holds: a ban, lifting a ban, a password reset, an admin setting the password, a password change with `revokeOtherSessions: true`, turning on two-step verification, deleting the account. Lifting a ban brings nothing back. If the connections cannot be ended, the ban or unban reports an error and can be tried again.
- A plain password change keeps the connections. If a password leaked, reset it, or change it with `revokeOtherSessions: true`, then check `/oauth/connected-apps`.
- A token issued for a named resource is signed, so `/api/auth/oauth2/revoke` answers `unsupported_token_type`; it stops working when its session ends. A client that asks for no resource gets an ordinary token it can revoke.
- Deleting an account leaves no token of it stored.

:::

## On the audit trail

Each act on a connection writes one entry to the admin audit log, under the resource type **AI client**. All the entries about one account's connection to one client share one resource id, the id the console's AI clients list uses, so `/_admin/audit-log` filtered by that resource type reads the whole life of a connection.

| Action                      | When                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Actor                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `ai_client.connected`       | The user allows the client on the consent screen. `metadata.access` says what the Allow gave, `read` or `full`. A client signing in again under a consent that stands writes nothing.                                                                                                                                                                                                                                                                                                                                                                                                                               | The user                                                                              |
| `ai_client.denied`          | The user refuses the client on the consent screen.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | The user                                                                              |
| `ai_client.disconnected`    | A connection ends. One entry per connection ended, none when there was none to end. `metadata.cause` says why: `disconnected`, `operator`, `ban`, `unban`, `password_reset`, `password_change`, `password_set`, `two_factor_enabled`, `invitation_revoked` (an administrator withdrew the invitation of an account that had already signed in another way, which bans it) or `invitation_declined` (the invitation was declined from its link, which bans an account that signed in another way but has no way in left). If the entry cannot be written, the connection still ends and the server logs the failure. | Whoever acted: the user, the admin, or the automation, named in `metadata.automation` |
| `ai_client.refresh_refused` | The token endpoint refuses a refresh token it issued, because its connection has ended, and deletes it. A made-up token writes nothing, and a retry with the deleted one writes nothing more.                                                                                                                                                                                                                                                                                                                                                                                                                       | The system                                                                            |
| `ai_client.access_changed`  | The user changes a connection's access on the connected apps page. `metadata.access` is the access from now on, `metadata.previousAccess` the one before. The same access writes nothing.                                                                                                                                                                                                                                                                                                                                                                                                                           | The user                                                                              |

Every entry names the client as the console does (`client`, `identifiedBy`, `redirectOrigin`) and the account by its id (`account`), never a token, a scope or the client's `client_id`. Signing out, a role change and account deletion write none. Entries outlive an erased account, with no address or name of hers and her id gone from the actor.

Each MCP tool call in `system.ai_tool_calls` names its OAuth client's stored row id in `oauth_client_id`, empty for a call made with an API key. A user's data export (`GET /api/account/export`) lists her connected clients under `connectedApps` with her connected apps page's fields: `name`, `identifiedBy`, `redirectOrigin`, `connectedAt`, `lastActiveAt` and `access`. Her acts on them are in its `auditTrail`.

## Related reading

- **Post-Login Landing**: how `callbackURL` brings a user back after sign-in.
- **Connecting a Client**: connecting an AI client over MCP.
