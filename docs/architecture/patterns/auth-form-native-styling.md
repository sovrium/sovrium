# Auth-Form Native Styling, Localization, and Login-Surface Pattern

## Overview

Embedded authentication forms — the `{ type: 'form', action: { type: 'auth', method: 'login' | 'signup' | 'resetPassword' | 'setNewPassword', strategy: 'email' } }` page component — **render through the same shared form-layout design contract as every other Sovrium form, and are fully configurable + localizable from config**. No business app should ever inject CSS, fake labels with a `::before` trick, or run a `MutationObserver` to make its login form look designed or speak the right language.

This pattern documents three related guarantees:

1. **Native styling** — auth forms paint the shared vertical rhythm + label typography by default (the same contract CRUD forms use).
2. **Localization + configurability** — the submit-button label and per-field labels/placeholders are configurable, and the built-in strings localize through the page `meta.lang` + app `languages`.
3. **Login-surface requirement** — an auth-enabled app must declare a login page; `/api/auth/*` alone does not give a UI user any way to authenticate.

## 1. Native styling: one form-layout contract for every form

The single source of truth for how every Sovrium form lays out its fields is `src/presentation/design/form-layout-classes.ts`:

| Helper                           | Class string                          | Applies to                                              |
| -------------------------------- | ------------------------------------- | ------------------------------------------------------- |
| `computeFormLayoutClasses()`     | `flex flex-col gap-3`                 | the `<form>` element (inter-field rhythm)               |
| `computeFormFieldClasses()`      | `flex flex-col gap-1.5`               | each field's label→control wrapper (intra-field rhythm) |
| `computeFormFieldLabelClasses()` | `text-foreground text-sm font-medium` | the field label `<span>`                                |
| `computeFormHelpTextClasses()`   | `text-foreground-muted text-xs`       | help/hint text                                          |

Native `<input>` / `<select>` / `<textarea>` controls are token-styled globally by the `input, select, textarea` rule emitted in `src/infrastructure/css/styles/component-layer-generators.ts`, and the submit button uses the generated `.btn .btn-primary` recipe from the same file. **Embedded auth forms consume exactly these** — the SSR skeleton (`auth-form-renderer.tsx`, `renderAuthFormField`) and the hydrated island (`auth-form-island.tsx` / `auth-form-fields.tsx`, `AuthFieldRow`) both apply the form-layout helpers and produce byte-identical markup, preserving the `[data-field]` wrapper, the `#<name>-error` inline-error slot, and the single `role="alert"` summary banner.

**Consequence for app authors:** an embedded auth form already looks designed with zero styling config. Reach for native primitives and token classNames (`bg-background`, `text-foreground`, `border-border`, `rounded-base`) to compose the surrounding page chrome; never add a `<style>` block, never hardcode hex, never target `[data-field]` with author CSS.

## 2. Localization + configurability

The `AuthActionSchema` (`src/domain/models/app/pages/components/action.ts`) exposes two **optional, additive** fields:

- **`submitLabel?: string`** — overrides the submit-button text. When omitted, the renderer falls back to the localized built-in label for the `method` (`Sign In` / `Sign Up` / `Send Reset Link` / `Set New Password`). Supports a `$t:key` translation reference.
- **`fields?: ReadonlyArray<{ name: string; label?: string; placeholder?: string }>`** — per-field label/placeholder overrides, targeting a rendered field by `name` (`email`, `password`, …). Fields not listed keep their localized built-in label. Both `label` and `placeholder` support `$t:key` references.

Built-in strings (`Email`, `Password`, the per-method submit label, the pending state, the error-summary heading) localize through `resolveTranslation` (`src/domain/models/app/languages/translation-resolver.ts`), threaded from the page `meta.lang` + the app-level `languages` centralized translations (see [i18n-centralized-translations.md](./i18n-centralized-translations.md)). Resolution happens server-side; the resolved strings are serialized into the island props so the hydrated form matches the SSR skeleton. English literals are the final fallback.

### Example — a French login form, zero CSS

```ts
// app-level
languages: {
  default: 'fr',
  supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }],
  translations: {
    fr: {
      'auth.email.label': 'Adresse e-mail',
      'auth.password.label': 'Mot de passe',
      'auth.submit': 'Se connecter',
    },
  },
}

// page
{
  name: 'connexion',
  path: '/connexion',
  meta: { lang: 'fr', title: 'Connexion', description: 'Connectez-vous à votre compte' },
  components: [
    {
      type: 'form',
      props: { id: 'login-form' },
      action: {
        type: 'auth',
        method: 'login',
        strategy: 'email',
        submitLabel: '$t:auth.submit',
        fields: [
          { name: 'email', label: '$t:auth.email.label', placeholder: 'vous@exemple.example' },
          { name: 'password', label: '$t:auth.password.label' },
        ],
      },
    },
  ],
}
```

This renders a fully styled, French login form with **no `<style>` block, no `::before` label trick, and no `MutationObserver`** — replacing the three hacks shown below, which an app had to stack before the form drew its own labels.

### Anti-pattern (do not do this)

```ts
// ❌ FORBIDDEN — injecting CSS + a MutationObserver to style/localize an auth form
const SIGN_IN_STYLES = `<style> .sovrium-signin form > [data-field] input { border: 1px solid #e6e3dc; ... } </style>`
// ❌ FORBIDDEN — faking French labels over hardcoded English with ::before
// ❌ FORBIDDEN — a MutationObserver injecting placeholders client-side
```

## 3. Login-surface requirement for auth-enabled apps

`/api/auth/*` is the Better Auth handler mount; it is **not** a UI. An auth-enabled app that declares no login page leaves a UI user with no way to authenticate (`/login`, `/sign-in` → 404). Every auth-enabled app must declare a login page that renders an embedded auth form (`method: 'login'`, `strategy: 'email'`), typically with an `onSuccess.navigate` to the post-login landing path.

The example in section 2 is a complete login page.

## `AUTH_ADMIN_ROLE` — seeding the bootstrap admin with the app's own role

`bootstrapAdmin()` (`src/application/use-cases/auth/bootstrap-admin.ts`) seeds a verified, loginable admin from `AUTH_ADMIN_EMAIL` + `AUTH_ADMIN_PASSWORD` (+ optional `AUTH_ADMIN_NAME`) on first boot, **only when the user table is empty**.

Without `AUTH_ADMIN_ROLE`, the seeded user gets the role `'admin'`. In an app with **custom roles** (for example `operator` / `client-owner`, or `engineer` / `customer-admin` / `customer-member`), `'admin'` is not one of the app's roles, so that user authenticates but is denied every access-gated page.

**Contract:** the bootstrap admin's role is read from the optional **`AUTH_ADMIN_ROLE`** environment variable, falling back to `'admin'` when unset. Operators set `AUTH_ADMIN_ROLE` to the app's highest-level role so the seeded admin can reach every gated page:

| Roles the app declares                          | Highest role (level) | `AUTH_ADMIN_ROLE` |
| ----------------------------------------------- | -------------------- | ----------------- |
| `operator`, `client-owner`                      | `operator` (80)      | `operator`        |
| `engineer`, `customer-admin`, `customer-member` | `engineer` (80)      | `engineer`        |
| the default roles                               | `admin`              | unset → `admin`   |

`AUTH_ADMIN_ROLE` lives in the app's gitignored `.env`, beside its config (documented in its `.env.example`). It is operator-controlled configuration, never a schema field.

## Implementation surfaces (reference)

| Concern                         | File                                                                              |
| ------------------------------- | --------------------------------------------------------------------------------- |
| Shared form-layout contract     | `src/presentation/design/form-layout-classes.ts`                                  |
| Auth-form SSR skeleton          | `src/presentation/render/elements/auth-form-renderer.tsx`                         |
| Auth-form island                | `src/presentation/islands/auth-form/auth-form-island.tsx`, `auth-form-fields.tsx` |
| Auth-form field/submit defaults | `src/presentation/design/auth-form-types.ts`                                      |
| `submitLabel` + `fields` schema | `src/domain/models/app/pages/components/action.ts` (`AuthActionSchema`)           |
| Translation resolution          | `src/domain/models/app/languages/translation-resolver.ts`                         |
| Bootstrap admin role            | `src/application/use-cases/auth/bootstrap-admin.ts`                               |

## Verifying the contract

- `specs/pages/auth-form-native-styling.spec.ts` — the auth-form native-styling + localization contract (shared layout classes, `submitLabel`, configured + localized `fields`, no `<style>` / `MutationObserver`).
- `specs/pages/auth-components.spec.ts` — the broader auth-component behavior (must stay green: the styling fix preserves `[data-field]`, `#<name>-error`, `role="alert"`).
