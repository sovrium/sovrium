# Internationalization (i18n): Centralized Translations Pattern

## Overview

Sovrium uses a **pure centralized i18n approach** with all translations defined in `languages.translations`. This provides better reusability, maintainability, and translator workflow by maintaining a single source of truth for all translations.

## The Centralized Pattern

### How It Works

**✅ The ONLY supported pattern (per-component i18n deprecated)**

```json
{
  "languages": {
    "translations": {
      "en-US": {
        "common.save": "Save",
        "common.cancel": "Cancel",
        "nav.home": "Home",
        "homepage.hero.title": "Welcome to Sovrium"
      },
      "fr-FR": {
        "common.save": "Enregistrer",
        "common.cancel": "Annuler",
        "nav.home": "Accueil",
        "homepage.hero.title": "Bienvenue sur Sovrium"
      }
    }
  },
  "pages": [
    {
      "sections": [
        { "type": "h1", "children": ["$t:homepage.hero.title"] },
        { "type": "button", "children": ["$t:common.save"] }
      ]
    }
  ]
}
```

**Benefits:**

- ✅ **Single source of truth** - All translations in one place
- ✅ **Reusability** - `$t:common.save` used everywhere
- ✅ **Translator-friendly** - Export one file, translate, import back
- ✅ **Organized namespaces** - `common.*`, `nav.*`, `homepage.*`
- ✅ **Easy auditing** - Find missing/unused translations instantly
- ✅ **Industry standard** - Same pattern as major i18n libraries

**Use cases:**

- Common UI strings (Save, Cancel, Submit, etc.)
- Navigation items
- Page content (all content, including context-specific variations)
- Error messages
- Form labels
- All text content in the application

**For context-specific variations**, use more specific translation keys:

- ❌ Bad: `common.submit` with per-component override for "Submit Payment"
- ✅ Good: Create `payment.submit` key with value "Submit Payment"

## Namespace Organization

Use flat keys with dot notation to organize translations by feature:

### Recommended Namespaces

| Namespace   | Purpose                                                     | Examples                                                         |
| ----------- | ----------------------------------------------------------- | ---------------------------------------------------------------- |
| `common.*`  | Reusable UI strings across entire app                       | `common.save`, `common.cancel`, `common.delete`                  |
| `nav.*`     | Navigation menu items                                       | `nav.home`, `nav.about`, `nav.contact`                           |
| `[page].*`  | Page-specific content                                       | `homepage.hero.title`, `about.mission`, `contact.email.label`    |
| `errors.*`  | Error messages                                              | `errors.404`, `errors.500`, `errors.generic`                     |
| `forms.*`   | Form labels, placeholders, validation                       | `forms.email.label`, `forms.password.placeholder`                |
| `auth.*`    | Authentication flows                                        | `auth.login.title`, `auth.signup.cta`                            |
| `sovrium.*` | **Reserved** — overrides of the engine's own interface text | `sovrium.form.submit`, `sovrium.datatable.newRecord` — see below |

### Naming Conventions

**✅ Good (Semantic):**

```json
{
  "common.save": "Save",
  "homepage.hero.cta": "Get Started",
  "nav.about": "About Us"
}
```

**❌ Bad (Positional/Technical):**

```json
{
  "button1": "Save",
  "section1.text1": "Get Started",
  "link_2": "About Us"
}
```

**Key Principles:**

- Use **semantic names** that describe _what_, not _where_
- Include **feature context** (homepage, auth, nav)
- Avoid **component types** in keys (button, div, span)
- Avoid **positional names** (button1, text2)

## Engine Interface Strings: the Reserved `sovrium.` Prefix

The engine draws words of its own on an author's page — a data grid's toolbar and
pager, a form's default submit, the comment composer, the confirm gate, the record
drawer. Their built-in text, in every supported language, is the catalogue in
`src/domain/models/app/languages/interpreter-ui-strings.ts`, and an author may
override any entry from the SAME `languages.translations` dictionaries — but only
under the reserved prefix (DEC-232, `docs/user-stories/decisions.md`):

```json
{
  "languages": {
    "translations": {
      "en-US": {
        "form.submit": "Start your free trial",
        "sovrium.form.submit": "Send"
      }
    }
  }
}
```

- `sovrium.form.submit` renames the engine's default submit button.
- `form.submit` is the author's OWN key, used by their own `$t:form.submit`. It never
  renames engine chrome — which is why the two can coexist. Before the prefix, one
  shared namespace meant a key an author picked for their own copy silently renamed
  the engine's button of the same name, on every page.

**Rules** (`resolveInterpreterString` in `translation-resolver.ts`, `ENGINE_KEY_PREFIX`
in `interpreter-ui-strings.ts`):

| Situation                                                                       | What the engine reads                                                                                           |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `sovrium.<key>` written for the page's language                                 | That value — the author wins.                                                                                   |
| No override for the page's language                                             | The built-in string for that language, before any author string written for another language.                   |
| A bare `<key>` for one of the ten **legacy** keys, no `sovrium.<key>` beside it | The bare value, plus an `engine-key-unprefixed` notice (see below). `sovrium.<key>` wins when both are written. |
| A bare `<key>` for any other catalogue key                                      | Nothing — it is the author's own vocabulary. No notice.                                                         |

**The ten legacy keys** are the whole catalogue as of 0.29.1, the last release that read
engine keys bare: `datatable.newRecord`, `datatable.save`, `datatable.cancel`,
`confirmGate.confirm`, `confirmGate.cancel`, `confirmGate.message`, `recordDrawer.title`,
`recordDrawer.save`, `recordDrawer.close`, `recordDrawer.relatedCreateFailed`. The list is
`LEGACY_BARE_ENGINE_KEYS` and is closed: every key added after it is read under the prefix
only, because no released app can depend on its bare name.

**The notice, never a refusal.** A bare legacy key keeps the config valid (exit code 0).
`sovrium validate` prints one `engine-key-unprefixed: …` line on stderr ahead of the
verdict (in `notices` under `--json`), naming every occurrence and its prefixed spelling,
and the server prints it once at startup (`engine-key-prefix-validation.ts`). The token is
greppable so a CI log can be searched for it.

**Enforcement.** Runtime and validator only — there is no lint rule, because the subject is
an author's config, not repository code. The contract is pinned by
`translation-resolver.test.ts`, `engine-key-prefix-validation.test.ts` and
`specs/internationalization/interpreter-ui-strings.spec.ts`.

**Pitfalls:**

- ❌ Adding a new key to `LEGACY_BARE_ENGINE_KEYS` "for convenience" — it reopens the
  collision for that name in every app that uses it as its own vocabulary.
- ❌ Warning on a bare key that is NOT legacy — after the prefix it is the author's own
  key, and a notice there teaches readers to ignore notices.
- ❌ Documenting an engine override without the prefix in a fragment or article — the
  bare spelling works for ten keys only and is deprecated for those.

## Usage Examples

### Basic Translation Reference

```json
{
  "type": "button",
  "children": ["$t:common.save"]
}
```

**Renders:** "Save" (en-US), "Enregistrer" (fr-FR)

### Multiple Components Sharing Translation

```json
{
  "sections": [
    { "type": "button", "children": ["$t:common.save"] },
    { "type": "a", "children": ["$t:common.save"] },
    { "type": "span", "children": ["$t:common.save"] }
  ]
}
```

**Benefit:** Change translation once, updates everywhere.

### Context-Specific Variations

For context-specific text, use more specific translation keys instead of overrides:

```json
{
  "languages": {
    "translations": {
      "en-US": {
        "common.submit": "Submit",
        "payment.submit": "Submit Payment",
        "form.submit": "Submit Form"
      },
      "fr-FR": {
        "common.submit": "Soumettre",
        "payment.submit": "Soumettre Paiement",
        "form.submit": "Soumettre Formulaire"
      }
    }
  },
  "sections": [
    { "type": "button", "children": ["$t:common.submit"] },
    { "type": "button", "children": ["$t:payment.submit"] },
    { "type": "button", "children": ["$t:form.submit"] }
  ]
}
```

**Renders:**

- Button 1: "Submit" / "Soumettre"
- Button 2: "Submit Payment" / "Soumettre Paiement"
- Button 3: "Submit Form" / "Soumettre Formulaire"

**Benefits:**

- All translations in one place
- Easy to audit and update
- Translator sees all variations together
- No precedence rules to remember

### Fallback Behavior

```json
{
  "languages": {
    "default": "en-US",
    "fallback": "en-US",
    "translations": {
      "en-US": {
        "common.save": "Save",
        "common.cancel": "Cancel"
      },
      "fr-FR": {
        "common.save": "Enregistrer"
        // "common.cancel" missing - will fall back to English
      }
    }
  }
}
```

**Result:** French page shows "Enregistrer" (French) and "Cancel" (English fallback).

## Best Practices

### 1. Always Use Centralized Translations

Define ALL translations in `languages.translations`:

```json
{
  "languages": {
    "translations": {
      "en-US": {
        "common.save": "Save",
        "common.cancel": "Cancel",
        "nav.home": "Home",
        "payment.submit": "Submit Payment"
      }
    }
  }
}
```

Then reference with `$t:key` in ALL components - no exceptions.

### 2. Use Specific Keys for Context-Specific Text

Instead of generic keys with overrides, create specific keys:

- ✅ Good: `payment.submit`, `form.submit`, `order.submit`
- ❌ Bad: `common.submit` (reused with different meanings)

### 3. Organize by Feature, Not Component

✅ Good: `homepage.hero.title`, `about.team.subtitle`
❌ Bad: `h1.text1`, `div.content`

### 4. Keep Keys Consistent

Use a consistent prefix structure:

- `common.*` - Reusable
- `nav.*` - Navigation
- `[page].*` - Page-specific
- `errors.*` - Errors
- `forms.*` - Forms

### 5. Document Missing Translations

When a translation key is missing in a language, it falls back to the default language. This is intentional - you can:

- Deploy with partial translations
- Add translations incrementally
- See which keys need translation (audit centralized file)

### 6. Anti-pattern: a distinct page at bare `/{lang}` with `meta.lang`

Do **not** declare a separate page whose `path` is a bare language code (for
example `path: '/fr'`) and pin it with `meta.lang: 'fr-FR'` to "make a French
home page". The framework already derives a localized route for every supported
language from the **single** canonical page, served under a language-prefixed
URL with a trailing slash (`/fr/`). Each page is authored **once** with its
translation tokens (`$t:...`); the runtime resolves them per request based on the
URL prefix.

```jsonc
// ❌ Anti-pattern — two pages competing for the home route
"pages": [
  { "name": "home_english", "path": "/",   "meta": { "lang": "en-US" }, "components": [/* ... */] },
  { "name": "home_french",  "path": "/fr", "meta": { "lang": "fr-FR" }, "components": [/* ... */] }
]

// ✅ Canonical — one page; the framework serves it at "/" and "/fr/"
"pages": [
  { "name": "home", "path": "/", "components": [{ "component": "hero", "vars": { "title": "$t:hero.title" } }] }
]
```

To assert the localized variant in a test, navigate to the prefixed URL with its
trailing slash (`await page.goto('/fr/')`), not to a bare `/fr` page. Declaring a
bare `/{lang}` page shadows the framework's own prefixed route and produces
ambiguous routing.

## Translator Workflow

### Export Translations

```bash
# Extract translations for translators from your app configuration
# (translations are defined in the app's languages configuration)
```

### Translate

Translator receives `en-US.json`:

```json
{
  "common.save": "Save",
  "common.cancel": "Cancel",
  "homepage.hero.title": "Welcome to Sovrium"
}
```

Returns `fr-FR.json`:

```json
{
  "common.save": "Enregistrer",
  "common.cancel": "Annuler",
  "homepage.hero.title": "Bienvenue sur Sovrium"
}
```

### Import Translations

```bash
# Merge translations back into schema
# Update languages.translations["fr-FR"] with fr-FR.json
```

## Schema Structure

### Languages Configuration

```json
{
  "languages": {
    "default": "en-US",
    "fallback": "en-US",
    "detectBrowser": true,
    "supported": [
      { "code": "en-US", "label": "English", "direction": "ltr" },
      { "code": "fr-FR", "label": "Français", "direction": "ltr" }
    ],
    "translations": {
      "[language-code]": {
        "[key]": "[translation]"
      }
    }
  }
}
```

**Properties:**

- `translations`: Centralized translation dictionaries (flat keys with dot notation)
- `default`: Default language code (required)
- `fallback`: Fallback when translation missing (optional, defaults to `default`)
- `supported`: Array of supported languages (required)
- `detectBrowser`: Auto-detect browser language (optional, default: true)
- A reader's language choice is always remembered (in the browser, in the cookie the server reads and on a signed-in account); `persistSelection` is removed and refused at load (ADR-039 D2r)

### Translation Key Pattern

Keys must match: `^[a-zA-Z0-9._-]+$`

**Valid:**

- `common.save`
- `homepage.hero.title`
- `nav_home` (underscore allowed)
- `errors.404`

**Invalid:**

- `common save` (no spaces)
- `common:save` (no colons)
- `common/save` (no slashes)

## Related Documentation

- **Language Schema**: `src/domain/models/app/languages/index.ts`
- **Engine string catalogue + prefix**: `src/domain/models/app/languages/interpreter-ui-strings.ts`
- **Engine string resolution**: `src/domain/models/app/languages/translation-resolver.ts`
- **Legacy-key notice**: `src/domain/models/app/languages/engine-key-prefix-validation.ts`
- **Decision**: DEC-232 in `docs/user-stories/decisions.md`
- **Test Examples**: `specs/internationalization/` (`translation-system.spec.ts`, `interpreter-ui-strings.spec.ts`)

## Summary

✅ **Use centralized `$t:` references** for ALL translations (100%)
🌍 **Organize by feature** (common._, nav._, [page].\_)
📦 **Export/import** one file for translator workflow
🔍 **Audit easily** - all translations in one place
🎯 \*\*Context-specific text\*\* - Use specific keys, not overrides
🔒 **Engine text** - Override under `sovrium.<key>` only; bare keys are yours

This pattern aligns with industry standards (i18next, vue-i18n, react-intl, next-intl) and scales from small apps to large multi-language applications with thousands of translation keys.
