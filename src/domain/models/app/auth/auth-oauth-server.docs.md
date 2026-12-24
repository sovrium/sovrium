# OAuth Server

> Sovrium as the authorization server: other apps and AI clients sign users in through it and get tokens, found through one discovery document.

Use when the person asks: "let Claude sign in to my app", "can other apps log in with my app's accounts?", "where is my app's OpenID discovery document?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }] # any auth block turns the OAuth 2.1 and OpenID Connect server on
```

## Constraints on discovery

- Without an auth block, every auth route answers `404`.
- The discovery document's issuer is `<your address>/api/auth`. It also answers at `/.well-known/oauth-authorization-server/api/auth`, `/.well-known/openid-configuration/api/auth` and `/api/auth/.well-known/openid-configuration`.
- Lifetimes and other tuning are environment variables, never schema keys.

## Endpoints

- `GET /.well-known/oauth-authorization-server`: authorization-server metadata.
- `GET /.well-known/openid-configuration`: OpenID discovery metadata.
- `GET /.well-known/jwks.json`: public keys for verifying tokens.
- `POST /api/auth/oauth2/register`: dynamic client registration.
- `GET /api/auth/oauth2/authorize`: the authorization endpoint. A form `POST` to it is refused `405`.
- `POST /api/auth/oauth2/consent`: consent acknowledgement.
- `POST /api/auth/oauth2/continue`: resume after account select or post-login.
- `POST /api/auth/oauth2/token`: the token endpoint.
- `GET /api/auth/oauth2/userinfo`: claims for an access token.
- `POST /api/auth/oauth2/introspect`: token introspection, for a client holding a secret. A public client is refused `invalid_client`.
- `POST /api/auth/oauth2/revoke`: token revocation; a `client_id` is enough.
- `POST /api/auth/oauth2/get-client`: client lookup helper.

## Defaults

- Dynamic client registration: admins only.
- Access token lifetime: 1 hour. Refresh token lifetime: 30 days.
- Login page `/login`, consent page `/oauth/consent`, connected apps page `/oauth/connected-apps`.
- Proof key exchange (PKCE): required.
- Token signing: rotating EdDSA keys.

## Prove it live

`curl http://localhost:3000/.well-known/openid-configuration` prints JSON whose `issuer` ends in `/api/auth`.
