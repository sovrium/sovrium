# Single Sign-On (OIDC & SAML)

> Let people sign in with the identity provider their organisation already runs (Okta, Entra ID, Google Workspace, Keycloak, JumpCloud) over OpenID Connect or SAML 2.0, declared in config.

Each identity provider is one entry under `auth.sso`. Each gets a sign-in button, and an address on one of its `domains` goes to it.

```yaml
env:
  - key: OKTA_CLIENT_ID
  - key: OKTA_CLIENT_SECRET
auth:
  strategies:
    - type: emailAndPassword # optional: omit it for SSO-only sign-in
  sso:
    - id: okta # part of the callback URL: pick it once
      type: oidc
      label: Sign in with Okta
      domains: [acme.com]
      oidc:
        issuer: https://acme.okta.com
        clientId: $env.OKTA_CLIENT_ID
        clientSecret: $env.OKTA_CLIENT_SECRET
```

Providers exist only in config. No endpoint adds one at runtime, so nobody can repoint your sign-in over HTTP.

Register this callback at the provider:

| Protocol | Register this URL at the provider                     |
| -------- | ----------------------------------------------------- |
| OIDC     | `<BASE_URL>/api/auth/sso/callback/<id>`               |
| SAML     | `<BASE_URL>/api/auth/sso/saml2/sp/acs/<id>` (ACS URL) |

:::details When a provider is refused or stays off

- A literal `clientSecret` is refused. Write `$env.NAME` and declare the variable in `env`; `sovrium validate` names a missing one.
- The id `sovrium-cloud` is reserved for apps hosted on Sovrium Cloud (see **User Management**).
- An `auth` block with neither a strategy nor an SSO provider is refused.
- A provider whose `$env.` values are unset or blank is off: no button, and its sign-in and callback answer `404`. Its domains stay closed to other accounts. The server names it at start with the variables to set.
- A provider is not trusted for your app's writes. A SAML provider may post its answer to its own ACS URL; any other signed-in request from a provider's site answers 403, like one from any site but BASE_URL.

:::

## OpenID Connect

Sovrium reads the endpoints and keys from `<issuer>/.well-known/openid-configuration` and verifies the ID token against them. PKCE is on; turn it off only for a provider that rejects it.

## SAML 2.0

Give the provider's metadata XML, or its `entityId`, `entryPoint` (sign-on URL) and `cert` (signing certificate). Hand the identity provider your metadata from `<BASE_URL>/api/auth/sso/saml2/sp/metadata?providerId=<id>`.

A response with a bad signature, the wrong audience or an expired date signs nobody in.

## The sign-in button

A sign-in form with the `sso` strategy draws one button per provider. When a provider lists `domains`, it also draws an email field that routes by domain. Set `provider` to draw one button only.

```yaml
- type: form
  action:
    type: auth
    method: login
    strategy: sso
```

After sign-in the user goes to the action's `onSuccess` destination, which must be a path of this app.

On a sign-in page an application's sign-in request opened, signing in through a provider continues that request instead (see **OAuth Server**). The server keeps the request beside the provider's leg, where neither the provider nor the browser can change it. A sign-in refused or cancelled at the provider comes back to the sign-in page with the request still in it, so another way in continues it.

## Roles

A new SSO user gets `auth.defaultRole`. To take the role from the provider, map one claim. The mapping runs at every sign-in, so removing someone from `it-admins` demotes them at their next sign-in.

```yaml
auth:
  sso:
    - id: okta
      type: oidc
      label: Sign in with Okta
      oidc:
        issuer: https://acme.okta.com
        clientId: $env.OKTA_CLIENT_ID
        clientSecret: $env.OKTA_CLIENT_SECRET
      roleMapping:
        claim: groups
        map:
          it-admins: admin # tried in order: the first match decides
          staff: member
        default: viewer
env:
  - key: OKTA_CLIENT_ID
  - key: OKTA_CLIENT_SECRET
```

A value the map does not list gets `default`. `default` can never be an admin-tier role.

## Who may sign up

A provider's `allowSignUp` inherits `auth.allowSignUp`, which is closed by default. Closed, only existing accounts (invited, created by an admin, provisioned by SCIM) sign in through it. An SSO-only workforce app usually sets the provider's `allowSignUp: true`.

A provider without `domains` routes and links nothing, yet while sign-up is open any account it vouches for can create one. For a provider anyone can join, set `allowSignUp: false`.

## Session length

`sessionLength` ends a session opened through the provider that long after sign-in, such as one shift. The shorter of it and `auth.sessions.absoluteTimeout` applies.

Renaming, removing or switching off a provider ends its sessions. People on its domain who also hold a password, passkey or code follow the app's own limits; to hold them all to the provider's length, declare no other way in.

## Domains and account linking

A domain a provider lists belongs to it. People on that domain sign up through the provider. On their first SSO sign-in, existing accounts on the domain are linked to the provider instead of duplicated.

:::details What a provider's domains close to other sign-ins

- A domain belongs to one provider. Listing it twice is refused.
- A password sign-up on the domain is refused like a closed sign-up, and nobody can change their address to one on it.
- A sign-in link or code never opens a new account there. Existing accounts keep signing in by link or code.
- A social provider never creates an account there: it lands on your error page with `?error=EMAIL_PASSWORD_SIGN_UP_DISABLED`.
- A social provider not already linked to an account on the domain lands on `?error=EMAIL_DOMAIN_OWNED_BY_IDENTITY_PROVIDER` with no session. A signed-in person cannot add one either.
- Declaring a provider turns on `requireEmailVerification` for the password strategy unless you set it (see **Email & Password**).

:::

:::details When an existing account is not linked

- Only an address on the provider's `domains`, already verified here, is linked. An unconfirmed account fails the sign-in.
- Over OpenID Connect the provider must assert `email_verified: true`.
- Once linked, a later sign-in with the same email under another subject is refused.
- A refused sign-on shows one message whatever the reason, so it never reveals whether an account exists. The server log names the check and the provider.
- A protocol failure (an expired sign-on, the provider's own error) keeps its own message. A banned account on the provider's domains is answered as banned.

:::

:::details SSO with `allowedEmailDomains`

- Every provider must declare `domains`, each one listed, and signs in only addresses on them.
- A SAML provider's signed assertion proves addresses on its own `domains`. An OIDC provider proves them by asserting them verified.
- A provider proves the stored address at every sign-on, so accounts made before the list keep signing in. A sign-on asserting another address proves nothing.
- `claimMapping.email` must be the standard `email` claim.
- Without the list, a provider can make an account outside its `domains`, but its address is unproved and never linked.

:::

## Configuration

<!-- sovrium:options SsoProviderSchema -->

<!-- sovrium:options SsoOidcConfigSchema -->

<!-- sovrium:options SsoSamlConfigSchema -->
