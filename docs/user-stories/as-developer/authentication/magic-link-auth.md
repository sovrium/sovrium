# Magic Link Authentication

> **Feature Area**: Authentication
> **Schema**: `src/domain/models/app/auth/`
> **API Routes**: `POST /api/auth/sign-in/magic-link`, `GET /api/auth/magic-link/verify`

---

## US-AUTH-MAGIC-LINK-AUTH: Magic Link Authentication

**As a** developer,
**I want to** offer passwordless authentication via email links,
**so that** my users can sign in without remembering passwords by sending and verifying magic links.

### Configuration

```yaml
auth:
  strategies:
    - type: magicLink
```

A link lives 15 minutes and is used once, on every app.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                 | Status |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-MAGIC-LINK-SEND-001          | Magic link email is sent to registered user with custom template                                                                                                                          | ✅     |
| API-AUTH-MAGIC-LINK-SEND-002          | Magic link is sent to unregistered user for signup                                                                                                                                        | ✅     |
| API-AUTH-MAGIC-LINK-SEND-003          | Returns 400 when email is missing                                                                                                                                                         | ✅     |
| API-AUTH-MAGIC-LINK-SEND-004          | Returns 400 with invalid email format                                                                                                                                                     | ✅     |
| API-AUTH-MAGIC-LINK-SEND-005          | Returns 400 when magic link plugin is not enabled                                                                                                                                         | ✅     |
| API-AUTH-MAGIC-LINK-VERIFY-001        | User is authenticated with valid magic link token                                                                                                                                         | ✅     |
| API-AUTH-MAGIC-LINK-VERIFY-002        | New account is created for unregistered user with valid token                                                                                                                             | ✅     |
| API-AUTH-MAGIC-LINK-VERIFY-003        | Returns 400 with invalid token                                                                                                                                                            | ✅     |
| API-AUTH-MAGIC-LINK-VERIFY-004        | A magic link already opened once signs nobody in when it is opened again                                                                                                                  | ✅     |
| API-AUTH-MAGIC-LINK-VERIFY-005        | Returns 400 when token is missing                                                                                                                                                         | ✅     |
| API-AUTH-MAGIC-LINK-AUTH-REGRESSION   | User completes the full magic link send + verify workflow                                                                                                                                 | ✅     |
| API-AUTH-MAGIC-LINK-EXPIRY-001        | A magic link used after its lifetime has run out signs nobody in, while a link used in time does                                                                                          | ✅     |
| API-AUTH-MAGIC-LINK-EXPIRY-002        | A magic link lives 15 minutes, on every app, with no option to lengthen or shorten it                                                                                                     | ✅     |
| API-AUTH-MAGIC-LINK-STORAGE-001       | The database keeps a digest of a magic link's token, never the token, so a copy of the database signs nobody in, while the mailed link still does                                         | ✅     |
| API-AUTH-MAGIC-LINK-AUTH-REGRESSION-2 | A magic link works in time, is refused once its lifetime runs out, and lives as long as configured                                                                                        | [ ]    |
| API-AUTH-MAGIC-LINK-SIGNUP-001        | With sign-up turned off on the magic-link strategy, a link asked for an address that has no account gets the same neutral answer a member gets, no link is sent and no account is created | ✅     |
| API-AUTH-MAGIC-LINK-SIGNUP-002        | With sign-up turned off on the magic-link strategy, a member still signs in by link, and the password sign-up stays open                                                                  | ✅     |
| API-AUTH-MAGIC-LINK-SIGNUP-003        | With sign-up closed for the app and opened on the magic-link strategy, a link opened by a newcomer creates the account, while the password sign-up stays closed                           | ✅     |
| API-AUTH-MAGIC-LINK-PAGE-001          | A link asked on the sign-in page with no way back lands the member on her role’s landing, while a way back or the form’s own destination still wins                                       | ✅     |
| API-AUTH-MAGIC-LINK-PAGE-002          | A link already used brings the reader back to the page she asked it on, saying it has expired, and a new link asked there keeps her way back                                              | ✅     |
| API-AUTH-MAGIC-LINK-PAGE-003          | A sign-in page opened with an error in its address says a link expired only for a refused link’s error, and never prints what the address carries                                         | ✅     |
| API-AUTH-MAGIC-LINK-PAGE-004          | A magic-link form that declares its email field shows its label, placeholder and help, and still mails the link                                                                           | ✅     |

### The sign-in page of a magic link

The form on the sign-in page decides where its link goes once opened. The first of these that applies wins:

1. a way back in the page's address (`callbackURL`, `redirect`, or a console `next`), as for a password sign-in;
2. the form's own destination (`onSuccess.navigate`, or `onSuccess.type: role-landing`);
3. `auth.landingPath`, which sends each role on to its own `defaultLanding`;
4. the app's home page (`/`).

A link that has expired or was already used brings the reader back to the page she asked for it on, with her way back kept, and that page says: «This sign-in link has expired or was already used. Ask for a new one below.» The sentence is an engine word (`auth.linkExpired`), translated with the others. A sign-in page opened with any other `error` value in its address shows nothing more, and never prints that value.

A form that declares its email field in its own `fields` (`field: email`) keeps that field's label, placeholder and help text; the help text is the field's description. Without `fields` the form draws its default Email field.

### Sign-up on the magic-link strategy alone

`auth.allowSignUp` decides sign-up for every way in, and it is closed unless the config opens it. The magic-link strategy takes its own `allowSignUp`, which wins over the app-level one for links only, on the model of an SSO provider's `allowSignUp`:

- `{ type: magicLink, allowSignUp: false }` with `auth.allowSignUp: true`: a link signs in existing accounts only. An unknown address gets the same neutral answer a member gets, and nothing is sent to it (`-001`); members keep signing in by link and newcomers keep signing up with a password (`-002`).
- `{ type: magicLink, allowSignUp: true }` with `auth.allowSignUp` omitted: a newcomer's link creates the account while the password sign-up stays closed (`-003`) — a newsletter or a member area that admits people by email address only.

Without the key the strategy follows `auth.allowSignUp`. It is one boolean, named like the app-level key and the SSO provider's, resolved strategy first, then the app. Social providers keep following the app-level key.

### Implementation References

- Schema: `src/domain/models/app/auth/strategies/strategy.ts` (the `magicLink` strategy member) + `src/domain/models/app/auth/email-templates.ts` (its template)
- Specs: `specs/authentication/magic-link-auth.spec.ts`
