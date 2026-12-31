# Organization Domains

> **Feature Area**: Authentication — claimed email domains
> **Schema**: `src/domain/models/app/auth/domains.ts` (`auth.domains`, `auth.allowedEmailDomains`)
> **API Routes**: `POST /api/auth/sign-up/email`, `GET /api/auth/verify-email`, `POST /api/auth/sign-in/email`
> **E2E Specs**: `specs/authentication/organization-domains.spec.ts`
> **Decision**: DEC-1373, DEC-1391, DEC-1412, DEC-1426
> **Status**: `[x]` Complete

---

## Overview

A company that runs an app for its own people wants a colleague to be able to join without an invitation, and wants a stranger to stay out. Claiming the company's email domain does both: the people of that domain may sign up while sign-up stays closed to everyone else, and they arrive in the role the company chose.

### Competitive Landscape

| Platform   | Implementation                                                                | Strengths                                 | Limitations                                         |
| ---------- | ----------------------------------------------------------------------------- | ----------------------------------------- | --------------------------------------------------- |
| **Notion** | Verified domains; people of the domain can join the workspace or are captured | Joining needs no invitation               | Domain proven by DNS; enterprise plan only          |
| **Zapier** | Domain capture: accounts of the domain are moved into the company account     | One place for every colleague's workflows | Enterprise plan; moving existing accounts surprises |
| **Make**   | Claimed domain: new sign-ups of the domain land in the organization           | No invitation to send                     | Enterprise plan                                     |
| **Slack**  | "Anyone with an @domain address can sign up"                                  | One switch                                | Role fixed to member                                |

### Sovrium Approach

A second list, `auth.allowedEmailDomains`, keeps everyone else out: no account outside the listed domains is made, no session opens for one, and credentials already issued to one are ignored.

One instance serves one app, and its configuration is written by its operator, so the claim itself needs no DNS proof: writing the domain in `auth.domains` is the claim. What still needs proof is each person's address, so a person joins only once she has confirmed it. The claim names the role its people receive, and can never hand out an administrator's role. Existing accounts are left alone.

---

## US-AUTH-ORGANIZATION-DOMAINS: Domain Capture

**As a** developer,
**I want to** claim my organisation's email domain so that people with an address in it can sign up on their own and receive a role I choose,
**so that** my colleagues join without an invitation while sign-up stays closed to everyone else.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: contributor
      level: 30
  domains:
    - domain: atelier-marceau.example
      role: contributor
```

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                                                                                                                           | Status |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-ORG-DOMAINS-001     | With sign-up closed, a person whose address is in a claimed domain signs up, chooses her password from the link she is emailed, and signs in with it holding the claim's role and its access                                                                                                                        | ✅     |
| API-AUTH-ORG-DOMAINS-002     | The password sent with the sign-up is never kept: the sign-up opens no session, and that password signs in neither before nor after the address is confirmed, even when the strategy does not require confirmation                                                                                                  | ✅     |
| API-AUTH-ORG-DOMAINS-003     | An address of any other domain is refused as a closed sign-up is and no account is created: a subdomain, a domain ending with the claimed one, a domain containing it                                                                                                                                               | ✅     |
| API-AUTH-ORG-DOMAINS-004     | Accounts that exist when a domain is claimed keep the role they had                                                                                                                                                                                                                                                 | ✅     |
| API-AUTH-ORG-DOMAINS-005     | A claim that names an administrator role, or a role the app does not have, refuses to start and names the role, while a claim naming a declared role starts                                                                                                                                                         | ✅     |
| API-AUTH-ORG-DOMAINS-006     | Someone who signs up with a colleague's address never holds the account her email gives a role: a verification link alone grants no role, and once she has chosen her password his password opens nothing and no session from before survives                                                                       | ✅     |
| API-AUTH-ORG-DOMAINS-007     | An administrator impersonating a confirmed account of a claimed domain that holds no role leaves it without one, and the account's own next sign-in by a mailed link gives it the claim's role                                                                                                                      | ✅     |
| API-AUTH-ORG-DOMAINS-008     | The mailed link, followed as written, opens the app's page drawing the `setNewPassword` form, never an error page; the password chosen there signs her in with the claim's role. With no such page the app refuses to start                                                                                         | ✅     |
| API-AUTH-ORG-DOMAINS-009     | A sign-up answered without a session leaves the sign-up page in place with one status message to check the email, the same words for an address that already had an account and for an ordinary sign-up awaiting confirmation                                                                                       | ✅     |
| API-AUTH-ORG-DOMAINS-010     | The sign-up's email asks her to choose a password, never to reset one, in the app's language; `emailTemplates.choosePassword` replaces it, and `resetPassword` keeps serving resets                                                                                                                                 | ✅     |
| API-AUTH-ORG-DOMAINS-011     | For an address of a claimed domain the sign-up page hides the password field and says, as the address field's description, that she chooses it from the emailed link; the words depend on the domain only                                                                                                           | ✅     |
| API-AUTH-ALLOWED-DOMAINS-001 | With an allowed-domain list on an app open to sign-up, a person of a listed domain signs up and signs in, while an address of any other domain, however close, is refused exactly as a closed sign-up is and leaves no account, credential, email or automation run behind                                          | ✅     |
| API-AUTH-ALLOWED-DOMAINS-002 | An existing account of an unlisted domain opens no session by password, emailed code or sign-in link: each is answered exactly as for an unknown address and nothing is mailed, while a listed account signs in by each                                                                                             | ✅     |
| API-AUTH-ALLOWED-DOMAINS-003 | A session, an API key and an OAuth access token on the MCP endpoint held by an account of an unlisted domain are answered as the same requests carrying no credential, while a listed account's keep working                                                                                                        | ✅     |
| API-AUTH-ALLOWED-DOMAINS-004 | An invitation and an administrator's account creation for an address of an unlisted domain are refused and send nothing, and an administrator impersonating an account of an unlisted domain is answered as for an unknown account                                                                                  | ✅     |
| API-AUTH-ALLOWED-DOMAINS-005 | A claimed domain the list does not name, an empty list, and a malformed or repeated entry refuse to start and name it, while a list naming every claimed domain starts                                                                                                                                              | ✅     |
| API-AUTH-ALLOWED-DOMAINS-006 | With the list, a password sign-up of a listed address opens no session and that password signs in to nothing until the address is proved by its verification link or a mailed code, and `requireEmailVerification: false` beside the list refuses to start naming both keys                                         | ✅     |
| API-AUTH-ALLOWED-DOMAINS-007 | A single sign-on provider asserting a listed address as unverified makes no account and opens no session, while the same address asserted verified signs in                                                                                                                                                         | ✅     |
| API-AUTH-ALLOWED-DOMAINS-008 | A refresh grant for an account of an unlisted domain mints no token and introspection answers its access token inactive, while a listed account's refresh mints one                                                                                                                                                 | ✅     |
| API-AUTH-ALLOWED-DOMAINS-009 | An administrator's change of an account's email and a person's own change of address to an unlisted domain are refused and mail nothing, and a bootstrap administrator whose address is outside the list refuses to start naming it                                                                                 | ✅     |
| API-AUTH-ALLOWED-DOMAINS-010 | An open realtime connection of an account whose address has left the listed domains is closed and carries no later change, while a listed account's connection keeps carrying them                                                                                                                                  | ✅     |
| API-AUTH-ALLOWED-DOMAINS-011 | A listed domain holding a character outside ASCII refuses to start asking for its `xn--` form, and an address whose domain only lowercases into a listed one is refused as an address of any other domain                                                                                                           | ✅     |
| API-AUTH-ALLOWED-DOMAINS-012 | A single sign-on provider signs in no existing account whose address is outside its own domains: no session opens, the account keeps its credentials and the sign-in is answered as for an address with no account, which makes no account, while an address on its domains signs in                                | ✅     |
| API-AUTH-ALLOWED-DOMAINS-013 | With the list, a SAML provider's signed assertion signs in an address on its own domains, while an address of a listed domain outside them makes no account and opens no session, and a provider with no domains, or a domain the list does not name, refuses to start naming it                                    | ✅     |
| API-AUTH-ALLOWED-DOMAINS-014 | A refresh grant for an account of an unlisted domain mints no token when its client named no resource, as when it named one, while a listed account's refresh without a resource mints one                                                                                                                          | ✅     |
| API-AUTH-ALLOWED-DOMAINS-015 | With the list, an account of a listed domain whose address was never proved has its session and API key answered as no credential and its password opens nothing, until a mailed code proves the address and signs it in                                                                                            | ✅     |
| API-AUTH-ALLOWED-DOMAINS-016 | With the list, a returning single sign-on whose provider proves the address on its own domains marks the address proved and opens the session, so an account the provider made before the list keeps signing in once the list is set, while a returning sign-on that asserts the address unverified changes nothing | ✅     |
| API-AUTH-ALLOWED-DOMAINS-017 | With the list, a single sign-on for an existing account outside the provider's domains lands on exactly the same address, error and description included, as one for an address with no account, through an OIDC provider and through a SAML provider                                                               | ✅     |

### The rules

- **Matching** reads the part of the address after its last `@`, in any letter case, and compares it to the claimed domain exactly. `paris.atelier-marceau.example` is another domain, claimed by its own entry; `atelier-marceau.example.example.net` and `notatelier-marceau.example` never match.
- **Sign-up**: an address of a claimed domain may sign up while `allowSignUp` is closed. With sign-up open, other addresses sign up as before and receive `defaultRole`; a claimed domain's people receive the claim's role instead, once they have chosen their password.
- **The password is hers, chosen from her inbox.** A password sign-up of a claimed domain keeps no password and opens no session, whatever `requireEmailVerification` says. The email it sends is a link to choose a password. Choosing one through a link mailed to the address (that one, or a later password-reset link) confirms the address, gives the account the claim's role and ends every session the account had; she then signs in with the password she chose. A verification link confirms the address and grants nothing. Otherwise someone who typed a colleague's address with a password of his own would keep that password to the account her click gave a role.
- **Where the link lands**: the link opens the same page an ordinary password-reset link opens, the first page drawing a `setNewPassword` form. An app that claims a domain must draw that form on one of its pages, or the person could never choose her password; such an app refuses to start, naming the domain. The email is its own (`emailTemplates.choosePassword`, else the default words in the reader's language), never the reset email, since she never had a password.
- **What the sign-up page says**: every sign-up answered without a session, a claimed domain's or an ordinary one waiting for its address to be confirmed, leaves the reader on the sign-up page with one status message telling her to check her email. The words never change with the address, so the page reveals nothing about who already has an account.
- **An account of a claimed domain without its role grants nothing**, on every surface the MCP endpoint included, and receives the claim's role at its next sign-in once its address is confirmed (should the grant have failed when she chose her password).
- **Existing accounts that hold a role** are not changed when a domain is claimed, so an administrator's choice of role is never overwritten by configuration. An account of a claimed domain that holds **no** role and whose address is confirmed receives the claim's role at its next own sign-in, however it came to have none (a grant that failed, an import, a hand edit): the claim is the operator's word for that domain, and it can never name an administrator role. An administrator impersonating such an account grants nothing; nor does a verification link.
- **Refused at validation**: an administrator role (`admin` and the admin-tier roles) as the claim's role, since everyone with an address in the domain would administer the app; a role the app does not declare; a domain written with an `@`, a wildcard, a scheme or a path; a public mail provider's domain (`gmail.com`, `outlook.com` and the like); the same domain claimed twice.

### Restricting sign-up and sign-in to listed domains (`auth.allowedEmailDomains`)

```yaml
auth:
  allowSignUp: true
  strategies:
    - type: emailAndPassword
    - type: magicLink
  allowedEmailDomains: [atelier-marceau.example, marceau-studio.example]
  domains:
    - domain: atelier-marceau.example
      role: contributor
```

- **Matching** is a claim's: the part after the last `@`, in any letter case, exactly.
- **No account outside the list is made**, by any road: a password sign-up is refused exactly as a closed sign-up is, whatever `allowSignUp` says; a sign-in link or code that would create the account is not sent; a social provider's sign-up fails as it fails for any other reason; an administrator's account creation and an invitation to such an address are refused with 400. Nothing is left behind: no account, credential, email or automation run.
- **No session opens for an account outside the list**, by any road: a password is answered as a wrong password, a code as a wrong code, a sign-in link or code is not sent and the request is answered as it is for an unknown address, and a passkey, a social provider, the device flow and the second step of a two-factor sign-in open nothing. An administrator impersonating such an account is answered as for an unknown account.
- **Credentials already issued are ignored from the next request**: a session, an API key, an OAuth access token and its refresh, a realtime connection and an approval link of an account outside the list are answered as the same request without them.
- **Nobody is exempt**, administrators included. An administrator shut out is let back in by whoever edits the configuration.
- **Refused at validation**: a claimed domain the list does not name, an empty list, a domain written with an `@`, a wildcard, a scheme or a path, and a domain listed twice. A public mail provider's domain may be listed: the list restricts and grants nothing.
- **An address counts only once proved** (DEC-1412): by its verification link, a mailed sign-in link or code, or a provider asserting it verified. With the list, the email-and-password strategy requires verification unless it says otherwise, and `requireEmailVerification: false` beside the list refuses validation. The bootstrap administrator counts as proved, and an instance whose bootstrap address is outside the list refuses to start.
- **No road moves an account outside the list**: an administrator's email change and a person's own change of address to another domain are refused with 400, mailing nothing. A refresh grant of an account outside the list mints nothing and introspection answers its tokens inactive; an open realtime connection is closed once its account's address is outside.
- **Domains are compared in ASCII**: a listed domain with a character outside ASCII refuses validation (write its `xn--` form), and an address whose domain holds one matches no list.
- **A single sign-on provider speaks for its own `domains` only** (DEC-1426), with or without the list: it never signs in an existing account whose address is outside them, which keeps its credentials untouched, and that sign-in is answered as for an address with no account. Under the list, a provider proves only an address on its domains: an OIDC provider by asserting it verified, a SAML provider by its signed assertion. An address outside them makes no account. With the list, a provider declaring no `domains`, or a domain the list does not name, refuses validation.
- **Proved addresses only, from the next request** (DEC-1426): an account made before the list whose address was never proved holds no credential once the list is set. Its sessions, API keys and tokens are ignored and a password or a passkey opens nothing, until its owner follows a verification link, signs in with a mailed link or code, or signs on through a provider that proves the address.
- **A provider proves the address at every sign-on, not only the first** (DEC-1438): a returning sign-on through a provider that proves the address (an OIDC provider asserting it verified, or a SAML provider's signed assertion, for an address on that provider's own `domains`) marks it proved and opens the session; a returning sign-on that does not prove it changes nothing. Accounts single sign-on made before the list keep signing in through it once the list is set.
- **One answer for every refused single sign-on** (DEC-1438): under the list, a sign-on refused because the account exists outside the provider's domains and one refused because the address has no account land on the same address, with the same error and description, on the OIDC callback and the SAML assertion consumer alike.
- **A remapped email claim proves nothing** (DEC-1438): `email_verified` attests the standard `email` claim only, so with the list an OIDC provider whose `claimMapping.email` names another claim refuses validation, naming the provider and the key. Without the list, the account such a provider makes is unproved.
- **Without the list, a provider's `domains` route sign-ins and bound linking, not account creation** (DEC-1438): a provider can still make an account for an address outside its `domains`; that account is unproved and never linked to an existing one.

#### Unit-level contracts (covered by unit tests, not E2E)

- The proof rule is decided by where an account's address comes from, never by the request path: a unit contract enumerates every road that makes an account or opens a session on a provider's word (the OIDC callback, the SAML assertion consumer, a social callback, a social sign-in carrying an ID token, the one-tap callback) and holds each to it, so an address a social provider does not assert verified makes no account and opens no session on any of them.
- The single sign-on plugin is built with Better Auth's `trustEmailVerified` off, and no option whose effect is to link an account on the provider's verified flag alone is passed.
- A passkey sign-in of an account whose address was never proved opens no session under the list, answered as a passkey that does not match.
- The refresh guard reads the account behind an opaque access token (from the token store or introspection), not only from a signed token's payload.
- The refresh guard fails closed (DEC-1438): when the account behind a refresh cannot be read (both token lookups fail), the refresh mints nothing.
- With the list, an OIDC provider whose `claimMapping.email` names a claim other than `email` refuses validation naming the provider and `claimMapping.email`; without the list it validates, and the address it maps is never counted as proved by `email_verified` (DEC-1438).
- The answer to a refused single sign-on is one redirect, written in one place on the OIDC callback and the SAML assertion consumer, whatever refused it (the auth library before the engine's gate, or the gate), so its path, `error` and `error_description` never depend on whether an account exists (DEC-1438).

### Implementation References

- **Schema**: `src/domain/models/app/auth/domains.ts` (`AuthDomainsSchema`); the role checks run against the rest of the app at validation
- **Sign-up gate**: the closed-sign-up refusal of `registration-control.md` (`API-AUTH-REGCTL-001`, `-003`) opens for a claimed domain only
- **Choosing the password**: the reset-password road of `password-recovery.md` (`/reset-password/<token>`), whose link the sign-up mails instead of a verification link

---

## Coverage Summary

| User Story                   | Title          | Spec Count | Status   |
| ---------------------------- | -------------- | ---------- | -------- |
| US-AUTH-ORGANIZATION-DOMAINS | Domain Capture | 28         | Complete |
| **Total**                    |                | **28**     |          |
