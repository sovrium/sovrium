# Single Sign-On (OIDC & SAML)

> Let people sign in with the identity provider their organisation already runs (Okta, Entra ID, Google Workspace, Keycloak, JumpCloud) over OpenID Connect or SAML 2.0.

Use when the person asks: "staff sign in with Okta", "connect our Microsoft Entra ID", "add SAML single sign-on", "SSO only, no passwords".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: OKTA_CLIENT_ID }, { key: OKTA_CLIENT_SECRET }]
auth:
  strategies: [{ type: emailAndPassword }] # optional: omit it for SSO-only sign-in
  sso:
    - id: okta # part of the callback URL: pick it once
      type: oidc
      label: Sign in with Okta
      domains: [acme.example]
      oidc:
        {
          issuer: 'https://acme.okta.com',
          clientId: $env.OKTA_CLIENT_ID,
          clientSecret: $env.OKTA_CLIENT_SECRET,
        }
pages:
  - {
      name: sign-in,
      path: /login,
      components: [{ type: form, action: { type: auth, method: login, strategy: sso } }],
    }
```

Each provider is one entry under `auth.sso`, with a sign-in button; an address on one of its `domains` goes to it. Register at the provider `<BASE_URL>/api/auth/sso/callback/<id>` (OIDC) or the ACS URL `<BASE_URL>/api/auth/sso/saml2/sp/acs/<id>` (SAML). OIDC reads the endpoints and keys from `<issuer>/.well-known/openid-configuration` and verifies the ID token against them; PKCE is on, turn it off only for a provider that rejects it. SAML takes the provider's metadata XML, or its `entityId`, `entryPoint` (sign-on URL) and `cert` (signing certificate); hand the provider your metadata from `<BASE_URL>/api/auth/sso/saml2/sp/metadata?providerId=<id>`. Roles and sign-up are on **SSO Roles & Sign-up**; domains on **SSO Domains & Account Linking**.

## Constraints

- Providers exist only in config. No endpoint adds one at runtime, so nobody can repoint your sign-in over HTTP.
- A literal `clientSecret` is refused. Write `$env.NAME` and declare the variable in `env`; `sovrium validate` names a missing one.
- The id `sovrium-cloud` is reserved for apps hosted on Sovrium Cloud (**Sovrium Cloud Sign-in**).
- An `auth` block with neither a strategy nor an SSO provider is refused.
- A provider whose `$env.` values are unset or blank is off: no button, and its sign-in and callback answer `404`. Its domains stay closed to other accounts. The server names it at start with the variables to set.
- A provider is not trusted for your app's writes. A SAML provider may post its answer to its own ACS URL; any other signed-in request from a provider's site answers 403, like one from any site but BASE_URL.
- A SAML response with a bad signature, the wrong audience or an expired date signs nobody in.

## Constraints on the sign-in button

- A `login` form with `strategy: sso` draws one button per provider. When a provider lists `domains`, it also draws an email field that routes by domain. Set `provider` to draw one button only.
- After sign-in the user goes to the action's `onSuccess` destination, which must be a path of this app.
- On a sign-in page an application's sign-in request opened, signing in through a provider continues that request (**OAuth Server**). The server keeps the request beside the provider's leg, where neither the provider nor the browser can change it. A sign-in refused or cancelled at the provider comes back to the sign-in page with the request still in it, so another way in continues it.

## Prove it live

Start the app without `OKTA_CLIENT_SECRET`: the start log names the provider and the variable, and `/api/auth/sso/callback/okta` answers `404`.

## Configuration

<!-- sovrium:options SsoProviderSchema -->

<!-- sovrium:options SsoOidcConfigSchema -->

<!-- sovrium:options SsoSamlConfigSchema -->
