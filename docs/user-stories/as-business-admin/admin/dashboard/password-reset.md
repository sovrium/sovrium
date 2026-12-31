# US-ADMIN-DASHBOARD-PASSWORD-RESET: Operator password recovery (`/_admin/forgot-password` → emailed link → `/_admin/reset-password`)

> **Feature Area**: Native Admin Dashboard — Foundations (operator account recovery)
> **Schemas** (presentation layer and routing: two configured pages, an exact-match public set, and the emailed link's target):
>
> - Infrastructure reference — `src/presentation/api/admin/mounted-app-routes.ts` (the `/_admin` mount; `mount.publicPaths` is the exact-match set of paths reachable signed-out)
> - Infrastructure reference — `src/infrastructure/email/email-config.ts` (`isEmailConfigured()` — the SMTP gate that withdraws the recovery forms when no mail can be sent)
> - Presentation reference — `src/presentation/islands/auth-form/auth-form-submit.ts` (the `resetPassword` / `setNewPassword` submit paths; owns the `redirectTo` that decides where the emailed link lands)
> - Config reference — `src/admin/config/pages/forgot-password.ts` + `src/admin/config/pages/reset-password.ts` (the two pages) and `src/admin/config/pages/login.ts` (the recovery link on the sign-in card)
>
> **API Routes**: none of its own — the forms submit to the public Better Auth handlers (`POST /api/auth/request-password-reset`, `POST /api/auth/reset-password`)
> **E2E Specs**: `specs/admin/dashboard/password-reset.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

An operator who forgets their admin password recovers it from inside the product: the sign-in card links to a request page, the emailed link opens a completion page inside the console, and the new password signs them in. On a self-hosted, single-operator install there is nobody else to ask, and shell access to the host must never be the answer.

The two pages (`/_admin/forgot-password`, `/_admin/reset-password`) are part of the embedded dashboard config. They submit to Better Auth's `POST /api/auth/request-password-reset` and `POST /api/auth/reset-password`, whose token generation, expiry, single-use consumption and anti-enumeration are covered by `specs/authentication/password-recovery.spec.ts`.

### Why the carve-out must be exact-match, not a prefix

The sign-in page and the two recovery pages are the only paths under `/_admin` an anonymous caller may open; everything else there returns **404 to anonymous callers** (standing rule **S1**, locked by `ADMIN-DASHBOARD-LOGIN-014`).

So the carve-out is an **exact-match set of three paths** (`/_admin/login`, `/_admin/forgot-password`, `/_admin/reset-password`) and `ADMIN-DASHBOARD-PASSWORD-RESET-002` asserts the negative case directly: `/_admin` and a gated sub-surface must still 404 anonymously. A recovery surface is not a capability disclosure — it reveals nothing beyond the already-public `/api/auth/*` endpoints — but it must be admitted one path at a time.

### Why `/_admin/reset-password` is exempt from the signed-in redirect

`/_admin/login` redirects an already-signed-in admin to `/_admin`: there is nothing on a sign-in card for someone already signed in. `/_admin/forgot-password` inherits that same treatment for the same reason.

`/_admin/reset-password` **must not**. Its URL carries the `?token=` that the whole flow depends on, and an operator can plausibly hold a valid session while opening a reset link — they requested recovery, then remembered their password and signed in, then clicked the mail anyway. Redirecting them would **discard the token**, leaving them with a link that silently does nothing and a password they cannot change. So the signed-in redirect applies to a **separate, smaller set** of two paths, and `ADMIN-DASHBOARD-PASSWORD-RESET-007` locks the exemption: a signed-in admin lands on the form, with the token intact and still spendable.

### Anti-enumeration is a copy contract, not just a status code

Better Auth answers `POST /api/auth/request-password-reset` with **200 for every address**, registered or not — the account-existence signal is deliberately withheld. That guarantee lives in the API, but it is trivially destroyed at the UI layer by a confident banner: "A reset link has been sent to your inbox" asserts that an account exists, undoing at the copy level what the endpoint protects at the protocol level.

The confirmation is therefore phrased **conditionally**: _"If an account exists for that address, a reset link has been sent."_ `ADMIN-DASHBOARD-PASSWORD-RESET-004` asserts this the only way that actually proves it — by submitting a known address and an unknown one through the real form and requiring the two banners to be **character-for-character identical**, with the known address's email arriving as the control that proves the mail pipeline was live for both probes.

### Why the surface disappears without SMTP

`isEmailConfigured()` is `Boolean(process.env.SMTP_HOST)`. A Sovrium install with no SMTP host sends no mail at all — send sites log the intended message and return a synthetic id. A recovery flow on such an install is a trap: the operator finds the link, fills the form, receives the same reassuring conditional banner, and waits forever for mail that was never dispatched.

So when SMTP is unconfigured the recovery link is **pruned from the rendered sign-in card**, and the two recovery pages answer with a line saying recovery by email is not set up on this instance and a way back to sign-in, drawing **no form** (DEC-1505, the `email` runtime capability). An absent affordance is honest, and so is a page that says why: an operator opening a bookmarked recovery address learns why there is no recovery rather than meeting "page not found". `ADMIN-DASHBOARD-PASSWORD-RESET-008` asserts every half, including that sign-in itself is untouched, since losing mail must never cost the operator their way in.

### Vision alignment (docs/vision/VISION.md)

Digital sovereignty means the operator never depends on someone else to regain control of their own system. A self-hoster who forgets a password must be able to recover it **from inside the product**, using only the SMTP server they already own — no vendor, no support ticket, no shell. And where that capability genuinely cannot work (no mail configured), the product must **say so by omission** rather than simulate it. Reachable recovery, honest absence.

---

## US-ADMIN-DASHBOARD-PASSWORD-RESET: Recover a forgotten operator password from inside the console, without weakening the 404-anonymous gate

**As a** Sovrium operator who has forgotten my admin password, **I want to** request a recovery link from the sign-in card, receive it by email, and set a new password on a page inside my own console — **so that** I can regain access to my operator console without shell access or a manual database edit, while `/_admin` stays invisible to everyone who is not signed in as an admin.

### Behavior contract

| Concern                  | Contract                                                                                                                                                                                                                                                                                                                                        |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public request page      | `/_admin/forgot-password` is **public**: an anonymous GET returns **200** and renders the request form (email field, "Send the link", back link), `noindex`                                                                                                                                                                                     |
| Public completion page   | `/_admin/reset-password` is **public**: an anonymous GET returns **200** and renders the completion form (password field, "Save the password"), `noindex`                                                                                                                                                                                       |
| Carve-out is exact-match | The public set is exactly `/_admin/login`, `/_admin/forgot-password`, `/_admin/reset-password` — `/_admin` and every `/_admin/{domain}` surface stay **404**-anonymous (S1 unchanged)                                                                                                                                                           |
| Request submission       | The request form is an `auth`/`resetPassword` action submitting to Better Auth `POST /api/auth/request-password-reset` with `redirectTo: '/_admin/reset-password'`                                                                                                                                                                              |
| Anti-enumeration         | Known and unknown addresses produce a **character-for-character identical** conditional banner; only a known address is actually mailed                                                                                                                                                                                                         |
| Emailed link target      | The emailed link resolves back into the console at `/_admin/reset-password?token=…` (200), never at a path no app serves                                                                                                                                                                                                                        |
| Completion submission    | The completion form is an `auth`/`setNewPassword` action submitting to `POST /api/auth/reset-password` with the `?token=` from the URL; success navigates to `/_admin/login`                                                                                                                                                                    |
| Signed-in redirect scope | `/_admin/login` and `/_admin/forgot-password` redirect a signed-in admin to `/_admin`; `/_admin/reset-password` does **not** — the redirect would discard the token                                                                                                                                                                             |
| Token lifetime           | The link expires after **1 hour** (Better Auth default `60 * 60`; Sovrium sets no override) and is **single-use** (the handler consumes the verification value before changing the password)                                                                                                                                                    |
| Sessions after reset     | A reset ends every session the account held (`revokeSessionsOnPasswordReset` is on platform-wide)                                                                                                                                                                                                                                               |
| Password minimum         | Comes from `resolvePasswordPolicy` (default 8, operator-overridable) — the page copy states no fixed number, because the embedded config ships in every binary                                                                                                                                                                                  |
| SMTP unconfigured        | Both recovery pages answer 200, say recovery by email is not set up on this instance and draw no form (`-008`); the recovery link is pruned from the sign-in card; sign-in itself is unaffected                                                                                                                                                 |
| Console voice            | Every label, button, banner, and tagline speaks in the console's own English voice, matching its chrome (`Email address`, `Send the link`, `New password`, `Save the password`)                                                                                                                                                                 |
| Sign-in after reset      | The request form remembers the typed address in the browser for **1 hour**; a successful new password moves it into a one-shot hint for this tab, and the next sign-in form fills its email from the hint, focuses its password, and clears the hint. Nothing is sent to the server; a link opened on another device simply shows an empty form |
| Always present           | Both pages ship in the embedded dashboard config, so every booted app exposes them with zero operator setup                                                                                                                                                                                                                                     |

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                                                                    | Status |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-PASSWORD-RESET-001        | An anonymous GET `/_admin/forgot-password` returns **200** and renders the request form: `h1` "Forgot password", an "Email address" field, a "Send the link" submit, a "Back to sign in" link, the one-hour expiry tagline, and `noindex`                                                                                    | ✅     |
| ADMIN-DASHBOARD-PASSWORD-RESET-002        | The recovery carve-out is **exact-match**: `/_admin/forgot-password` and `/_admin/reset-password` are 200 while `/_admin` **and** a gated sub-surface (`/_admin/records`) still return **404** anonymously. A prefix-match carve-out would fail this                                                                         | ✅     |
| ADMIN-DASHBOARD-PASSWORD-RESET-003        | Submitting a **known** operator address surfaces the conditional banner in `[data-success]` ("If an account exists for that address… reset link"), in the console's own voice rather than the island's hardcoded "Check your email" string, and a real reset email carrying a token is delivered                             | ✅     |
| ADMIN-DASHBOARD-PASSWORD-RESET-004        | Submitting an **unknown** address produces a banner **character-for-character identical** to the known-address banner, and no email is sent to it, with the known address's delivered email as the control proving the pipeline was live (anti-enumeration, end-to-end)                                                      | ✅     |
| ADMIN-DASHBOARD-PASSWORD-RESET-005        | The emailed link resolves to `/_admin/reset-password?token=…` with **200** and the completion form (`h1` "New password", "Save the password", the single-use tagline); it once pointed at `/auth/reset-password`, which no app serves                                                                                        | ✅     |
| ADMIN-DASHBOARD-PASSWORD-RESET-006        | Submitting a new password succeeds and navigates to `/_admin/login`, and the **new** password then signs the operator into `/_admin`                                                                                                                                                                                         | ✅     |
| ADMIN-DASHBOARD-PASSWORD-RESET-007        | A **signed-in** admin opening the emailed reset link is **not** redirected to `/_admin`: the page renders (200), the URL keeps its `?token=`, and the token is still spendable. The redirect would strand the reset half-finished                                                                                            | ✅     |
| ADMIN-DASHBOARD-PASSWORD-RESET-008        | With `SMTP_HOST` unset, the sign-in card carries **no** recovery link while `/_admin/login` still renders (200) with its submit button; `/_admin/forgot-password` answers 200, says recovery by email is not set up, draws no form and links back to sign-in; `/_admin/reset-password` opened with no link offers no new one | ✅     |
| ADMIN-DASHBOARD-PASSWORD-RESET-009        | After a reset completed on the same browser, the sign-in page opens with the operator's email filled in and the password field focused, and a later sign-in page is empty again                                                                                                                                              | ✅     |
| ADMIN-DASHBOARD-PASSWORD-RESET-010        | A sign-in page opened without a completed reset has an empty email field                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-DASHBOARD-PASSWORD-RESET-011        | On an app whose email-and-password strategy sets `minPasswordLength: 12`, the reset page reached from the emailed link states "At least 12 characters" under the new password, never the default "At least 8 characters"                                                                                                     | ✅     |
| ADMIN-DASHBOARD-PASSWORD-RESET-012        | On an instance that can send mail, a wrong password states the failure, and the recovery link sits inside that message                                                                                                                                                                                                       | ✅     |
| ADMIN-DASHBOARD-PASSWORD-RESET-013        | The reset page opened with no token draws no password form, says the link is missing or expired, and offers to ask for a new one                                                                                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-PASSWORD-RESET-REGRESSION | An operator recovers end to end: public request form while `/_admin` stays 404, identical banners for unknown and known addresses, emailed link back into the console, signed-in visit that preserves the token, new password accepted and used to sign in, then the surface disappears without SMTP                         | ✅     |

### The address with no token (`-012`, `-013`)

The no-token state composes from what exists: `query.token` declares `default: none`, `enum: [none, given]`, `onUnknown: given`, so any real token resolves to `given` and is never echoed into the page, while a bare address resolves to `none`. `visibility.query` then swaps the form for the statement. `?token=` with an empty value counts as unknown and draws the form, which refuses it on submit.

### E2E spec ID → file mapping

| Spec ID range                                            | Spec file                                      |
| -------------------------------------------------------- | ---------------------------------------------- |
| ADMIN-DASHBOARD-PASSWORD-RESET-001 .. -013 + -REGRESSION | `specs/admin/dashboard/password-reset.spec.ts` |

### Implementation References

- **Config (the two pages + the entry-point link)**: `src/admin/config/pages/forgot-password.ts` (`/forgot-password`) and `src/admin/config/pages/reset-password.ts` (`/reset-password`), each a `container` → `card` → `form` with an `auth` action, mirroring `src/admin/config/pages/login.ts`; plus the `link` primitive on the sign-in card
- **Infrastructure (routing carve-out)**: `src/presentation/api/admin/mounted-app-routes.ts` — `mount.publicPaths` is the exact-match set of paths reachable signed-out, and a **separate** set of signed-in-redirect paths holds only `/_admin/login` and `/_admin/forgot-password`
- **Infrastructure (SMTP gate)**: `src/infrastructure/email/email-config.ts` — `isEmailConfigured()`; when false, the two recovery pages state it and draw no form, and the recovery link is pruned from the rendered login card
- **Presentation (the redirect target and the banner)**: `src/presentation/islands/auth-form/auth-form-submit.ts` — `handleResetPasswordRequest` sets `redirectTo` to `/_admin/reset-password`, and the `resetPassword` success path honors the configured `onSuccess.toast.message`
- **Presentation (banner markup)**: `src/presentation/islands/auth-form/auth-form-island.tsx` — the success banner is `[data-error][data-success][role="status"]`; specs scope on `[data-success]` because `showSuccessToast` paints its own `role="status"` container
- **Backend**: Better Auth `POST /api/auth/request-password-reset` + `POST /api/auth/reset-password`, covered by `specs/authentication/password-recovery.spec.ts`
- **E2E Spec**: `specs/admin/dashboard/password-reset.spec.ts`

---

## Known limitations

- **One password field on `/_admin/reset-password`.** `defaultAuthFields('setNewPassword')` returns a password-only field set, and an action's `fields[]` overrides **labels only**, so a "confirm new password" input is not expressible in config. A typo is discovered at the next sign-in, and a recovery link can be requested again at will.
- **A password reset ends every session the account held**, so an operator who held a session when they complete a reset lands on the sign-in card at `/_admin/login`. `ADMIN-DASHBOARD-PASSWORD-RESET-007` asserts that variant; `-006` covers the sessionless case.

---

## Out of scope

- The sign-in card itself, and the **recovery link that lives on it** — `US-ADMIN-DASHBOARD-LOGIN` owns the card and its entry point (`ADMIN-DASHBOARD-LOGIN-009` asserts the link renders and leads here). This US owns everything from the request form onward.
- The Better Auth password-recovery **API contract** (status codes, token generation/expiry/consumption, rate limiting, custom email templates) — `US-AUTH-PASSWORD-RECOVERY` / `specs/authentication/password-recovery.spec.ts`. This US asserts the console's reachability of that backend, not the backend.
- The gated `/_admin` shell and the 404-anonymous gate itself — `US-ADMIN-DASHBOARD-SHELL`. This US owns the two recovery paths of the public set in front of that gate.
- The `/_admin` auto-mount plumbing the pages ship inside — `US-ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT`.
- Signed-in password **change** (knowing the current password, from an account settings surface) — a different flow with different authorization; not part of recovery.
- Magic-link, email-OTP, OAuth, and 2FA recovery paths — the operator console is email/password only.
- Admin **bootstrap** (creating the first operator) — `US-USER-MGMT-ADMIN-BOOTSTRAP`.

## Dependencies

- **`US-ADMIN-DASHBOARD-LOGIN`** — the sign-in card this flow starts from and returns to; it owns the entry-point link and the `/_admin/login` entry of the public set.
- **`US-ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT`** — the embedded `/_admin` mount both recovery pages ship inside.
- **`US-ADMIN-DASHBOARD-SHELL`** — the 404-anonymous gate (`ADMIN-DASHBOARD-LOGIN-014`) that this carve-out must preserve rather than weaken.
- **`US-AUTH-PASSWORD-RECOVERY`** — the Better Auth endpoints, token semantics, and anti-enumeration guarantee this surface consumes.
- **Outgoing email (SMTP)** — a configured `SMTP_HOST`. Without it the pages say so and draw no form (`-008`).

## Implementation Notes

- **The configured success message is what the operator reads**: the renderer threads `onSuccess.toast` to the island as `successToast`, and the `resetPassword` branch paints it into `[data-success]`.
- **Two sets, not one.** The public carve-out and the signed-in redirect are **different sets**: `/_admin/login` and `/_admin/forgot-password` redirect a signed-in admin, `/_admin/reset-password` does not, because the redirect would discard the token.
- **Exact-match, never prefix**, held by `ADMIN-DASHBOARD-PASSWORD-RESET-002`.
- **The missing-SMTP state prunes the link** as well as the forms (`-008`).
- **`stripAuthActionsIfUnconfigured` is shallow.** It drops TOP-LEVEL auth-action components when the app declares no `auth:` key — and the embedded dashboard config declares none. Both forms are therefore nested `container → card → form`, exactly like the login page. Do not flatten that nesting.
- **No hardcoded password minimum in the copy.** The minimum comes from `resolvePasswordPolicy` (default 8, operator-overridable), and the page states the app's own (`-011`).
- **Mailpit is auto-wired** by the E2E server fixture, so the specs need no opt-in; the SMTP-absent case is forced with `env: { SMTP_HOST: '' }`, which is falsy for `isEmailConfigured()`.
- **`BASE_URL` is the sole source of the emailed origin.** Better Auth builds the reset URL from `BASE_URL || http://localhost:${PORT}`, resolved when the auth instance is constructed, so a deployment always sets it (see `docs/architecture/patterns/per-app-security-baseline.md`).
- **Specs that follow an emailed link pin a fixed port + matching `BASE_URL`.** The E2E fixture spawns with `PORT: '0'` (Bun assigns the real port later, after the auth instance is built), so an unpinned server emails `http://localhost:0`. `password-reset.spec.ts` uses a `boundOrigin(port)` helper with a distinct port per spec.
