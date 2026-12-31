# Auth Strategy Configuration

> **Feature Area**: Authentication - Strategy Configuration
> **Schema**: `src/domain/models/app/auth/strategies/`

---

## US-AUTH-AUTH-STRATEGIES: Configure Authentication Strategies

**As a** developer building a Sovrium app,
**I want to** define authentication strategies as a list of typed objects,
**so that** I can enable and configure each strategy explicitly.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
      minPasswordLength: 12
    - type: magicLink
    - type: oauth
      providers: ['google', 'github']
```

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                                          | Status |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-STRATEGIES-001        | `strategies` accepts an array of strategy objects with `type` field                                                                                                                                                                                                                | ✅     |
| APP-AUTH-STRATEGIES-002        | Supported strategy types: `emailAndPassword`, `magicLink`, `oauth`                                                                                                                                                                                                                 | ✅     |
| APP-AUTH-STRATEGIES-003        | Each strategy type has its own configuration options (e.g., `minPasswordLength`)                                                                                                                                                                                                   | ✅     |
| APP-AUTH-STRATEGIES-004        | Schema rejects a configuration in which no strategies are defined                                                                                                                                                                                                                  | ✅     |
| APP-AUTH-STRATEGIES-005        | Duplicate strategy types trigger validation error                                                                                                                                                                                                                                  | ✅     |
| APP-AUTH-STRATEGIES-006        | Unknown strategy types trigger validation error                                                                                                                                                                                                                                    | ✅     |
| APP-AUTH-STRATEGIES-007        | Strategy-specific options are validated per type (e.g., `providers` required for oauth)                                                                                                                                                                                            | ✅     |
| APP-AUTH-STRATEGIES-008        | `emailAndPassword` defaults: `minPasswordLength: 8`, `autoSignIn: true`                                                                                                                                                                                                            | ✅     |
| APP-AUTH-STRATEGIES-009        | Validation refuses `maxPasswordLength`, `expirationMinutes` and `codeMinutes`, naming the fixed figure that replaced each (128 characters, 15 minutes, 5 minutes), and refuses a `minPasswordLength` below 8 naming the floor, while 8 and 12 are accepted                         | ✅     |
| APP-AUTH-STRATEGIES-010        | Validation accepts Apple, Atlassian, Discord, Dropbox, Facebook, Figma, Kakao, LinkedIn, Notion, Salesforce, Spotify, Twitch, X (`twitter`) and Zoom as social providers, and still refuses a provider that gives no address or has no built-in sign-in, naming it                 | ✅     |
| APP-AUTH-STRATEGIES-011        | A social sign-in started through each added provider sends the browser to that provider's own sign-in address, with the client id read from the provider's environment variable and a callback on this app                                                                         | ✅     |
| APP-AUTH-STRATEGIES-012        | Apple's answer, posted back from Apple's own site, reaches the callback and is judged by its state like any callback, while the same post from any other site is still refused                                                                                                     | ✅     |
| APP-AUTH-STRATEGIES-013        | Beside an allowed-domain list, a social provider that never says an address is verified (Atlassian, Figma, Notion, Spotify) refuses validation, naming the provider and `allowedEmailDomains`; Apple, Discord and the providers that say so validate there                         | ✅     |
| APP-AUTH-STRATEGIES-014        | Each social sign-in button names its provider as the provider writes it: "Sign in with GitHub", "Sign in with LinkedIn", "Sign in with X"                                                                                                                                          | ✅     |
| APP-AUTH-STRATEGIES-015        | Facebook and Zoom are read as providers that never prove an address: beside an allowed-domain list each refuses validation, naming the provider and `allowedEmailDomains`, while Salesforce validates there                                                                        | ✅     |
| APP-AUTH-STRATEGIES-016        | No road makes an account without an address its owner can reach: an administrator's account creation with an address on the reserved `.invalid` domain is refused and leaves no account, while the same creation with a real address succeeds                                      | ✅     |
| APP-AUTH-STRATEGIES-017        | No road moves an account to an address its owner cannot reach: an administrator's change of a member's address to one on the reserved `.invalid` domain, and the member's own change to one, are refused with 400 and the address stays, while a change to a real address succeeds | ✅     |
| APP-AUTH-STRATEGIES-018        | A social provider whose client id or secret is unset, empty or only spaces is off: it draws no sign-in button on the sign-in page, the sign-up page or any page that places one, while a provider with both draws its own                                                          | ✅     |
| APP-AUTH-STRATEGIES-019        | Starting a sign-in through a social provider that is off answers 404, as for a provider never listed, and never sends the visitor to the provider, while a provider with both starts its sign-in                                                                                   | ✅     |
| APP-AUTH-STRATEGIES-020        | At start, each social provider that is off is named in one warning line with the variables to set, and no credential value is printed                                                                                                                                              | ✅     |
| APP-AUTH-STRATEGIES-021        | A password of 128 characters signs up and a password of 129 is refused, on an app that sets no length at all                                                                                                                                                                       | ✅     |
| APP-AUTH-STRATEGIES-REGRESSION | Auth strategy configuration workflow completes successfully                                                                                                                                                                                                                        | ✅     |

### Strategy Types

#### emailAndPassword

Traditional credential-based authentication.

```yaml
- type: emailAndPassword
  minPasswordLength: 12 # optional, default: 8, range: 8-128
  requireEmailVerification: true # optional, default: false
```

A password is at most 128 characters on every app; no option moves that bound.

#### magicLink

Passwordless authentication via email link.

```yaml
- type: magicLink
```

A link lives 15 minutes and is used once, on every app.

#### oauth

Social login with OAuth providers.

```yaml
- type: oauth
  providers: ['google', 'github'] # required, at least one provider
```

Supported providers: `google`, `github`, `microsoft`, `slack`, `gitlab`, `apple`, `atlassian`, `discord`, `dropbox`, `facebook`, `figma`, `kakao`, `linkedin`, `notion`, `salesforce`, `spotify`, `twitch`, `twitter` (X), `zoom`. Any other identity provider that speaks OpenID Connect (Keycloak, WorkOS, Okta) is declared under `auth.sso`.

#### What every social provider is held to

- **An account always has a real address.** A provider that returns none (X without the email permission) makes no account and opens no session; the invented placeholder address the auth library would use is never stored. No other road makes one either: an administrator, a SCIM client, a configured account or an identity provider giving a blank address or one on the reserved `.invalid` domain is refused, and an administrator or SCIM client is told the address cannot be reached.
- **A provider proves an address only by a flag its own documentation defines as the address being confirmed.** Atlassian, Facebook, Figma, Notion, Spotify and Zoom never do: the accounts they make hold an unproved address and are never linked to an existing account, and they cannot be declared beside `allowedEmailDomains`.
- **Apple answers by a cross-site form post**, accepted from `https://appleid.apple.com` on its callback only.
- **Every rule the first five providers follow, the others follow**: a closed sign-up, the allowed domains, the network rules, compulsory two-step verification and the session limits.

#### Unit-level contracts (covered by unit tests, not E2E)

- The placeholder rule and the proof rule are decided at the account-creation and linking seams by where the address comes from, never by the provider's name: a unit contract enumerates the nineteen providers and the road each can take (the callback, a sign-in carrying an ID token, a signed-in person linking a provider) and holds each to both rules.
- Each declared provider is built with sign-up closed unless `allowSignUp` is true.
- The provider classification records, for each of the nineteen, whether its flag proves an address, and the unit contract holds Atlassian, Facebook, Figma, Notion, Spotify and Zoom as never proving.
- The unreachable-address rule runs where every account is created, and a unit contract enumerates the roads (sign-up, social and single sign-on, administrator creation, SCIM, configured accounts, invitations, the account-creating automation action, `sovrium seed`) and holds each to it.

### Implementation References

- **Schema**: `src/domain/models/app/auth/strategies/`
- **Decision**: DEC-1454 (the added providers), amended by DEC-1468 and DEC-1487 (an address change)
- **E2E Spec**: `specs/authentication/auth-strategies.spec.ts`

---

## Coverage Summary

| User Story             | Title                     | Spec Count | Status |
| ---------------------- | ------------------------- | ---------- | ------ |
| US-AUTH-STRATEGIES-001 | Configure Auth Strategies | 21         | ✅     |
| **Total**              |                           | **21**     |        |

The state of each criterion is in its own row above; the suite is `specs/authentication/auth-strategies.spec.ts`.
