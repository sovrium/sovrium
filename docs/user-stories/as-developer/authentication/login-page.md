# Login Page

> **Feature Area**: Authentication — where the engine sends a visitor to sign in
> **Schema**: `src/domain/models/app/auth/auth.ts` (`loginPage`)
> **E2E Specs**: `specs/authentication/login-page.spec.ts`

---

## Overview

An app's sign-in page is a page like any other: the author decides its path. The engine sends signed-out visitors to sign in on its own in a few places, an OAuth client's user and a visitor coming back to the consent screen among them, so it has to know that path when the page lives at `/account/sign-in` (or `/fr/connexion`).

`auth.loginPage` names that page once. Every redirect the engine makes to send a visitor to sign in lands there, carrying the way back.

---

## US-AUTH-LOGIN-PAGE: The app names its own sign-in page

**As a** developer whose app's sign-in page is not at `/login`,
**I want to** declare its path once in `auth`,
**so that** every redirect the engine makes to send a visitor to sign in lands on my page and brings them back where they were going.

**Status**: `[x]` Complete

### Configuration

```yaml
auth:
  loginPage: /account/sign-in
  strategies:
    - type: emailAndPassword

pages:
  - name: sign-in
    path: /account/sign-in
    components:
      - type: form
        action:
          type: auth
          method: login
          strategy: email
          onSuccess:
            navigate: /welcome
```

### What follows `auth.loginPage`

| Redirect                                                                      | Way back carried                         |
| ----------------------------------------------------------------------------- | ---------------------------------------- |
| An OAuth client's authorize request from a signed-out browser                 | the signed authorize request (query)     |
| The OAuth consent screen opened signed out                                    | `callbackURL` = the consent path + query |
| The OAuth consent screen whose session ended before Allow/Deny was clicked    | `callbackURL` = the consent path + query |
| The default sign-in link of the library's site header (`block/navbar-simple`) | none (a link, not a redirect)            |

**What does not follow it:**

- **A page access rule** (`access.redirectTo`) names its own target on each page; an author who wants it to point at the sign-in page writes that path there. The way back it carries is `?redirect=<the page's path>`, which the sign-in form follows (below).
- **The operator console** (`/_admin`) keeps its own sign-in page at `/_admin/login`, whatever the app declares.

### Where signing in sends the reader

A sign-in form reads the way back from its own URL. When several are present, the first one that is safe wins:

1. `callbackURL`: the way back an OAuth consent screen asked for;
2. `redirect`: the page a page access rule sent the visitor away from;
3. `next`: a page of the operator console, for a console session that ended;
4. the form's own `onSuccess.navigate`.

Each value is untrusted. Only a path on this app is followed: a value naming another host (`https://…`, `//host`, `/\host`), the sign-in page itself, or the page a sign-in owing its second step is sent to, is ignored, and the next rule applies. This holds for `callbackURL` as for `redirect`, on an app's own sign-in page and on the engine's, and with two-step verification the code then sends the reader where the sign-in form was headed.

### Signing in for another application

When an application signs its users in through this app (this app is its OAuth provider, as when Claude connects to it), the authorize request sends a signed-out browser to the sign-in page with the request itself in the address. Signing in there continues that request: to the consent screen, or straight back to the application with its code when the application needs no consent. The form's `onSuccess.navigate` applies only when the page carries no such request.

Every way in continues it, not only a password:

| Way in                                         | How the request comes back                                                                                |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Email and password                             | The form sends the request back with the sign-in                                                          |
| Two-step verification after any way in         | The code page keeps the request; checking the code continues it                                           |
| Single sign-on, social provider                | The server keeps the request beside the provider leg; back from the provider, it continues                |
| Cancelling at a provider                       | The reader comes back to the sign-in page with the request still there, and any other way in continues it |
| Passkey                                        | The passkey sign-in sends the request back                                                                |
| Mailed sign-in link                            | The link carries the request; following it signs the reader in and continues                              |
| Emailed sign-in code                           | The code sign-in sends the request back                                                                   |
| Sign-up, and the mail confirming a new address | The new account continues the request, after the address is confirmed when the app asks for that          |
| Accepting an invitation                        | Accepting signs the reader in; back on the sign-in page, the request continues                            |
| Already signed in (another tab)                | Opening the sign-in page sends the reader on at once                                                      |

The request is signed by the server. One altered on the way (its signature, or any parameter the signature covers) or past its lifetime is ignored: the reader is signed in and goes to the form's own destination, and no application is handed a code. The sign-in form never reads a destination of its own from that request; the server decides where it goes, and only to the application's registered return address. A sign-in link asked for with another site as its way back is refused, so no such link is ever mailed.

### When the app declares no sign-in page

An app with sign-in on that declares no page at its sign-in path (`auth.loginPage`, default `/login`) still has one: the engine serves its own sign-in page there, so a person sent to sign in, by Claude or by the consent screen, is never left on a missing page. A page the app declares at that path always wins, and nothing is served when sign-in is off.

The engine's page offers exactly the ways in the app enables: its single sign-on and social providers, a passkey button, the email and password form, a form that mails a sign-in link, and the second step when an account owes one. It offers sign-up only when the app opens it (`allowSignUp`); otherwise it says an account is needed and draws no sign-up form. It speaks the app's default language (English and French are built in), and an author rewords any of its sentences under `sovrium.signInPage.<key>` in `languages.translations`. Opened without an authorization request, it signs the reader in to `auth.landingPath`, else `/`.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                                 | Status |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-LOGIN-PAGE-001        | A signed-out OAuth authorize request is sent to the configured sign-in page                                                                                                                                                                                               | ✅     |
| APP-AUTH-LOGIN-PAGE-002        | A signed-out visitor to the consent page is sent to the configured sign-in page with a callbackURL back to that consent URL                                                                                                                                               | ✅     |
| APP-AUTH-LOGIN-PAGE-003        | When the session ends while the consent screen is open, clicking Allow sends the browser to the configured sign-in page with a callbackURL back to the consent URL                                                                                                        | ✅     |
| APP-AUTH-LOGIN-PAGE-004        | A visitor sent from the consent page to the configured sign-in page signs in there and lands back on the consent screen                                                                                                                                                   | ✅     |
| APP-AUTH-LOGIN-PAGE-005        | Validate accepts a sign-in page that is a path on the app and refuses one naming another host, a relative path or a query                                                                                                                                                 | ✅     |
| APP-AUTH-LOGIN-PAGE-006        | The site header installed from the library points its sign-in link at the configured sign-in page unless told otherwise                                                                                                                                                   | ✅     |
| APP-AUTH-LOGIN-PAGE-007        | A signed-out visitor to a protected deep link is sent to sign in and, once signed in, lands on that deep link                                                                                                                                                             | ✅     |
| APP-AUTH-LOGIN-PAGE-008        | A redirect naming another site, or the sign-in page itself, is ignored and signing in goes to the configured destination                                                                                                                                                  | ✅     |
| APP-AUTH-LOGIN-PAGE-009        | When a sign-in URL carries several ways back, callbackURL wins over redirect, and redirect wins over the console next                                                                                                                                                     | ✅     |
| APP-AUTH-LOGIN-PAGE-010        | When sign-in is on and no page is served at the sign-in page, validate and the server's start warn, naming `auth.loginPage` and the path, without refusing the config, and say the engine’s own sign-in page is served there meanwhile; a declared page there silences it | ✅     |
| APP-AUTH-LOGIN-PAGE-011        | A reader sent to sign in by an application signs in on the form and continues to that application, whatever the form names as its destination                                                                                                                             | ✅     |
| APP-AUTH-LOGIN-PAGE-012        | A reader with two-step verification sent to sign in by an application continues to that application once her code is checked                                                                                                                                              | ✅     |
| APP-AUTH-LOGIN-PAGE-013        | An authorization request altered on the way signs the reader in to the form’s own destination and hands no client a code                                                                                                                                                  | ✅     |
| APP-AUTH-LOGIN-PAGE-014        | A reader already signed in who opens the sign-in page an application sent her to continues to that application                                                                                                                                                            | ✅     |
| APP-AUTH-LOGIN-PAGE-015        | A reader sent to sign in by an application signs in with her single sign-on provider and continues to that application                                                                                                                                                    | ✅     |
| APP-AUTH-LOGIN-PAGE-016        | A reader who starts a social sign-in from the page an application sent her to and cancels at the provider comes back to that page, and signing in there still continues to that application                                                                               | ✅     |
| APP-AUTH-LOGIN-PAGE-017        | A reader sent to sign in by an application signs in with her passkey and continues to that application                                                                                                                                                                    | ✅     |
| APP-AUTH-LOGIN-PAGE-018        | A reader sent to sign in by an application asks for a sign-in link, and following the mailed link continues to that application                                                                                                                                           | ✅     |
| APP-AUTH-LOGIN-PAGE-019        | A reader with two-step verification who follows a mailed sign-in link for an application continues to that application once her code is checked                                                                                                                           | ✅     |
| APP-AUTH-LOGIN-PAGE-020        | A sign-in with an emailed code that sends back the authorization request of the page it started on continues to that application                                                                                                                                          | ✅     |
| APP-AUTH-LOGIN-PAGE-021        | A newcomer sent to sign in by an application signs up on that page and continues to that application                                                                                                                                                                      | ✅     |
| APP-AUTH-LOGIN-PAGE-022        | A newcomer sent to sign in by an application signs up, confirms her address from the mailed link, and continues to that application                                                                                                                                       | ✅     |
| APP-AUTH-LOGIN-PAGE-023        | An invited person sent to sign in by an application accepts her invitation, returns to that sign-in page, and continues to that application                                                                                                                               | ✅     |
| APP-AUTH-LOGIN-PAGE-024        | A mailed sign-in link never continues an authorization request altered on the way, and a sign-in link naming another site as its way back is never sent                                                                                                                   | ✅     |
| APP-AUTH-LOGIN-PAGE-025        | An app with sign-in and MCP on but no sign-in page of its own serves the engine’s sign-in page, and signing in there continues to the application that sent the reader                                                                                                    | ✅     |
| APP-AUTH-LOGIN-PAGE-026        | The engine’s sign-in page offers exactly the ways in the app enables, and offers sign-up only when the app opens it                                                                                                                                                       | ✅     |
| APP-AUTH-LOGIN-PAGE-027        | The engine’s sign-in page speaks the app’s default language, and an author may reword it under sovrium.signInPage keys                                                                                                                                                    | ✅     |
| APP-AUTH-LOGIN-PAGE-028        | The engine’s sign-in page is served at the app’s sign-in path only when no page of the app answers there, and never when sign-in is off                                                                                                                                   | ✅     |
| APP-AUTH-LOGIN-PAGE-029        | A reader with two-step verification signs in on the engine’s sign-in page, types her code on that page, and continues to the application that sent her                                                                                                                    | ✅     |
| APP-AUTH-LOGIN-PAGE-030        | Opened with no authorization request, the engine’s sign-in page signs the reader in to the app’s landing page                                                                                                                                                             | ✅     |
| APP-AUTH-LOGIN-PAGE-031        | A reader with two-step verification whose way back carries a fragment and an encoded query lands on exactly that address once her code is checked, whatever the code form names as its destination                                                                        | ✅     |
| APP-AUTH-LOGIN-PAGE-032        | A reader with two-step verification who types her code on the engine’s sign-in page lands where her sign-in was headed, or on the app’s landing page when nothing named a way back                                                                                        | ✅     |
| APP-AUTH-LOGIN-PAGE-033        | A reader with two-step verification who signs in on a page with no way back lands on that sign-in form’s destination once her code is checked, not on the code form’s                                                                                                     | ✅     |
| APP-AUTH-LOGIN-PAGE-034        | A way back naming the sign-in page itself is ignored, as a redirect naming it is, and signing in goes to the configured destination                                                                                                                                       | ✅     |
| APP-AUTH-LOGIN-PAGE-035        | A reader with two-step verification whose way back names the page she signs in on, or the page her code is asked on, lands on her sign-in form’s destination once her code is checked                                                                                     | ✅     |
| APP-AUTH-LOGIN-PAGE-036        | On the engine’s sign-in page, a way back naming that page is ignored, and signing in, with or without two-step verification, goes to the app’s landing page                                                                                                               | ✅     |
| APP-AUTH-LOGIN-PAGE-REGRESSION | Every sign-in redirect lands on the sign-in page the app names, carrying the way back                                                                                                                                                                                     | ✅     |

### Validation rules

`loginPage` is a path on this app, because the engine appends the way back to it:

- it starts with a single `/` — `//host` and `/\host` are read by a browser as another host, and are refused;
- it carries no scheme or host (`https://…`), no query (`?`), no fragment (`#`), no backslash and no whitespace.

Omitted, it is `/login`.

### Inspiration

- Better Auth's OAuth provider plugin takes a `loginPage` option for the same redirect.
- Auth.js (NextAuth) exposes `pages.signIn` for the same purpose: one declared path every built-in redirect follows.

### Implementation References

- OAuth plugin `loginPage`: `src/infrastructure/auth/better-auth/plugins/oauth-server.ts`
- Consent route signed-out redirect: `src/presentation/api/auth/oauth-consent-routes.ts`
- Consent page script (expired session): `src/presentation/render/page/oauth-consent-document.ts`
- Site header default: `src/library/block/navbar-simple.ts`
- Where a sign-in sends the reader: `src/presentation/islands/auth-form/sign-in-destination.ts`
- The authorize request a sign-in page carries back: `src/presentation/islands/auth-form/authorize-request.ts`
- A signed-in reader on a sign-in page that carries a request: `src/domain/models/app/auth/authorize-resume-service.ts`
