# Auth Components — The Password Reset Link

> **Feature Area**: Pages - Authentication Components (password reset)
> **Schema**: `src/domain/models/app/pages/components/action.ts` → `AuthActionSchema`
> **E2E Specs**: `specs/pages/auth-components/password-reset-link.spec.ts`

---

## Overview

A page form with `action: { type: auth, method: resetPassword }` asks for the reset email. The link in that email has to bring the reader back to the app, to the page holding its `setNewPassword` form, and never to the operator console's own reset page under `/_admin`. This story extends `US-PAGES-AUTH-COMPONENTS`.

---

## US-PAGES-AUTH-COMPONENTS-PASSWORD-RESET-LINK: Password reset link

**As a** developer,
**I want to** have the reset email a page form sends link to my app's own new-password page,
**so that** a reader who forgot a password comes back to my app, in its language and design, and returns to its sign-in page.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                       | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-AUTH-042                   | The reset link a page form sends opens the page holding the `setNewPassword` form, with its token                               | ✅     |
| APP-PAGES-AUTH-043                   | On an app with no `setNewPassword` page the reset link a page form sends lands on `/reset-password/new`, never the console page | ✅     |
| APP-PAGES-AUTH-044                   | A new password set on the page the reset link opens signs in, and the old one is refused                                        | ✅     |
| APP-PAGES-AUTH-048                   | Once a new password is set, a focused status message says so with a Sign in link, in the page language, at 320 pixels           | ✅     |
| APP-PAGES-AUTH-RESET-LINK-REGRESSION | A client resets her password from the portal and lands on the portal, not the console                                           | ✅     |

### Where the link lands

The server already knows every page of the app, so it knows which one holds a `setNewPassword` form: the reset request a page form sends names that page's path as its `redirectTo`, and the emailed link opens it with the token (`-042`). An app declaring no such page gets one documented address, `/reset-password/new`, the path the `block/auth-password-reset-new` block installs by default (`-043`). The password chosen there replaces the old one (`-044`).

The operator console keeps its own recovery flow: a request made from `/_admin/forgot-password` links to `/_admin/reset-password` (`ADMIN-DASHBOARD-PASSWORD-RESET-005`).

Out of scope: the console's recovery pages, the reset email template, and a configurable redirect key on the auth action.

### Implementation References

- **Submit path**: `src/presentation/islands/auth-form/auth-form-submit.ts` → `handleResetPasswordRequest`, `resetPasswordCallbackPath`
- **Mount base**: `src/presentation/islands/runtime/mount-base-path.ts` → `resolveMountBasePath`
- **The same fact for the request page**: `src/domain/models/app/pages/page-requires.ts` → `passwordResetRequestPath`; `src/presentation/render/page/page-access-gating.tsx`
- **Docs**: `src/domain/models/app/auth/auth-email-password.docs.md` (where the reset link lands)
