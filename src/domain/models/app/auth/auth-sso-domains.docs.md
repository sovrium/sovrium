# SSO Domains & Account Linking

> What a provider's domains close to other sign-ins, and when an existing account is linked to the provider instead of duplicated.

Use when the person asks: "everyone at acme.example must use SSO", "existing users should keep their data after we switch to SSO", "why can't this person sign in with Google any more?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: OKTA_CLIENT_ID }, { key: OKTA_CLIENT_SECRET }]
auth:
  strategies: [{ type: emailAndPassword }]
  sso:
    - id: okta
      type: oidc
      label: Sign in with Okta
      domains: [acme.example] # belongs to this provider
      oidc:
        {
          issuer: 'https://acme.okta.com',
          clientId: $env.OKTA_CLIENT_ID,
          clientSecret: $env.OKTA_CLIENT_SECRET,
        }
```

People on a listed domain sign up through the provider. On their first SSO sign-in, existing accounts on the domain are linked to the provider instead of duplicated.

## Constraints on other sign-ins

- A domain belongs to one provider. Listing it twice is refused.
- A password sign-up on the domain is refused like a closed sign-up, and nobody can change their address to one on it.
- A sign-in link or code never opens a new account there. Existing accounts keep signing in by link or code.
- A social provider never creates an account there: it lands on your error page with `?error=EMAIL_PASSWORD_SIGN_UP_DISABLED`. One not already linked to an account on the domain lands on `?error=EMAIL_DOMAIN_OWNED_BY_IDENTITY_PROVIDER` with no session; a signed-in person cannot add one either.
- Declaring a provider turns on `requireEmailVerification` for the password strategy unless you set it (**Email & Password**).

## Constraints on linking

- Only an address on the provider's `domains`, already verified here, is linked. An unconfirmed account fails the sign-in. Over OpenID Connect the provider must assert `email_verified: true`.
- Once linked, a later sign-in with the same email under another subject is refused.
- A refused sign-on shows one message whatever the reason, so it never reveals whether an account exists. The server log names the check and the provider.
- A protocol failure (an expired sign-on, the provider's own error) keeps its own message. A banned account on the provider's domains is answered as banned.

## Constraints with `allowedEmailDomains`

- Every provider must declare `domains`, each one listed, and signs in only addresses on them.
- A SAML provider's signed assertion proves addresses on its own `domains`. An OIDC provider proves them by asserting them verified.
- A provider proves the stored address at every sign-on, so accounts made before the list keep signing in. A sign-on asserting another address proves nothing.
- `claimMapping.email` must be the standard `email` claim.
- Without the list, a provider can make an account outside its `domains`, but its address is unproved and never linked.

## Prove it live

A password sign-up with `lea@acme.example` is refused like a closed sign-up; her first Okta sign-in opens her existing account.
