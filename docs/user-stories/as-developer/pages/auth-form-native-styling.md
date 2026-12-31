# Auth Form Native Styling and Localization

> **Feature Area**: Pages - Authentication Form Native Styling and Localization
> **E2E Specs**: `specs/pages/auth-form-native-styling.spec.ts`
> **Pattern**: [`docs/architecture/patterns/auth-form-native-styling.md`](../../../architecture/patterns/auth-form-native-styling.md)

---

## Overview

Embedded authentication forms (`{ type: 'form', action: { type: 'auth', method: 'login' | 'signup' | 'resetPassword' | 'setNewPassword', strategy: 'email' } }`) render through the **same shared form-layout design contract** as every other Sovrium form, and are fully configurable + localizable from config. No app should ever inject scoped CSS, fake labels with a `::before` trick, or run a `MutationObserver` to make its login form look designed or speak the right language.

Three optional, additive `AuthActionSchema` fields drive configurability:

- `submitLabel?: string` — overrides the submit-button text; defaults to the localized built-in label for the `method`. Supports `$t:key`.
- `pendingLabel?: string` — overrides the in-flight (pending) submit-button text shown while the request runs; defaults to the localized built-in pending label for the `method` (never a hardcoded `Loading...`). Threaded to the shared auth-form island exactly like `submitLabel`. Supports `$t:key`.
- `fields?: { name: string; label?: string; placeholder?: string }[]` — per-field label/placeholder overrides, targeting a field by `name`. Supports `$t:key`.

Built-in strings (Email / Password / the per-method submit + pending labels) localize through the page `meta.lang` + the app-level `languages` centralized translations, resolved server-side with English literals as the final fallback.

The auth form also inherits two design-system-wide guarantees from the shared contract, both asserted here:

- **Result banner** — a failed/succeeded submit paints the form-level result slot (`[data-error]`) as a real, visible banner (rounded/padded chrome + the theme error/success tone via `--sv-error-*` / `--sv-success-*`), announced via `role="alert"` (error) / `role="status"` (success). The empty pre-submit state is `hidden` in both the SSR skeleton and the island (byte-identical hydration, no phantom gap).
- **Pointer cursor** — enabled `button:not(:disabled)` and `a[href]` resolve `cursor: pointer` (set at the CSS base layer, because Tailwind v4 does not); disabled buttons keep `cursor-not-allowed`.

---

## US-PAGES-AUTH-FORM-NATIVE-STYLING: Native, configurable, localized auth forms

**As a** developer,
**I want to** have embedded auth forms render through the shared form-layout contract with a configurable submit label and configurable, localizable field labels/placeholders,
**so that** my login/signup pages look designed and speak the right language without any per-app CSS injection, `::before` label hacks, or MutationObserver scripts.

### Configuration

```yaml
languages:
  default: fr
  supported:
    - { code: fr, locale: fr-FR, label: Français }
  translations:
    fr:
      auth.email.label: Adresse e-mail
      auth.password.label: Mot de passe
      auth.submit: Se connecter
pages:
  - name: connexion
    path: /connexion
    meta:
      lang: fr
      title: Connexion
      description: Connectez-vous à votre compte
    components:
      - type: form
        props:
          id: login-form
        action:
          type: auth
          method: login
          strategy: email
          submitLabel: $t:auth.submit
          fields:
            - { name: email, label: $t:auth.email.label, placeholder: vous@example.com }
            - { name: password, label: $t:auth.password.label }
```

### Behavior

- The `<form>` is laid out by the shared form-layout contract
  (`src/presentation/design/form-layout-classes.ts`) — the same contract CRUD forms and standalone
  `app.forms[]` forms use. As rendered, that means: stacked fields sit **14px** apart, a field's
  label sits **4px** above its control so the pair reads as one unit, and the label sits on the same
  type rung as the control it introduces (shadcn/ui's `Label` and `Input` both draw at `text-sm`),
  so it never out-ranks the value. No app-side `<style>` block is needed to get any of it.
  - The current class values live in the contract module; this story states the rendered intent,
    which is what the acceptance criterion asserts. The literals are pinned once, in
    `form-layout-classes.test.ts`.
- A configured `submitLabel` overrides the built-in submit-button text.
- Configured `fields[]` entries override the visible label and input placeholder per field.
- When `submitLabel` / field labels reference `$t:key`, they resolve server-side from the app-level
  centralized translations (per the page `meta.lang`), with English literal fallback.
- A fully native, localized auth form emits **no app-injected `[data-field]` CSS rule and no
  `MutationObserver`** .
- A checkbox or radio inside the form keeps its intrinsic size: the bare-element control rule that
  gives a text field its full-width box applies to text-like controls only, so "Trust this device"
  and "I have saved these codes" sit beside their labels without an app-side override.
- The author's `props.className` reaches the live form as well as its first paint, so a class that
  styles the form does not disappear the moment the page scripts take over.
- A sign-in form can say what to do after a refused password, in two lines. The second line and the
  reset link depend on whether the instance can send mail, which the server knows and the config
  does not:

```yaml
type: form
action:
  type: auth
  method: login
  strategy: email
  credentialError:
    title: Email or password didn’t match.
    description: Check both, or reset your password.
    descriptionWithoutMail: Check both, or ask an administrator to reset your password.
    recovery:
      label: Reset password
      href: /forgot-password
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                    | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-AUTH-NATIVE-001                | Auth form renders through the shared form-layout contract (measured `<form>` + field rhythm, label and control on one type rung)                                                                             | ✅     |
| APP-PAGES-AUTH-NATIVE-002                | Action `submitLabel` overrides the built-in submit-button text                                                                                                                                               | ✅     |
| APP-PAGES-AUTH-NATIVE-003                | Action `fields[]` override the built-in field labels and placeholders                                                                                                                                        | ✅     |
| APP-PAGES-AUTH-NATIVE-004                | Built-in strings localize through page `meta.lang` + app `languages`                                                                                                                                         | ✅     |
| APP-PAGES-AUTH-NATIVE-005                | A styled localized auth form needs no `[data-field]` CSS injection or MutationObserver                                                                                                                       | ✅     |
| APP-PAGES-AUTH-NATIVE-006                | Enabled buttons and `a[href]` links resolve `cursor: pointer` (base layer); disabled buttons keep `cursor: not-allowed`                                                                                      | ✅     |
| APP-PAGES-AUTH-NATIVE-007                | Action `pendingLabel` drives the in-flight submit-button text, threaded to the island like `submitLabel` (never a hardcoded `Loading...`)                                                                    | ✅     |
| APP-PAGES-AUTH-NATIVE-008                | Action `submitVariant` paints the auth submit in the button vocabulary's own words (`secondary` reads exactly as a `secondary` button), and omitting it keeps the primary fill                               | ✅     |
| APP-PAGES-AUTH-NATIVE-009                | A checkbox in an auth form ("Trust this device", "I have saved these codes") keeps its own size beside its label instead of stretching to the width of the form                                              | ✅     |
| APP-PAGES-AUTH-NATIVE-010                | A `props.className` on an auth form stays on the form the reader uses once the page scripts have run, not only on the form drawn before them                                                                 | ✅     |
| APP-PAGES-AUTH-NATIVE-REGRESSION         | Full native-styling + configurability + localization workflow                                                                                                                                                | ✅     |
| APP-PAGES-AUTH-NATIVE-REGRESSION-2       | A sign-in page weighs its alternative submit below its main one                                                                                                                                              | ⏳     |
| APP-PAGES-AUTH-NATIVE-REGRESSION-3       | An auth form keeps its checkboxes at their own size and its author's classes once its scripts run                                                                                                            | ✅     |
| APP-PAGES-AUTH-NATIVE-011                | While a sign-in is on its way, the submit is disabled, marked busy, and draws a spinner beside its in-flight word ("Signing in…", one ellipsis character), and a second press or Enter sends nothing more    | ✅     |
| APP-PAGES-AUTH-NATIVE-012                | A refused sign-in gives the submit back with its own label, shows the error, puts focus back on the submit, and only then shows the `onError` toast                                                          | ✅     |
| APP-PAGES-AUTH-NATIVE-013                | A sign-in form declaring `credentialError` answers a refused password with its title and next step: with outgoing mail, the description and the reset link; without it, `descriptionWithoutMail` and no link | ✅     |
| APP-PAGES-AUTH-NATIVE-PENDING-REGRESSION | A reader signs in on a slow connection, presses twice, mistypes once                                                                                                                                         | [ ]    |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action.ts` (`AuthActionSchema` — `submitLabel`, `pendingLabel`, `fields`)
- **Renderer / island**: `src/presentation/render/elements/auth-form-renderer.tsx`, `src/presentation/islands/auth-form/auth-form-island.tsx`, `auth-form-fields.tsx`
- **Form-layout contract**: `src/presentation/design/form-layout-classes.ts` (form rhythm + `computeAuthFeedbackBannerClasses` / `AUTH_ERROR_BANNER_STYLE` / `AUTH_SUCCESS_BANNER_STYLE`)
- **Base-layer cursor rule**: `src/infrastructure/css/theme/theme-layer-generators.ts` (`generateBaseLayer` — `button:not(:disabled)` / `a[href]` → `cursor: pointer`)
- **Translation resolution**: `src/domain/models/app/languages/translation-resolver.ts`
- **E2E Spec**: `specs/pages/auth-form-native-styling.spec.ts`
