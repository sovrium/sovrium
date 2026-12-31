# Sign In with Sovrium Cloud

> **Feature Area**: Authentication - Admin Access on a Hosted App
> **Schema**: `src/domain/models/process-env/platform-sso.ts` (environment only — no config key)
> **API Routes**: `POST /api/auth/sign-in/social` and `POST /api/auth/link-social` with `provider: sovrium-cloud`, `GET /api/auth/callback/sovrium-cloud`, `POST /api/auth/unlink-account`
> **Pages**: `/_admin/login` (the sign-in button), `/_admin/profile` (the connect row)
> **E2E Specs**: `specs/user-management/platform-sso.spec.ts` (stand-in Cloud: `specs/fixtures/sso-oidc-provider.ts`, `layout: 'sovrium-cloud'`)
> **Decision**: DEC-491
> **Status**: `[x]` Complete

---

## Overview

An app deployed to Sovrium Cloud already has an owner: the Cloud account that created it. This story lets that person open the app's operator console with the account they already have: **Sign in with Sovrium Cloud**.

cloud.sovrium.com is an OpenID Connect provider (its issuer is `https://cloud.sovrium.com/api/auth`), and each hosted app is registered there as a client of its own (`US-AUTOMATIONS-ACTIONS-AUTH-OAUTH-CLIENT`). The app is the relying party, configured entirely through the environment the Cloud writes for it. The app's config never sees this provider, and a self-hosted app never has it: without the variables nothing below exists.

**An account is bound to a Cloud user by that user's id (`sub`), never by email.** The Cloud can change an email; the id does not change. An email match never links anything.

---

## US-USER-MGMT-PLATFORM-SSO: Open my hosted app's console with my Sovrium Cloud account

**As a** business admin whose app runs on Sovrium Cloud,
**I want to** open the app's operator console by signing in with my Sovrium Cloud account,
**so that** I do not have to create, store or recover a separate admin password for every app I deploy.

### Environment

The Cloud sets these on every app it hosts. A self-hoster sets none of them.

| Variable                             | Value                                                                                       |
| ------------------------------------ | ------------------------------------------------------------------------------------------- |
| `SOVRIUM_PLATFORM_SSO_ISSUER`        | The Cloud's issuer, an absolute `https` URL (`http` only on a loopback host)                |
| `SOVRIUM_PLATFORM_SSO_CLIENT_ID`     | This app's client id at the Cloud                                                           |
| `SOVRIUM_PLATFORM_SSO_CLIENT_SECRET` | This app's client secret                                                                    |
| `SOVRIUM_PLATFORM_SSO_ADMIN_SUBJECT` | Optional: the Cloud user id of the app's owner, which seeds the first admin on an empty app |

The first three go together. Setting some of them but not all, or setting `ADMIN_SUBJECT` without them, refuses to boot, naming the missing variables and never echoing a value.

### Behavior

1. **The provider.** With the variables set, the app knows one more sign-in provider, `sovrium-cloud`, alongside whatever its config declares. Its endpoints are derived from the issuer — `<issuer>/oauth2/authorize`, `<issuer>/oauth2/token`, `<issuer>/oauth2/userinfo`, `<issuer>/jwks` — and are never discovered at boot, so the app starts, and offers the button, while the Cloud is unreachable. Every sign-in uses PKCE (S256) and asks for `openid email profile`, nothing more.
2. **The ID token is verified.** The Cloud's ID token is checked against the keys the Cloud publishes at `<issuer>/jwks`, its issuer and its audience (this app's client id). A token signed by any other key signs nobody in.
3. **Sign-in never creates an account and never links by email.** A Cloud user signs in only to the account already bound to their id. Any other Cloud user is refused and no account is created — even when the Cloud reports an email that an existing account of the app holds.
4. **Nothing of the Cloud's tokens is kept.** The account row binding a user to the Cloud keeps the id and nothing else: no access token, refresh token or ID token.
5. **The button.** `/_admin/login` shows **Sign in with Sovrium Cloud** (translated text of the console, never configured) when the variables are set, and nothing when they are not.
6. **Binding an existing account.** On `/_admin/profile`, a signed-in admin-tier user sees **Connect Sovrium Cloud account**. Following it through the Cloud binds their account to the Cloud user they sign in as:
   - the Cloud must report `email_verified: true`; a different email from the account's is allowed;
   - a Cloud user already bound to another account is refused, and an account binds one Cloud user at most;
   - no account is ever created;
   - a user who is not admin-tier sees no row, and starting the link anyway is refused.
7. **Unbinding.** The same row disconnects the account. Disconnecting the account's only way in (no password, no other provider) is refused.
8. **Reserved names.** An app cannot declare an `auth.sso` provider with the id `sovrium-cloud`, nor an `env` variable whose key starts with `SOVRIUM_PLATFORM_SSO_` — so no config can read the client secret into an automation.

The first admin of an app that has no user yet is seeded from these variables too (`US-BOOTSTRAP-NO-CONFIG`, APP-SCHEMA-BOOTSTRAP-012 to 015).

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                               | Status |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-PLATFORM-SSO-001        | With the platform sign-in variables set, the console sign-in page offers Sign in with Sovrium Cloud; without them it offers no such button                                                                                              | ✅     |
| APP-AUTH-PLATFORM-SSO-002        | Setting some of the platform sign-in variables but not all refuses to boot, naming the missing ones and never printing the client secret                                                                                                | ✅     |
| APP-AUTH-PLATFORM-SSO-003        | An issuer that is not an absolute https address (http is allowed on a loopback host only) refuses to boot                                                                                                                               | ✅     |
| APP-AUTH-PLATFORM-SSO-004        | An admin whose account is bound to a Cloud user signs in through the Cloud and lands in the console with their own role                                                                                                                 | ✅     |
| APP-AUTH-PLATFORM-SSO-005        | A Cloud user bound to no account is refused and no account is created, even when the Cloud reports the email of an existing account                                                                                                     | ✅     |
| APP-AUTH-PLATFORM-SSO-006        | An ID token signed by a key the Cloud does not publish signs nobody in                                                                                                                                                                  | ✅     |
| APP-AUTH-PLATFORM-SSO-007        | The app boots and starts a sign-in while the Cloud is unreachable: PKCE S256, the scopes openid email profile, the exact callback, no discovery fetched                                                                                 | ✅     |
| APP-AUTH-PLATFORM-SSO-008        | After a sign-in, the account bound to the Cloud keeps no Cloud access, refresh or ID token                                                                                                                                              | ✅     |
| APP-AUTH-PLATFORM-SSO-009        | A config declaring an auth.sso provider named sovrium-cloud, or an env key starting with SOVRIUM_PLATFORM_SSO_, is refused                                                                                                              | ✅     |
| APP-AUTH-PLATFORM-SSO-010        | A signed-in admin connects their account from the profile page to a Cloud user with another email, then signs in through the Cloud, and no user is added                                                                                | ✅     |
| APP-AUTH-PLATFORM-SSO-011        | Connecting is refused when the Cloud does not report the email as verified                                                                                                                                                              | ✅     |
| APP-AUTH-PLATFORM-SSO-012        | Connecting is refused for a Cloud user already bound to another account, and an account already bound cannot bind a second Cloud user                                                                                                   | ✅     |
| APP-AUTH-PLATFORM-SSO-013        | A user who is not admin-tier sees no connect row on the profile page, and starting the connection anyway is refused                                                                                                                     | ✅     |
| APP-AUTH-PLATFORM-SSO-014        | An admin with a password disconnects the Cloud account; an admin whose only way in is the Cloud cannot                                                                                                                                  | ✅     |
| APP-AUTH-PLATFORM-SSO-015        | An app's own page that places the Sovrium Cloud sign-in inside a card is judged by the platform sign-in's configuration: the button is drawn and starts a sign-in at the Cloud when it is set, and is absent when it is not             | ✅     |
| APP-AUTH-PLATFORM-SSO-REGRESSION | An owner signs into the console through the Cloud, connects and disconnects an account, and every refusal holds                                                                                                                         | ✅     |
| APP-AUTH-PLATFORM-SSO-016        | When the Cloud's ID token is valid but carries only the identity claims, as a Sovrium provider issues it, the bound admin still signs in: the app reads the address and the name from the Cloud's user-info answer for the same sign-in | ✅     |
| APP-AUTH-PLATFORM-SSO-017        | A user-info answer naming another Cloud user than the verified ID token signs nobody in, even when that other user is bound to an account of the app                                                                                    | ✅     |

### Implementation Notes

- **The ID token may carry no address (DEC-1632).** A Sovrium provider serves the scope claims (`email`, `email_verified`, `name`) at its user-info endpoint only; its ID token holds the identity claims. When the verified token has no `email`, the app reads user-info with the access token of the same exchange, and keeps the answer only when its `sub` equals the verified token's `sub`. The ID token is still verified first, so a forged token signs nobody in whatever user-info says; a user-info failure, timeout or mismatch signs nobody in either, and each refusal is logged naming the check, never a token. Better Auth's generic client has its own user-info fallback, but it reads user-info without that `sub` check and is replaced here by the verified reader (`readVerifiedProfile` in `src/infrastructure/auth/better-auth/plugins/platform-sso.ts`).

- **Not `auth.sso`.** The provider is built from the environment beside the app's own providers, never written into the decoded config: an `auth.sso` entry would show the Cloud's client in `/_admin/changelog?view=current` and in `sovrium schema` output, and a self-hoster's config would carry a provider they can never use.
- **Explicit endpoints, verified ID token.** A provider configured without discovery receives no key set from discovery, so the ID token would otherwise go unchecked and the identity would rest on the user-info answer alone. The key set is the Cloud's `<issuer>/jwks`, named explicitly.
- **The callback refuses to create or to match by email** — sign-up off, implicit linking off — and the explicit link (`link-social`) is the only way to bind an existing account.
- **Under `SOVRIUM_ADMIN=off`** the console is not mounted, so the button and the row are gone with it; the provider stays.

### Implementation References

- **Environment model**: `src/domain/models/process-env/platform-sso.ts` (`parsePlatformSso`, the endpoints derived from the issuer)
- **Reserved names**: `src/domain/models/app/auth/sso/sso-validation.ts` (the `sovrium-cloud` id), `src/domain/models/app/env/env.ts` (the `SOVRIUM_PLATFORM_SSO_` prefix)
- **Page methods**: `linkAccount` and `unlinkAccount` in `src/domain/models/app/pages/components/action-operations.ts`
- **Relying party**: the Better Auth `genericOAuth` plugin, beside the app's own providers; the console's sign-in and profile pages

### Inspiration

- Vercel, Netlify and Render: the hosting account is the way into the hosted project's dashboard; no per-project password.
- Supabase Studio on a hosted project: the organisation account signs in, a self-hosted Studio has its own credentials instead.
- Better Auth `genericOAuth`: one provider registered beside the app's own, sign-up and implicit linking switched off per provider.

---

## Regression Tests

| Spec ID                          | Workflow                                                                                                    | Status |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-PLATFORM-SSO-REGRESSION | Bound admin signs in through the Cloud → refusals (unknown user, forged token) → connect → disconnect rules | ✅     |

---

## Coverage Summary

| User Story                | Title                                                      | Spec Count               | Status   |
| ------------------------- | ---------------------------------------------------------- | ------------------------ | -------- |
| US-USER-MGMT-PLATFORM-SSO | Open my hosted app's console with my Sovrium Cloud account | 14 @spec + 1 @regression | Complete |
