# Single Sign-On (OIDC & SAML)

> **Feature Area**: Authentication — Single Sign-On
> **Schema**: `src/domain/models/app/auth/sso/` (`auth.sso`), sign-in control on `src/domain/models/app/pages/components/action-operations.ts` (`strategy: sso`)
> **API Routes**: `POST /api/auth/sign-in/sso`, `GET /api/auth/sso/callback/:providerId`, `POST /api/auth/sso/saml2/sp/acs/:providerId`, `GET /api/auth/sso/saml2/sp/metadata`
> **E2E Specs**: `specs/authentication/sso/`
> **Decision**: DEC-274; DEC-1548, amended by A1 and A2 (an identity provider's own session length, and a provider left unconfigured)
> **Status**: `[x]` Complete — US-AUTH-SSO-001 to -007

---

## Overview

Organisations that already run an identity provider expect every internal tool to sign their people in through it: one account, one place to revoke access, one password policy. Sovrium declares identity providers in config, over OpenID Connect or SAML 2.0, and never lets one be registered at runtime — a provider that could be added over HTTP is a takeover path, and config mutation over HTTP is out of the product.

### Competitive Landscape

| Platform     | Implementation                                                            | Strengths                         | Limitations                                                |
| ------------ | ------------------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------------- |
| **Retool**   | OIDC and SAML SSO, role mapping from groups claims, JIT provisioning      | Mature group → permission mapping | Business/Enterprise plan only; configured in a settings UI |
| **Budibase** | OIDC (and SAML on enterprise), configured in the admin portal             | Self-hostable                     | SAML gated behind a licence; settings live in the database |
| **Appsmith** | OIDC and SAML on the business edition                                     | Domain-restricted sign-up         | Paid edition; UI-configured                                |
| **Directus** | `AUTH_PROVIDERS` env vars for OpenID, OAuth 2 and SAML, role per provider | Config-as-env, self-hosted        | One default role per provider; no claim → role mapping     |
| **Airtable** | SAML on Enterprise Scale, IdP-initiated                                   | Enforced SSO per domain           | Enterprise-only, not self-hostable                         |

### Sovrium Approach

- **Config only.** `auth.sso[]` is the single source of providers. Better Auth's provider-registration, -update and -delete endpoints are not mounted.
- **Secrets through the environment.** `clientSecret` must be an `$env.` reference; a literal is refused at validation, and an undeclared variable is refused by the app-wide environment-reference rule.
- **Domains are authority.** A provider's `domains` route an email to it and allow linking an existing account on that domain; an address elsewhere is never linked by email alone.
- **Roles from one claim, admin only by an explicit entry.** `roleMapping` maps one claim or attribute; its `default` can never be an admin role; it is re-applied at every sign-in.
- **Free in self-hosted mode**, like every other feature.

Inspiration: Directus `AUTH_PROVIDERS` (config-as-env), Retool group mapping, the Better Auth SSO plugin (`defaultSSO` for config-declared providers).

---

## US-AUTH-SSO-001: OIDC Sign In

**As a** developer whose users already sign in to their organisation's identity provider,
**I want to** declare that provider under `auth.sso` with type `oidc`,
**so that** users sign in with it and get an account with the right default role, without a password here.

```yaml
env:
  - key: OKTA_CLIENT_SECRET
auth:
  strategies:
    - type: emailAndPassword
  defaultRole: member
  sso:
    - id: okta
      type: oidc
      label: Sign in with Okta
      domains: [acme.example]
      oidc:
        issuer: https://acme.okta.com
        clientId: 0oa1b2c3d4
        clientSecret: $env.OKTA_CLIENT_SECRET
        claimMapping:
          email: preferred_username
          name: display_name
```

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                                                                                                                                                                                                     | Status |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-SSO-OIDC-001        | A first sign-in through an OIDC provider creates the account with the default role and opens a session                                                                                                                                                                                                                                                                                        | ✅     |
| API-AUTH-SSO-OIDC-002        | An ID token signed by a key the issuer does not publish signs nobody in and creates no account                                                                                                                                                                                                                                                                                                | ✅     |
| API-AUTH-SSO-OIDC-003        | With sign-up closed for the provider, an unknown identity is refused while an existing account signs in                                                                                                                                                                                                                                                                                       | ✅     |
| API-AUTH-SSO-OIDC-004        | An existing account whose address is verified, on a domain the provider owns, is linked on its first SSO sign-in, never duplicated                                                                                                                                                                                                                                                            | ✅     |
| API-AUTH-SSO-OIDC-005        | Identity providers cannot be registered, listed or deleted over HTTP: those endpoints answer 404                                                                                                                                                                                                                                                                                              | ✅     |
| API-AUTH-SSO-OIDC-006        | An existing account is not linked when the provider does not assert the email is verified                                                                                                                                                                                                                                                                                                     | ✅     |
| API-AUTH-SSO-OIDC-007        | Once linked, an account stays bound to its subject: the same email under another subject is refused                                                                                                                                                                                                                                                                                           | ✅     |
| API-AUTH-SSO-OIDC-008        | A sign-in whose return address is not a path of this app is refused before the provider is contacted                                                                                                                                                                                                                                                                                          | ✅     |
| API-AUTH-SSO-OIDC-009        | A password sign-up with an address on a domain a provider owns is refused as a closed sign-up is, and creates no account, while an address on another domain signs up                                                                                                                                                                                                                         | ✅     |
| API-AUTH-SSO-OIDC-010        | A signed-in user cannot move their account to an address on a domain a provider owns: the change is refused and the address stays as it was                                                                                                                                                                                                                                                   | ✅     |
| API-AUTH-SSO-OIDC-011        | An existing account whose own address was never verified is not linked on an SSO sign-in, even on a domain the provider owns, and gains no session                                                                                                                                                                                                                                            | ✅     |
| API-AUTH-SSO-OIDC-012        | A sign-in link asked for a new address on a domain a provider owns is still sent with the usual answer, but opening it lands on the error page with the refusal a closed sign-up gives, opens no session and creates no account, while an address on another domain joins by link                                                                                                             | ✅     |
| API-AUTH-SSO-OIDC-013        | A sign-in code entered for a new address on a domain a provider owns, its subdomains included and whatever the letter case, is refused as a closed sign-up is, opens no session and creates no account, while an address on another domain joins by code                                                                                                                                      | ✅     |
| API-AUTH-SSO-OIDC-014        | An account that already exists on a domain a provider owns, such as one its first SSO sign-in opened, keeps signing in by sign-in link and by sign-in code: only creating an account there is refused                                                                                                                                                                                         | ✅     |
| API-AUTH-SSO-OIDC-015        | A social sign-in (Google, beside the identity provider) that would create a new account on a domain a provider owns lands on the error page with `EMAIL_PASSWORD_SIGN_UP_DISABLED`, opens no session and creates no account, even with sign-up open; an existing account on that domain keeps signing in through the social provider, and the identity provider's own sign-in is unaffected   | ✅     |
| API-AUTH-SSO-OIDC-016        | A social sign-in never joins an existing account on a domain a provider owns, and a signed-in person cannot add a social sign-in to such an account: the sign-in lands on the error page with no session and the account keeps only the sign-ins it had, while the identity provider keeps signing that person in and an address on another domain still signs in through the social provider | ✅     |
| API-AUTH-SSO-OIDC-REGRESSION | A developer declares an OIDC provider and users sign in through it, forged tokens and runtime registration refused                                                                                                                                                                                                                                                                            | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/auth/sso/`
- **E2E Spec**: `specs/authentication/sso/oidc-sign-in.spec.ts`

---

## US-AUTH-SSO-002: SAML Sign In

**As a** developer whose customer's identity provider speaks SAML 2.0,
**I want to** declare it under `auth.sso` with type `saml`, its entity id, sign-on URL and signing certificate,
**so that** users sign in with it and a response that is not signed by that certificate signs nobody in.

```yaml
env:
  - key: ACME_SAML_CERT
auth:
  strategies:
    - type: emailAndPassword
  sso:
    - id: acme-saml
      type: saml
      label: Acme corporate account
      saml:
        entityId: https://idp.acme.test/metadata
        entryPoint: https://idp.acme.test/sso
        cert: $env.ACME_SAML_CERT
        attributeMapping:
          email: mail
          firstName: givenName
          lastName: sn
```

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                         | Status |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-SSO-SAML-001        | A signed SAML response signs the user in and creates the account with the default role and the name it carries    | ✅     |
| API-AUTH-SSO-SAML-002        | A response signed by a key other than the declared certificate signs nobody in and creates no account             | ✅     |
| API-AUTH-SSO-SAML-003        | The service-provider metadata for the provider is served, naming its entity id and assertion consumer URL         | ✅     |
| API-AUTH-SSO-SAML-004        | A captured response posted a second time signs nobody in                                                          | ✅     |
| API-AUTH-SSO-SAML-REGRESSION | A developer declares a SAML provider, reads the metadata to register, and users sign in; forged responses refused | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/auth/sso/`
- **E2E Spec**: `specs/authentication/sso/saml-sign-in.spec.ts`

---

## US-AUTH-SSO-003: Role Mapping

**As a** developer whose identity provider already groups people,
**I want to** map one claim or attribute to Sovrium roles,
**so that** the identity provider stays the source of truth for who is an admin, a member or a viewer — and nobody becomes an admin unless I wrote that entry.

```yaml
env:
  - key: OKTA_CLIENT_SECRET
auth:
  strategies:
    - type: emailAndPassword
  sso:
    - id: okta
      type: oidc
      label: Sign in with Okta
      oidc:
        issuer: https://acme.okta.com
        clientId: 0oa1b2c3d4
        clientSecret: $env.OKTA_CLIENT_SECRET
        scopes: [openid, email, profile, groups]
      roleMapping:
        claim: groups
        map:
          it-admins: admin
          staff: member
        default: viewer
```

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                             | Status |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-SSO-ROLES-001        | A user carrying a mapped claim value receives the mapped role                                                         | ✅     |
| API-AUTH-SSO-ROLES-002        | Only an explicit entry grants admin: a value the map does not list falls back to the default, never upward            | ✅     |
| API-AUTH-SSO-ROLES-003        | The mapping is applied again at each sign-in, so a user removed from the admin group is demoted on their next sign-in | ✅     |
| API-AUTH-SSO-ROLES-REGRESSION | Roles follow the identity provider across sign-ins, and admin is granted only by an explicit entry                    | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/auth/sso/`
- **E2E Spec**: `specs/authentication/sso/role-mapping.spec.ts`

---

## US-AUTH-SSO-004: Sign In Buttons and Domain Routing

**As a** developer building a sign-in page,
**I want to** place one form with `strategy: sso`,
**so that** users see one button per provider, labelled as I wrote, and an email on a domain a provider owns takes them straight to that provider.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                                              | Status |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-SSO-BUTTONS-001        | A sign-in form with the sso strategy shows one button per declared provider, labelled with its label                                                                                                                                   | ✅     |
| APP-AUTH-SSO-BUTTONS-002        | Entering an email on a domain a provider owns sends the user to that provider, and they come back signed in                                                                                                                            | ✅     |
| APP-AUTH-SSO-BUTTONS-003        | Naming one provider on the form shows only that provider's button                                                                                                                                                                      | ✅     |
| APP-AUTH-SSO-BUTTONS-004        | An email on a domain no provider owns shows an error and sends the user to no provider                                                                                                                                                 | ✅     |
| APP-AUTH-SSO-BUTTONS-005        | A provider whose secret is declared optional and left unset draws no button, and starting its sign-in answers 404 with the body a provider never declared gets, reaching nothing, while a provider whose secret is set signs people in | ✅     |
| APP-AUTH-SSO-BUTTONS-006        | An email on the domain of a provider whose secret is unset is answered as a domain no provider owns and goes to no provider, while a password sign-up on that domain is still refused                                                  | ✅     |
| APP-AUTH-SSO-BUTTONS-007        | At start, a provider whose secret is unset is named in one warning line with the variable to set, and no secret value is printed                                                                                                       | ✅     |
| APP-AUTH-SSO-BUTTONS-008        | A provider whose secret is set to blanks only is off, as one whose secret is unset: no button, and starting its sign-in answers 404                                                                                                    | ✅     |
| APP-AUTH-SSO-BUTTONS-009        | The SAML service-provider metadata and assertion consumer of a provider never declared, or declared and off, answer 404, while those of a SAML provider that is on are served                                                          | ✅     |
| APP-AUTH-SSO-BUTTONS-010        | A sign-on callback with no sign-on started, for a provider never declared or declared and off, answers 404 with one body, while the callback of a provider that is on is not that 404                                                  | ✅     |
| APP-AUTH-SSO-BUTTONS-REGRESSION | A user picks a provider by button or by email domain and comes back signed in                                                                                                                                                          | ✅     |

#### A provider is on once its environment is set

A provider reads its credentials from the environment, and a template or a staging copy often declares one before the operator has its secret. A provider is **on** when every `$env.` reference it names (the OIDC `clientId` and `clientSecret`, the SAML `metadata`, `entityId`, `entryPoint`, `cert` and `spEntityId`) resolves to a value that holds something other than spaces. A provider that is not on is **off**, and every road reads it as a provider that was never declared: the form draws no button for it, starting its sign-in, its callbacks (one reached with no sign-on started included), its assertion consumer address and its service-provider metadata answer 404, and its `domains` route no email. Its `domains` still belong to it, so no password, link or code account opens on them meanwhile: the domain waits for its provider rather than falling to the first sign-up. The server says so once at start, naming the provider and the variables to set, never their values. A required variable left unset still refuses to start, as for any `env` entry.

### Implementation References

- **Schema**: `src/domain/models/app/auth/sso/`, `src/domain/models/app/pages/components/action-operations.ts`
- **E2E Spec**: `specs/authentication/sso/sign-in-buttons-and-domain-routing.spec.ts`

---

## US-AUTH-SSO-005: Provider Config Validation

**As a** developer editing the config file,
**I want to** have `sovrium validate` refuse a provider that would leak a secret or hand out admin by default,
**so that** the mistake is caught before the app boots, with the field to fix named.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                               | Status |
| ------------------------------ | ------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-SSO-CONFIG-001        | Validation refuses a literal client secret and says it must be an environment reference                 | ✅     |
| APP-AUTH-SSO-CONFIG-002        | Validation refuses an environment reference the app does not declare, naming the variable to declare    | ✅     |
| APP-AUTH-SSO-CONFIG-003        | Validation refuses a role-mapping default that is an admin role                                         | ✅     |
| APP-AUTH-SSO-CONFIG-004        | An app with no strategy and one identity provider validates and signs in through it; neither is refused | ✅     |
| APP-AUTH-SSO-CONFIG-REGRESSION | A developer fixes each refused provider until the config validates                                      | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/auth/sso/`
- **E2E Spec**: `specs/authentication/sso/provider-config-validation.spec.ts`

---

## US-AUTH-SSO-006: Trusted Origins

**As a** developer deploying an app with single sign-on,
**I want to** know exactly which origins the app trusts once I declare an identity provider,
**so that** declaring a provider never quietly opens the app to any other site, nor lets the provider's own site act for a signed-in user.

A signed-in write (a `POST`, `PUT`, `PATCH` or `DELETE`, a WebSocket, a live subscription) is accepted from the app's own `BASE_URL` origin, and from the origins `SOVRIUM_CORS_ORIGINS` lists. A declared provider is not a trusted sender of writes. In the browser a provider only answers on its own sign-in address: an OIDC provider by a redirect, which is a `GET`, and a SAML provider by posting its answer to the provider's assertion consumer address. So a SAML provider's `entryPoint` origin is trusted for a `POST` to that one address, as Apple's origin is for Apple's callback, and no provider's origin is trusted anywhere else. The server still fetches discovery, keys and tokens from an OIDC `issuer`, which is not a browser request and is not judged here.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                              | Status |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-SSO-ORIGINS-001        | An app with identity providers accepts a signed-in write from its own origin only, and refuses with 403 a stranger, a neighbour and every declared provider's origin, OIDC or SAML     | ✅     |
| API-AUTH-SSO-ORIGINS-002        | A SAML provider's origin is trusted for a signed-in post to its own answer address, and a stranger's origin is refused there with 403                                                  | ✅     |
| API-AUTH-SSO-ORIGINS-REGRESSION | A developer declares identity providers and the app accepts a signed-in write from its own origin only, and the SAML provider's answer from that provider's origin, never a stranger's | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/auth/sso/`
- **E2E Spec**: `specs/authentication/sso/trusted-origins.spec.ts`

---

## US-AUTH-SSO-007: Session Length per Provider

**As a** developer whose staff sign in through their organisation's identity provider,
**I want to** end every session opened through that provider a fixed time after sign-in, such as the length of a shift,
**so that** a shared ward computer or a forgotten browser does not stay signed in past the working day, while accounts that sign in another way keep the app's own rules.

```yaml
auth:
  sessions:
    absoluteTimeout: 12h # optional: every session, whatever the way in
  sso:
    - id: entra-id
      type: oidc
      label: Clinic account
      sessionLength: 8h # a session opened through this provider ends 8 hours after sign-in
      oidc:
        issuer: https://login.microsoftonline.com/<tenant>/v2.0
        clientId: $env.ENTRA_CLIENT_ID
        clientSecret: $env.ENTRA_CLIENT_SECRET
```

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                                                                    | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-AUTH-SSO-SESSION-001        | Validation refuses a provider sessionLength that is not a whole number of minutes, hours or days, or is under 15 minutes, naming the key                                                                                                                     | ✅     |
| API-AUTH-SSO-SESSION-002        | A session opened through a provider with a sessionLength has ended once that long has passed since sign-in, however recently it was used, and is deleted, while a younger session through the same provider and an equally old password session keep working | ✅     |
| API-AUTH-SSO-SESSION-003        | Beside auth.sessions.absoluteTimeout, a session through the provider ends at the shorter of the two: a 1-hour provider length ends it under a 12-hour app timeout, and an 8-hour one does not extend a 4-hour app timeout                                    | ✅     |
| API-AUTH-SSO-SESSION-004        | An identity provider's sign-on ends only at its own callback: the shared callback address answers 404 to a GET and a POST, so every session opened through a provider names it                                                                               | ✅     |
| API-AUTH-SSO-SESSION-005        | A session opened through an identity provider has ended once the config no longer declares that provider under its id, renamed or removed, while a password session keeps working                                                                            | ✅     |
| API-AUTH-SSO-SESSION-REGRESSION | A clinic ends its staff sessions with the shift while contractors keep theirs                                                                                                                                                                                | ✅     |

### Behaviour

- **The length counts from sign-in**, not from the last use: it is an absolute end, the provider's counterpart of `auth.sessions.absoluteTimeout`. An idle timeout, when the app sets one, still applies.
- **The shorter end wins.** A provider's length never lets a session outlive the app's absolute timeout, and the app's timeout never lets it outlive the provider's length.
- **Only sessions opened through that provider.** A password, link, code, passkey or social session of the same account keeps the app's rules; a session is judged by the way it was opened. A person on a domain the provider owns who keeps another way in (a password, a passkey, a code) opens sessions the app's own limits govern; to hold everyone on the domain to the provider's length, declare no other way in.
- **A session belongs to its provider.** A session opened through a provider that the config no longer declares under that id, because it was renamed or removed, or that is now off, has ended, whatever the lengths.
- **A session that has ended is ended everywhere**: pages send their reader to sign in with the session-ended notice, the API answers as to a visitor, and the session row is deleted.

#### Unit-level contracts (covered by unit tests, not E2E)

- A session opened by a single sign-on callback (OIDC or SAML) records the provider it came through; the session judge reads that record, never the account's linked providers, so an account linked to a provider and signing in by password is not shortened.
- The end a session is judged against is the minimum of its provider's length and the app's absolute timeout, each from the session's creation; a provider without `sessionLength` adds nothing.

### Implementation References

- **Schema**: `src/domain/models/app/auth/sso/sso.ts` (`sessionLength`), read with the duration rules of `src/domain/models/app/auth/sessions.ts`
- **Session limits**: `session-management.md`
- **E2E Spec**: `specs/authentication/sso/session-length-per-provider.spec.ts`

---

## Out of scope

- `US-AUTH-SSO-008`: sign-in through an LDAP directory, as a provider of kind `ldap` (DEC-1541, ADR-066 D1).

---

## Implementation notes

- **Plugin**: `@better-auth/sso`, providers passed as `defaultSSO` built from `auth.sso` (one entry per provider; `domain` is the first listed domain, routing for the others resolved by Sovrium before calling `sign-in/sso`). `/sso/register`, `/sso/update-provider`, `/sso/delete-provider`, `/sso/providers`, `/sso/get-provider` and the domain-verification routes are not mounted (404).
- **Loopback issuers**: the plugin refuses discovery against a non-public host unless the origin is trusted; the configured issuer and SAML entry-point origins are added to `trustedOrigins` so the server can fetch from them; a sign-in may still only return to a path of this app (API-AUTH-SSO-OIDC-008).
- **Linking**: `resolveUser` links an existing account only when its email domain is in the provider's `domains`; otherwise an existing email is refused rather than linked.
- **Domain authority over accounts**: a domain a provider owns is that provider's to vouch for. No account is created on it except through the provider: the password sign-up and the email change are refused, and so is the account a sign-in link or a sign-in code would open — judged when the account is about to be written, so the link is still sent and an account that already exists keeps signing in by link or code (API-AUTH-SSO-OIDC-012..014). An account that predates the provider is linked only when its own address was verified here — Better Auth's default `requireLocalEmailVerified: true` is kept on the SSO callback, the second check being the account hook's refusal to attach an unverified claim beside another credential (API-AUTH-SSO-OIDC-009..011).
- **Roles**: applied in the plugin's `provisionUser` with `provisionUserOnEveryLogin: true` when `roleMapping` is set.
- **Organisations**: the plugin's `organizationProvisioning` is disabled — organisations are out of scope.
