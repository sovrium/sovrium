# Auth Components

> **Feature Area**: Pages - Authentication Components
> **E2E Specs**: `specs/pages/auth-components.spec.ts`

---

## Overview

Sovrium pages can include authentication components that handle login, signup, OAuth social login, session-aware visibility, and password reset flows. These components are configured declaratively in the app schema using form components with `action.type: 'auth'` and visibility rules based on authentication state. The auth components integrate with Better Auth and require auth strategies to be configured in the app schema.

---

## US-PAGES-AUTH-COMPONENTS: Authentication Page Components

**As a** developer,
**I want to** add authentication UI components (login, signup, OAuth, session-aware visibility, password reset) to pages,
**so that** users can authenticate and access role/auth-gated content directly from declarative page configuration.

### Configuration

**Login form:**

```yaml
auth:
  strategies:
    - type: emailAndPassword
pages:
  - name: login
    path: /login
    meta:
      lang: en-US
      title: Login
      description: Sign in to your account
    components:
      - type: form
        props:
          id: login-form
        action:
          type: auth
          method: login
          strategy: email
          onSuccess:
            navigate: /dashboard
```

**Signup form:**

```yaml
auth:
  strategies:
    - type: emailAndPassword
pages:
  - name: signup
    path: /signup
    meta:
      lang: en-US
      title: Sign Up
      description: Create a new account
    components:
      - type: form
        props:
          id: signup-form
        action:
          type: auth
          method: signup
          strategy: email
          onSuccess:
            navigate: /welcome
```

**OAuth social login:**

```yaml
auth:
  strategies:
    - type: emailAndPassword
    - type: oauth
      providers:
        - google
pages:
  - name: login
    path: /login
    meta:
      lang: en-US
      title: Login
      description: Sign in to your account
    components:
      - type: form
        props:
          id: login-form
        action:
          type: auth
          method: login
          strategy: oauth
          provider: google
          onSuccess:
            navigate: /dashboard
```

An OAuth action renders **one control, and it is a button** — not a link, and
never one nested inside the other:

```html
<form id="login-form">
  <button
    type="submit"
    data-oauth-provider="google"
    class="…secondary button paint…"
  >
    Sign in with Google
  </button>
</form>
```

Three things follow from that, and each is an acceptance criterion rather than a
styling preference:

- **It is a button because an ACTION is what happens.** A link is the wrong element, even though an
  OAuth sign-in ends in a navigation. Better Auth starts a social sign-in at `POST /sign-in/social`,
  carrying `{ provider, callbackURL }`, and answers it with JSON. There is no URL for an `href` to
  carry and no JavaScript-disabled path to preserve, so the control activates a submission rather
  than following a destination. `getByRole('button')` resolving is the contract; the tag name is an
  implementation detail beneath it.
- **It is exactly one element.** A button inside a link (`<a href><button></button></a>`) nests
  interactive content inside an anchor, which is invalid HTML that browsers recover from
  inconsistently, leaving it to the parser which of the two received a click.
- **It is painted.** The control takes the shared **secondary** button recipe, so it reads as a peer
  of the submit button beside it rather than as the primary action — and never as unstyled
  underlined text, which is what an OAuth control carrying no class at all renders as.

`data-oauth-provider` carries the provider name as a stable, copy-independent
handle for scoping to one provider's control.

`onSuccess.navigate` is the post-sign-in destination. It is **not** markup on the
form: it is submitted as Better Auth's `callbackURL`, which is stored against the
OAuth state and redirected to once the provider comes back — the only carrier
that survives the round trip.

**Session-aware visibility:**

```yaml
auth:
  strategies:
    - type: emailAndPassword
pages:
  - name: home
    path: /
    meta:
      lang: en-US
      title: Home
      description: Home page
    components:
      - type: text
        props:
          id: public-content
          body: Welcome to the site
      - type: text
        props:
          id: private-content
          body: Your account details
        visibility:
          when: authenticated
      - type: text
        props:
          id: guest-banner
          body: Sign up to get started!
        visibility:
          when: unauthenticated
      - type: text
        props:
          id: admin-panel
          body: Admin controls
        visibility:
          roles:
            - admin
      # `visibility.condition` evaluates a field reference against a literal value
      # using `eq` or `neq`. Useful for plan-based or role-based gates. A yes/no
      # field (`$user.twoFactorEnabled`) compares with a boolean `value: true`.
      # See `src/domain/models/app/pages/components/visibility.ts` -> `VisibilitySchema.condition`.
      - type: text
        props:
          id: premium-content
          body: Premium-only resources
        visibility:
          when: authenticated
          condition:
            field: $user.plan
            operator: eq
            value: premium
```

**Password reset:**

```yaml
auth:
  strategies:
    - type: emailAndPassword
pages:
  - name: forgot-password
    path: /forgot-password
    meta:
      lang: en-US
      title: Forgot Password
      description: Reset your password
    components:
      - type: form
        props:
          id: reset-form
        action:
          type: auth
          method: resetPassword
          strategy: email
  - name: reset-password
    path: /reset-password
    meta:
      lang: en-US
      title: Reset Password
      description: Set a new password
    components:
      - type: form
        props:
          id: new-password-form
        action:
          type: auth
          method: setNewPassword
          strategy: email
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                          | Status |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-AUTH-001                      | `action type auth method login strategy email` renders login form                                                                                                                                                                                  | ✅     |
| APP-PAGES-AUTH-002                      | Login form validates email and password before submission                                                                                                                                                                                          | ✅     |
| APP-PAGES-AUTH-003                      | Invalid credentials display error message                                                                                                                                                                                                          | ✅     |
| APP-PAGES-AUTH-004                      | Successful login navigates to `onSuccess` navigate path and creates session in database                                                                                                                                                            | ✅     |
| APP-PAGES-AUTH-005                      | Login form requires auth strategies to include email                                                                                                                                                                                               | ✅     |
| APP-PAGES-AUTH-006                      | `action type auth method signup strategy email` renders signup form                                                                                                                                                                                | ✅     |
| APP-PAGES-AUTH-007                      | Signup form validates email and password before submission                                                                                                                                                                                         | ✅     |
| APP-PAGES-AUTH-008                      | Successful signup creates a new user account (verified in `auth.user` table) and redirects                                                                                                                                                         | ✅     |
| APP-PAGES-AUTH-009                      | Password requirements are validated on signup                                                                                                                                                                                                      | ✅     |
| APP-PAGES-AUTH-010                      | Signup form requires auth strategies to include email                                                                                                                                                                                              | ✅     |
| APP-PAGES-AUTH-011                      | OAuth control starts Better Auth social sign-in with a POST                                                                                                                                                                                        | ✅     |
| APP-PAGES-AUTH-012                      | `onSuccess` navigate rides the social sign-in as its `callbackURL`                                                                                                                                                                                 | ✅     |
| APP-PAGES-AUTH-013                      | OAuth login requires matching provider in auth strategies                                                                                                                                                                                          | ✅     |
| APP-PAGES-AUTH-014                      | `visibility.when: authenticated` shows component only to logged-in users                                                                                                                                                                           | ✅     |
| APP-PAGES-AUTH-015                      | `visibility.when: unauthenticated` shows component only to guests                                                                                                                                                                                  | ✅     |
| APP-PAGES-AUTH-016                      | `roles: [admin]` restricts visibility to admin role                                                                                                                                                                                                | ✅     |
| APP-PAGES-AUTH-017                      | Multiple roles use OR logic for visibility                                                                                                                                                                                                         | ✅     |
| APP-PAGES-AUTH-018                      | `when` and `roles` combine with AND logic                                                                                                                                                                                                          | ✅     |
| APP-PAGES-AUTH-019                      | `method: resetPassword` renders password reset request form                                                                                                                                                                                        | ✅     |
| APP-PAGES-AUTH-020                      | Submitting the form sends a password reset email and creates verification record in database                                                                                                                                                       | ✅     |
| APP-PAGES-AUTH-021                      | Password reset validates token, allows setting new password, and persists change in database                                                                                                                                                       | ✅     |
| APP-PAGES-AUTH-022                      | `action type auth method logout` signs the session out (and gates protected pages afterward)                                                                                                                                                       | ✅     |
| APP-PAGES-AUTH-023                      | OAuth sign-in renders one painted button, never a nested control                                                                                                                                                                                   | ✅     |
| APP-PAGES-AUTH-024                      | Content limited by `visibility.roles` is left out of the page served to a member or a visitor                                                                                                                                                      | ✅     |
| APP-PAGES-AUTH-025                      | Content limited by `visibility.roles` is served to a reader holding the named role                                                                                                                                                                 | ✅     |
| APP-PAGES-AUTH-026                      | Content limited by `visibility.when` is left out of the page when the session state differs                                                                                                                                                        | ✅     |
| APP-PAGES-AUTH-027                      | A `group:<name>` entry in `visibility.roles` admits every member of that group                                                                                                                                                                     | ✅     |
| APP-PAGES-AUTH-028                      | The app top role passes an `admin`-only `visibility.roles` gate                                                                                                                                                                                    | ✅     |
| APP-PAGES-AUTH-029                      | A magic-link sign-in form asks for an email only and mails the sign-in link                                                                                                                                                                        | ✅     |
| APP-PAGES-AUTH-030                      | An email-and-password sign-in form keeps its email and password fields                                                                                                                                                                             | ✅     |
| APP-PAGES-AUTH-031                      | On an app offering both, each sign-in form follows the strategy it declares                                                                                                                                                                        | ✅     |
| APP-PAGES-AUTH-032                      | A form whose auth action is `logout` renders only its submit button, with no email or password inputs, and submitting it signs the session out                                                                                                     | ✅     |
| APP-PAGES-AUTH-033                      | A sign-in submitted before the page scripts have run never puts the email or the password in the address, because the form is a POST form whose submit stays disabled until the scripts have wired it. The reader signs in as usual once they have | ✅     |
| APP-PAGES-AUTH-034                      | A social sign-in pressed before the page scripts have run is a POST form whose button stays disabled until the scripts have wired it, so nothing submits by GET, and the button can be pressed once they have                                      | ✅     |
| APP-PAGES-AUTH-035                      | A `visibility.condition` with a boolean `value` keeps a component for exactly the readers whose yes/no session field equals it (`$user.twoFactorEnabled`), and a string `'true'` matches no one                                                    | ✅     |
| APP-PAGES-AUTH-VISIBILITY-REGRESSION    | Gated content reaches exactly the readers it names and no one else                                                                                                                                                                                 | [ ]    |
| APP-PAGES-AUTH-MAGIC-LINK-REGRESSION    | A reader signs in by magic link from a form that never asks for a password                                                                                                                                                                         | [ ]    |
| APP-PAGES-AUTH-COMPONENTS-REGRESSION    | User can complete full auth-components workflow                                                                                                                                                                                                    | ✅     |
| APP-PAGES-AUTH-COMPONENTS-REGRESSION-2  | A sign-in submitted before its scripts run leaks no password and works once they run                                                                                                                                                               | ✅     |
| APP-PAGES-AUTH-COMPONENTS-REGRESSION-3  | A social sign-in pressed before its scripts run waits, and can be pressed once they run                                                                                                                                                            | [ ]    |
| APP-PAGES-AUTH-LOGOUT-REGRESSION        | Logout button ends the session and gates protected pages                                                                                                                                                                                           | [ ]    |
| APP-PAGES-AUTH-LOGOUT-FORM-REGRESSION   | A logout form is a lone button that ends the session                                                                                                                                                                                               | [ ]    |
| APP-PAGES-AUTH-COMPONENTS-REGRESSION-4  | A security card shows each reader the half that matches her two-step state                                                                                                                                                                         | ✅     |
| APP-PAGES-AUTH-036                      | A sign-in form at rest carries no `role="alert"` region and no error summary sentence, in the server markup or once mounted                                                                                                                        | ✅     |
| APP-PAGES-AUTH-037                      | A refused sign-in inserts exactly one error summary listing each invalid field, and a second refusal still leaves exactly one, listing the fields still invalid                                                                                    | ✅     |
| APP-PAGES-AUTH-ERROR-SUMMARY-REGRESSION | The sign-in error summary appears with the errors and not before                                                                                                                                                                                   | [ ]    |
| APP-PAGES-AUTH-038                      | A sign-up form’s password field shows the app’s password rule under it, linked as the field’s description and present in the served page ("At least 12 characters" for `minPasswordLength: 12`), while the sign-in password field shows none       | ✅     |
| APP-PAGES-AUTH-039                      | A set-new-password form on a French page shows the rule in French, « Au moins 8 caractères », for the default minimum of 8                                                                                                                         | ✅     |
| APP-PAGES-AUTH-040                      | On an app that serves a password-reset request page, an email sign-in form draws "Forgot your password?" at the end of its Password label row, above the password input, linking to that page; on an app that serves none it draws no such link    | ✅     |
| APP-PAGES-AUTH-041                      | A social sign-in button is drawn with the outline button recipe, the way shadcn/ui's login-03 draws Login with a provider, not with the secondary recipe                                                                                           | ✅     |

### The way back in sits beside the password (`APP-PAGES-AUTH-040`)

A reader who cannot remember her password looks for help where she is stuck: on the Password field. So, as shadcn/ui's `login-03` block draws it, an email sign-in form puts "Forgot your password?" at the end of its Password label row — on the label's line, to its right, above the input — rather than leaving the page to place a link somewhere below the form. There is nothing to configure: the form draws the link when the app serves a page holding a password-reset request form (an `auth` form with `method: resetPassword`, the same fact `requires: ['auth.passwordReset']` reads), and links it to that page. On an app that serves no such page the label row holds the label alone, because a link to a page that does not exist is a dead end.

### A sign-in form never submits by GET (`APP-PAGES-AUTH-033`)

The server draws an auth form's markup first, and the page scripts take it over. Until they have, the form is a plain `POST` form whose submit is disabled, so what the reader typed is never written into an address. There is no native fallback: the sign-in endpoints speak JSON, so the honest state before the scripts run is "not ready yet".

The social sign-in form follows the same rule (`APP-PAGES-AUTH-034`, DEC-228 point 10): a form the engine draws is a `POST` form, and its button, which only the island can make start a sign-in, waits disabled for it.

### The password rule under a new password (`APP-PAGES-AUTH-038`, `-039`)

A reader choosing a password reads the minimum before she types. Every password field that SETS a password — the one the browser is told is a `new-password`: sign-up, setting a new password from a reset link, accepting an invitation — shows the app's rule as its description, "At least 8 characters" by default and the configured `minPasswordLength` otherwise. The sentence is composed by the server in the page language and handed to the form as text, so it is in the served page and costs the form's script nothing. The sign-in field, and the password that confirms a two-step change, ask for the password the reader already has and show no rule. The same rule appears under an endpoint form's `new-password` field (`APP-PAGES-FORM-ENDPOINT-038`).

### Gated content is left out of the page, not hidden (`APP-PAGES-AUTH-024` … `-028`)

`visibility.when` and `visibility.roles` are access controls: a reader they exclude does not receive the gated content at all, in the HTML, in the island props or in anything that fetches the page. `visibility.capability` and `visibility.condition` follow the same rule.

The contract, per reader:

- **Excluded** — a reader the gate does not name receives neither the element nor its text anywhere
  in the response body. The assertion is made on the raw HTML, never on a locator: a hidden element
  and an absent one both satisfy `toBeHidden()`.
- **Depth does not matter** — a gated block nested inside a layout container is left out exactly as
  a top-level one is.
- **Served** — a reader the gate names still receives the block (`-025`), so an implementation that
  drops every gated block cannot pass.
- **Groups** — an entry written `group:<name>` matches every member of that group, the same
  reference syntax page `access` and table permissions already use. A bare role name keeps matching
  the reader's role.
- **The top role** — the role an app treats as unrestricted (the built-in `admin`, or the
  highest-level role an app declares) passes a gate that names `admin`, exactly as it passes
  `access: [admin]` on a page. A gate naming any other role is matched by name only; no level
  inheritance is implied.
- The gate is judged on every component, nested in a container or at the top level of the page, and
  an excluded component is absent from the page source rather than hidden by CSS.
- An entry `group:<name>` is compared with the reader's groups, never with her role name.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: engineer
      level: 90
  groups:
    - name: communications
pages:
  - name: home
    path: /
    components:
      - type: text
        content: Salary review calendar
        visibility:
          roles: [admin] # left out for members and visitors
      - type: text
        content: Press embargo until launch day
        visibility:
          roles: ['group:communications'] # members of the group only
      - type: text
        content: Your leave balance
        visibility:
          when: authenticated # left out for visitors
```

### Magic-link sign-in form (`APP-PAGES-AUTH-029` … `-031`)

A sign-in form declaring `strategy: magicLink` asks for what that strategy needs — an email address
— and nothing else. The contract:

- **Magic link** — exactly one input, of type email; no password input in the served HTML nor after
  the form hydrates. Submitting it sends the sign-in link to that address (`-029`).
- **Email and password** — the email and password pair (`-030`).
- **Both strategies declared** — the strategy is read from the form, never inferred from the app:
  one page can carry a magic-link form and a password form side by side, each with its own fields
  (`-031`).

A form declaring its own `fields` keeps them; the rule governs only the default
field set.

```yaml
auth:
  strategies:
    - type: magicLink
pages:
  - name: sign-in
    path: /sign-in
    components:
      - type: form
        props:
          id: magic-link-form
        action:
          type: auth
          method: login
          strategy: magicLink
```

### Logout Button Contract

A button with `action: { type: 'auth', method: 'logout' }` ends the session when clicked:

```yaml
pages:
  - name: home
    path: /home
    components:
      - type: button
        content: Log Out
        action:
          type: auth
          method: logout
          # optional: navigate after sign-out
          onSuccess:
            navigate: /login
```

On click, a logout button calls Better Auth sign-out (`authClient.signOut()` — the same client the
island already imports) and, when the action declares `onSuccess.navigate`, navigates there
afterward. After sign-out, the auth session endpoint returns no session and `access:
'authenticated'` pages gate the (now-anonymous) visitor.

### OAuth sign-in and its post-login destination (`APP-PAGES-AUTH-011`, `-012`)

Better Auth starts a social sign-in at `POST /sign-in/social`, carrying `{ provider, callbackURL }`
in the body.

The control activates Better Auth's social sign-in through the client the auth island already
imports (`authClient.signIn.social`), passing `callbackURL` — so the destination rides the request
rather than the markup. Three consequences:

- **The control is a button, not a link.** `POST /sign-in/social` answers with JSON (`{ url,
redirect }`) plus a `Location` header, and a browser does not follow a `Location` on a 200. So
  there is no href that works and no JavaScript-disabled path that a link would have preserved.
- **The destination is not markup on the form.** It has to survive a round trip to the provider, and
  markup on a form nobody submits cannot. `callbackURL` is stored server-side against the OAuth
  state and honoured on callback.
- **`onSuccess` is valid on an OAuth action**, as on every other sign-in path. `provider` names the
  provider and must match one the app declares, whose client id and secret come from the
  environment.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action.ts` → `AuthActionSchema` (`method: 'logout'`)
- **Renderer (OAuth control)**: `src/presentation/render/elements/auth-form-renderer.tsx` → `renderOAuthForm`
- **Social sign-in client call**: `authClient.signIn.social({ provider, callbackURL })` — `src/presentation/islands/runtime/auth-client.ts`
- **Schema**: `src/domain/models/app/pages/components/visibility.ts` → `VisibilitySchema`
- **Default auth fields (magic link)**: `src/presentation/design/auth-form-types.ts` → `defaultAuthFields`; submit path `src/presentation/islands/auth-form/auth-form-submit.ts` → `handleMagicLinkRequest` (`POST /api/auth/sign-in/magic-link`)
- **Visibility filter (gated-content exclusion)**: `src/presentation/render/resolve/visibility-filter.ts` → `applyVisibilityToComponents`, `isRoleVisible`
- **E2E Spec (gated-content exclusion)**: `specs/pages/auth-components.spec.ts` → `APP-PAGES-AUTH-024` … `-028`
- **E2E Spec (magic-link form)**: `specs/pages/auth-components.spec.ts` → `APP-PAGES-AUTH-029` … `-031`
- **Logout, client**: `src/presentation/islands/auth-form/auth-form-submit.ts` → `executeAuthMethod`
- **Logout, renderer**: `src/presentation/render/elements/button-renderer.tsx` → `renderButton`
- **Better Auth client (sign-out)**: `authClient.signOut()`
