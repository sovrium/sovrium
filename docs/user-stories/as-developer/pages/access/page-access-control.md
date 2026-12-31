# Page Access Control

> **Feature Area**: Pages - Access Control
> **E2E Specs**: `specs/pages/access/page-access-control.spec.ts`

---

## Overview

Sovrium pages support declarative access control via the `access` property on page definitions. Pages can be public (accessible to everyone), require authentication, or require specific user roles. Access control integrates with the app's auth configuration and follows security best practices by returning 404 (not 403) for unauthorized access attempts to prevent information enumeration.

---

## US-PAGES-ACCESS-PAGE-ACCESS-CONTROL: Page Access Control

**As a** developer,
**I want to** declare per-page access policies (public, authenticated, role-gated),
**so that** I can serve public landing pages, protect sensitive content behind login, and restrict admin areas to authorized roles — without writing custom middleware.

### Configuration (illustrative)

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: admin
    - name: editor
    - name: member
pages:
  # Public — no access property (default)
  - name: home
    path: /
    meta:
      lang: en-US
      title: Home
      description: Home
    components:
      - type: text
        content: Welcome

  # Public — explicit access: all
  - name: about
    path: /about
    access: all
    meta:
      lang: en-US
      title: About
      description: About
    components:
      - type: text
        props:
          id: about-content
          body: About us

  # Authenticated — shorthand
  - name: dashboard
    path: /dashboard
    access: authenticated
    meta:
      lang: en-US
      title: Dashboard
      description: Dashboard
    components:
      - type: text
        content: Dashboard

  # Authenticated — extended form with redirectTo
  - name: settings
    path: /settings
    access:
      require: authenticated
      redirectTo: /login
    meta:
      lang: en-US
      title: Settings
      description: Settings
    components:
      - type: text
        content: Settings

  # Role-gated — single role
  - name: admin-panel
    path: /admin
    access:
      - admin
    meta:
      lang: en-US
      title: Admin
      description: Admin panel
    components:
      - type: text
        content: Admin Panel

  # Role-gated — multiple roles (OR logic)
  - name: content-editor
    path: /editor
    access:
      - admin
      - editor
    meta:
      lang: en-US
      title: Editor
      description: Content editor
    components:
      - type: text
        content: Content Editor
```

### `redirectTo` is for visitors who have not signed in (APP-PAGES-ACCESS-015)

`redirectTo` answers one question: "who are you?". A visitor with no session is sent there, with the page she wanted as `?redirect=`. A person who IS signed in but lacks the role has already answered it — sending her to sign in again is a loop, and it tells her the page exists. She gets `404`, exactly as for a page that does not exist (anti-enumeration), whatever `redirectTo` says. Decision: DEC-344.

### The not-found page is drawn for its reader (APP-PAGES-ACCESS-016)

An app's own not-found page (`path: /404`) answers every unknown address. It reads the request's session exactly as `/404` itself does, so `visibility.when` and `visibility.roles` resolve the same on `/no-such-page` as on `/404`: a signed-in member sees the way back to her space, an admin the blocks shown to admins. The answer stays a `404`. An anonymous visitor sees the page drawn for nobody.

### `redirectTo` follows the language the page is read in (APP-PAGES-ACCESS-017)

In an app with `languages`, a bare `redirectTo: /apps/sign-in` on a page read under `/fr/` sends the visitor to `/fr/apps/sign-in` when the sign-in page is published in French, and the `redirect` query keeps the `/fr` prefix, so she is not switched to English on the way to sign in. A `redirectTo` that names no page, or a page with no version in the request's language, is sent as written. `redirectTo` stays one path.

A `$t:` key is not accepted in `redirectTo`: `sovrium validate` refuses a `redirectTo` that does not start with `/`.

### The app's highest role counts as `admin`, on the page and on the forms it embeds (APP-PAGES-ACCESS-018)

An app that declares its own roles has one admin-equivalent role: the highest one, when its level reaches the built-in admin's 80. That role opens every door the built-in `admin` opens, an `access: [admin]` page included. A form placed on the page with `formRef` keeps its own gate, and that gate reads `admin` the same way: an entry naming `admin` admits the admin-equivalent role too. A lower custom role and a member get `404`, and a form whose list does not name `admin` does not admit an administrator.

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                    | Status |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-ACCESS-001                            | Pages without `access` property default to public access                                                                     | ✅     |
| APP-PAGES-ACCESS-002                            | Explicit `access: all` behaves identically to omitting                                                                       | ✅     |
| APP-PAGES-ACCESS-003                            | Public pages do not require authentication                                                                                   | ✅     |
| APP-PAGES-ACCESS-004                            | Public pages render correctly for anonymous visitors                                                                         | ✅     |
| APP-PAGES-ACCESS-005                            | `access: authenticated` requires user to be logged in                                                                        | ✅     |
| APP-PAGES-ACCESS-006                            | Unauthenticated users are redirected to configured `redirectTo` path                                                         | ✅     |
| APP-PAGES-ACCESS-007                            | Unauthorized access returns 404 (not 403)                                                                                    | ✅     |
| APP-PAGES-ACCESS-008                            | Extended form `{ require: authenticated, redirectTo }` works                                                                 | ✅     |
| APP-PAGES-ACCESS-009                            | Page with `access: authenticated` requires auth to be configured                                                             | ✅     |
| APP-PAGES-ACCESS-010                            | `access: [admin]` restricts page to users with admin role                                                                    | ✅     |
| APP-PAGES-ACCESS-011                            | Multiple roles use OR logic: any matching role grants access                                                                 | ✅     |
| APP-PAGES-ACCESS-012                            | Unknown roles in access array return validation error                                                                        | ✅     |
| APP-PAGES-ACCESS-013                            | Unauthorized users receive 404 (not 403)                                                                                     | ✅     |
| APP-PAGES-ACCESS-014                            | Role-based access requires auth to be configured in app schema                                                               | ✅     |
| APP-PAGES-ACCESS-015                            | `redirectTo` sends only an anonymous visitor to sign in; a signed-in person without the role gets 404, never the redirect    | ✅     |
| APP-PAGES-ACCESS-016                            | The not-found page answering an unknown address is drawn for the signed-in reader, as on `/404` itself, and stays a 404      | ✅     |
| APP-PAGES-ACCESS-017                            | `redirectTo` on a page read in French sends the visitor to the French sign-in page, keeping the French return address        | ✅     |
| APP-PAGES-ACCESS-018                            | An admin-only page embedding an admin-only form opens for the app's highest role, and stays 404 for a lower role or a member | ✅     |
| APP-PAGES-ACCESS-PAGE-ACCESS-CONTROL-REGRESSION | User can complete full page access control workflow                                                                          | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/access.ts` → `PageAccessSchema`

---

## Coverage Summary

| User Story                          | Title               | Spec Count | Status |
| ----------------------------------- | ------------------- | ---------- | ------ |
| US-PAGES-ACCESS-PAGE-ACCESS-CONTROL | Page Access Control | 18         | ✅     |
| **Total**                           |                     | **18**     |        |
