# Multi-Language Applications

> **Feature Area**: Internationalization (i18n)
> **Schema**: `src/domain/models/app/languages/`
> **E2E Specs**: `specs/app/languages/`

---

## Overview

Sovrium provides built-in internationalization support for multi-language applications. Languages can be configured with translations, default locale, fallback behavior, and locale detection strategies. Content can be localized using translation keys and the framework handles RTL layouts automatically.

---

## US-I18N-MULTI-LANGUAGE-APPS-001: Basic Language Configuration

**As a** developer,
**I want to** configure multiple languages for my application,
**so that** users can access content in their preferred language.

### Configuration

```yaml
languages:
  default: en
  supported:
    - code: en
      locale: en-US
      label: English
      direction: ltr
    - code: fr
      locale: fr-FR
      label: Français
      direction: ltr
    - code: ar
      locale: ar-SA
      label: العربية
      direction: rtl
```

### Acceptance Criteria

| Spec ID           | Criterion                                                                                                                                                                                                                 | Status |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-LANGUAGES-001 | App uses English as the only available language                                                                                                                                                                           | ✅     |
| APP-LANGUAGES-002 | User can switch between all supported languages                                                                                                                                                                           | ✅     |
| APP-LANGUAGES-003 | App displays English fallback text when translation missing                                                                                                                                                               | ✅     |
| APP-LANGUAGES-004 | App automatically detects browser's preferred language                                                                                                                                                                    | ✅     |
| APP-LANGUAGES-005 | App uses default language without auto-detection when disabled                                                                                                                                                            | ✅     |
| APP-LANGUAGES-006 | App remembers language choice in localStorage                                                                                                                                                                             | ✅     |
| APP-LANGUAGES-007 | App refuses `persistSelection` when the config is read, saying the reader's language choice is always remembered                                                                                                          | ✅     |
| APP-LANGUAGES-008 | App flips between LTR and RTL direction based on language                                                                                                                                                                 | ✅     |
| APP-LANGUAGES-009 | App displays all languages with native labels and flags                                                                                                                                                                   | ✅     |
| APP-LANGUAGES-010 | App provides seamless multi-language UX with auto-detection                                                                                                                                                               | ✅     |
| APP-LANGUAGES-055 | App persists the language choice where the SERVER can read it, so `/` answers **302** to that language's `/{lang}/` address                                                                                               | ✅     |
| APP-LANGUAGES-056 | App ranks a persisted preference above a pinned `meta.lang` (`/` redirects to the preference's address) and below an explicit `/{lang}/` URL, and the overruled preference survives                                       | ✅     |
| APP-LANGUAGES-057 | App resolves a MOUNTED surface from the persisted preference IN PLACE, clamped to the languages that surface itself declares                                                                                              | ✅     |
| APP-LANGUAGES-058 | A signed-in operator's saved language outranks the cookie (`/` redirects to the account's language, not the browser's), travels with the account, and still yields to a `/:lang/` prefix                                  | ✅     |
| APP-LANGUAGES-059 | App refuses a language it does not declare at the WRITE door with a **400**, so a value it can never honour is never stored, exported or restored, and `/` keeps answering 200                                            | ✅     |
| APP-LANGUAGES-060 | App serves the language saved on the account on the next page even when the browser keeps no cookie: `/` answers **302** to that language's address                                                                       | ✅     |
| APP-LANGUAGES-064 | Choosing a language on an unprefixed page recomposes the document server-side, so a string the client cannot repaint follows the choice too                                                                               | ✅     |
| APP-LANGUAGES-065 | A `/{lang}/` address outranks a remembered choice in the BROWSER as well as on the server, so a shared link renders the language it names                                                                                 | ✅     |
| APP-LANGUAGES-070 | A page that does not exist is answered in the signed-in account's saved language, not the browser's. It is still a **404**, never a redirect                                                                              | ✅     |
| APP-LANGUAGES-071 | An admin may save a language the mounted operator console declares even when the host app declares only English; a language neither declares is still refused with a **400**, and the host keeps serving its own language | ✅     |
| APP-LANGUAGES-100 | Choosing a language on an unprefixed page composes it in that language at the same address, its rendered Markdown included, and the next visit to that address opens in it                                                | ✅     |
| APP-LANGUAGES-095 | Signing out expires the remembered-language cookie (`sovrium_language`), so the next page served to that browser is in the default language rather than the language the previous person chose                            | ✅     |

### Why the persisted preference reaches the server (`-055` .. `-057`)

The choice of language is stored where the server can read it, in the
`sovrium_language` cookie, so the document the server sends is composed in that
language. Whatever the server resolves and the client cannot repaint depends on
it: a nav row's `label`, a `table` column's `label`, an `emptyMessage`, an
`aria-label`. That is why each of these criteria reads the **response itself**
rather than a locator.

Saving a language on an account also writes that browser's cookie (the console's
profile criterion `ADMIN-DASHBOARD-PROFILE-034`), so `-058` gives the browser a
cookie the first account never held (Español) and asserts `/es/`, then clears it
and asserts `/` answers 200 in the default language: a preference that followed
the wrong account fails both.

**The `/{lang}/` navigation branch is separate.** On a page whose address names
its language, `selectLanguage()` navigates to the sibling locale path
(`APP-LANGUAGES-028`); the reload that makes an **unprefixed** page re-render on
the server is reached only when the address names none. The URL prefix outranks
the preference (`APP-LANGUAGES-056`).

**No `AppSchema` option.** The choice is always remembered;
`languages.persistSelection` is refused when the config is read
(`APP-LANGUAGES-007`).

### `<html lang>` answers the declared locale, on every path

`<html lang>` answers `supported[].locale ?? code` on every path. The attribute
carries a BCP 47 tag, as an authored `meta.lang` and the sitemap's `hreflang` do,
and the URL keeps naming the short code: an address and an attribute may spell a
language differently; a document and its own sitemap entry may not. A supported
language declaring no `locale` answers its `code` (`APP-LANGUAGES-061`).

Page metadata reads an authored `meta.i18n` map by its key: a map keyed `fr` is
found when the active language is regional, and a page keyed by the full locale
keeps being read by that locale (`APP-LANGUAGES-063`).

### A remembered choice names an address; the public switcher reloads

**A remembered choice at `/` redirects (`APP-LANGUAGES-062`)**, as browser
detection does with `302 → /{lang}/`, so the reader lands on an address they can
share and bookmark. The redirect applies on every page route, whatever
`detectBrowser` says: that option governs detection alone. A **mounted** surface
registers no `/:lang/` route, so `/_admin` answers 200 in place from the same
stored preference (`APP-LANGUAGES-057`).

- **The target is the SHORT `code`** — `/fr/`, never `/fr-FR/`. `/{lang}/`
  routing validates its first segment against `supported[].code`; the locale
  governs `<html lang>` and never the path.
- **A preference naming the DEFAULT language does not redirect.** `/` already
  serves that document.

The account carries the preference on its own: with no cookie in the browser,
a signed-in reader's saved language still names the address (`APP-LANGUAGES-060`).

**Choosing a language on an unprefixed page recomposes the document
(`APP-LANGUAGES-064`)**, so what the server resolved (an island's label, a nav
row, an `aria-label`) follows the choice too. The operator console has no
switcher: its language is an account setting on `/_admin/profile`.

**A `/{lang}/` URL outranks a remembered choice in the browser too
(`APP-LANGUAGES-065`)**, as it does on the server (`-056`): a shared `/en/` link
reads English for a reader who once picked French.

### Every date the pages render follows `<html lang>`

**The page language decides how a date is written — which language names the
month, and in which order day, month and year come.** Every date a page
formats reads it from `<html lang>`: a grid cell, whatever path rendered it
(a field's own cell, an authored column format, an auto-generated column, a
`date` field, a date-valued formula), a kanban footer chip and a timeline
axis. Nothing formats a date in the platform's own default or in the READER'S
browser language while the page declares one.

**The lever is `languages.supported[].locale`; there is no second option.**
The declared locale is already what `<html lang>` answers on every path (see
"`<html lang>` answers the declared locale" above), so an app that wants its
months in English, day first, declares
`languages: { default: 'en', supported: [{ code: 'en', locale: 'en-GB', label: 'English' }] }`
and every page without an explicit `meta.lang` follows.
`APP-LANGUAGES-072` pins the lever end to end.

**Timezone is a separate concern.** Which calendar day an instant falls on is
decided by the operator's `SOVRIUM_TIMEZONE`, not by the language. These
criteria set no zone; the one place they touch it is to pin that a date-only
value (a `date` field) never moves to the day before for a reader west of
Greenwich.

**What stays outside the page's reach.** A browser's own date picker (the
native control of a date input) follows the browser's interface language on
most browsers whatever `lang` the input carries. Setting `lang` on it is
harmless, but no criterion promises what the picker shows.

### A `$t:` token resolves in a graph caption

**`APP-LANGUAGES-066`.** A graph's `columns[].label` is authored config —
required by the schema, and the group name the accessible twin reads — so a
`$t:` token written there resolves, as it does in `lanes.label`,
`lanes.stations.label` and a matrix cell's `flag.label`. A matrix's AXIS labels
come from node data, not from config.

### The account's language reaches the 404, and the console's languages the write door (`-070`, `-071`)

A path that matches no page answers its `404` in the account's saved language,
ahead of the browser's, as `/` does (`-058`, `-070`). It stays a `404` rather than
naming a `/{lang}/` address, because there is no page there to send anyone to.

Saving a language is accepted for the host's languages or the mounted console's,
never beyond them (`-071`): a language neither declares is refused (`-059`), and a
host that does not declare the saved language keeps serving its own, because every
read clamps the stored value to the surface doing the reading (`-057`).

### Implementation References

---

## US-I18N-MULTI-LANGUAGE-APPS-002: Language Validation

**As a** developer,
**I want to** receive validation errors for invalid language configuration,
**so that** I can fix issues before deployment.

### Acceptance Criteria

| Spec ID           | Criterion                                                      | Status |
| ----------------- | -------------------------------------------------------------- | ------ |
| APP-LANGUAGES-011 | Validation fails when default language not in supported array  | ✅     |
| APP-LANGUAGES-012 | Validation fails when fallback language not in supported array | ✅     |
| APP-LANGUAGES-013 | App automatically uses default language as fallback            | ✅     |
| APP-LANGUAGES-014 | App shows English text when French translation is missing      | ✅     |
| APP-LANGUAGES-015 | App applies RTL-aware theme tokens for Arabic/Hebrew           | ✅     |

### Implementation References

---

## US-I18N-MULTI-LANGUAGE-APPS-003: Translation System

**As a** developer,
**I want to** define translation keys and values,
**so that** content can be localized for each language.

### Configuration

```yaml
translations:
  en:
    common:
      welcome: Welcome
      signIn: Sign In
    home:
      title: Build Amazing Apps
  fr:
    common:
      welcome: Bienvenue
      signIn: Se connecter
    home:
      title: Créez des applications incroyables
```

### Acceptance Criteria

| Spec ID           | Criterion                                                                                                                                                                                                                           | Status |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-LANGUAGES-016 | App updates page metadata and content while maintaining state                                                                                                                                                                       | ✅     |
| APP-LANGUAGES-017 | App generates localized meta tags and structured data                                                                                                                                                                               | ✅     |
| APP-LANGUAGES-018 | App resolves translation keys from centralized dictionary                                                                                                                                                                           | ✅     |
| APP-LANGUAGES-019 | App falls back to default language translation                                                                                                                                                                                      | ✅     |
| APP-LANGUAGES-020 | App organizes translations by feature for maintainability                                                                                                                                                                           | ✅     |
| APP-LANGUAGES-021 | App resolves translation tokens in children arrays during SSR                                                                                                                                                                       | ✅     |
| APP-LANGUAGES-022 | App resolves translation tokens in component props during SSR                                                                                                                                                                       | ✅     |
| APP-LANGUAGES-023 | App resolves translation tokens in content property during SSR                                                                                                                                                                      | ✅     |
| APP-LANGUAGES-024 | App has no $t: symbols anywhere in rendered HTML output                                                                                                                                                                             | ✅     |
| APP-LANGUAGES-032 | App resolves translation tokens in dropdown-menu schema-level fields during SSR                                                                                                                                                     | ✅     |
| APP-LANGUAGES-033 | App resolves translation tokens in a template-hosted navigation-menu per active locale                                                                                                                                              | ✅     |
| APP-LANGUAGES-054 | A `$t:` token resolves in ANY string-valued component field, not only in `props` / `content`, including a SCHEMA-LEVEL field lifted onto the element props per type (`kpi.label`, pinned)                                           | ✅     |
| APP-LANGUAGES-063 | An authored `meta.i18n` map is read by language in EITHER spelling, so a regional active language still finds a short-code-keyed title and description                                                                              | ✅     |
| APP-LANGUAGES-066 | A `$t:` token in a graph caption resolves like any other schema-level string, rather than crossing into the projection raw                                                                                                          | ✅     |
| APP-LANGUAGES-073 | A `$t:` key in a list's `listDisplay.emptyMessage` prints the active language's text, never the key                                                                                                                                 | ✅     |
| APP-LANGUAGES-074 | `$t:` keys in a dialog's `props.title` and `props.description` print the active language's text, in the dialog's accessible name as well as on screen                                                                               | ✅     |
| APP-LANGUAGES-075 | A `$t:` key in a drawer's `props.title` prints the active language's text, in the drawer's accessible name as well as on screen                                                                                                     | ✅     |
| APP-LANGUAGES-076 | A `$t:` key in a board's `search.placeholder` prints the active language's text                                                                                                                                                     | ✅     |
| APP-LANGUAGES-077 | A value that starts with a `$t:` key resolves the key in the active language and keeps the text after it, literal words and `$session.*` tokens alike: `$t:portal.dashboard.hello[, $session.name]` reads "Bonjour, Camille Martin" | ✅     |
| APP-LANGUAGES-078 | For a visitor with no session, a `$t:` key followed by an optional session segment prints the translated text alone, with no dangling punctuation and no raw key                                                                    | ✅     |
| APP-LANGUAGES-093 | A `$t:` label on a field a row-expand panel shows but the grid has no column for prints the active language's text, like the labels of the fields that are columns                                                                  | ✅     |
| APP-LANGUAGES-094 | `$invitation.*` tokens inside a `$t:` value are filled after the key resolves, as they are in a literal value: `$t:inv.lead` reads « Inès Garnier vous a invité » on an invitation page                                             | ✅     |
| APP-LANGUAGES-096 | A `text` with `format: markdown` whose content is a `$t:` key stays rendered Markdown once the page script has run, in a one-language app too, and with JavaScript off                                                              | ✅     |
| APP-LANGUAGES-097 | Choosing another language brings the reader to a page composed in that language, whose Markdown is rendered: the language's address from a `/{lang}/` page, the same page recomposed from an unprefixed one                         | ✅     |
| APP-LANGUAGES-098 | A `text` with `format: markdown` and per-language `i18n` content stays rendered Markdown in every language once the page script has run                                                                                             | ✅     |
| APP-LANGUAGES-099 | A Markdown translation stays sanitised by the server (no raw HTML, no script URL) in every language, and the page script writes text only                                                                                           | ✅     |
| APP-LANGUAGES-101 | A translation key declared with an empty value renders as empty text in that language, without borrowing the fallback language, while a key no language declares still renders the key                                              | ✅     |

### Notes

**Island schema-level fields** (APP-LANGUAGES-032/033): interactive island components carry translatable strings in SCHEMA TOP-LEVEL fields that are siblings of `props` — `dropdown-menu` `triggerLabel` / `menuItems[].label` / `menuItems[].action.path`, `navigation-menu` `navItems[].label/description/href`. These fields are serialized into `data-island-props` for hydration, so `$t:` tokens must resolve BEFORE serialization — for page-direct components AND components hosted inside referenced `app.components` templates.

**A translated field label** (APP-I18N-UI-STRINGS-018..020): a table field's
`label` may be a `$t:` key, and that is a contract, not an accident of the grid.
Every surface that falls back to the field-level label — a grid column header, a
generated form's control label (and the message that names it), a record
drawer's field label — resolves the key against the active language, exactly as
a surface-level label written as a key would. A surface-level label
(`columns[].label`, `recordFields[].label`) still wins when declared. The three
acceptance criteria (APP-I18N-UI-STRINGS-018..020) are tracked in
[`interpreter-ui-strings.md`](./interpreter-ui-strings.md), beside the engine
strings whose bilingual fixture their specs share.

```yaml
languages:
  default: en
  supported:
    - { code: en, locale: en-US, label: English }
    - { code: fr, locale: fr-FR, label: Français }
  translations:
    en: { clients.company: Company }
    fr: { clients.company: Société }
tables:
  - name: clients
    fields:
      - name: company
        type: single-line-text
        label: $t:clients.company
```

**Any string-valued component field** (APP-LANGUAGES-054): the rule above is not
specific to those two components. A component's schema-level fields
(`kpi.label`, `matrix.label`, which reaches `aria-label`, and the rest) resolve
their `$t:` tokens as its `props` do.

**Strings a list, a dialog, a drawer and a board print** (APP-LANGUAGES-073 … -076):
a `$t:` key written where an author naturally writes a sentence must resolve
there too: a list's `listDisplay.emptyMessage`, a
dialog's `props.title` / `props.description` and a drawer's `props.title`, as well as
a table's `emptyMessage`, a `content` and a form label. The accessible name drawn
before a dialog or a drawer mounts resolves the same way. Each spec reads its page
under `/fr`, so the French text proves the key resolved against the ACTIVE
language rather than merely being looked up. A board's `search.placeholder` is
held by `-076`.

**A key followed by more text** (APP-LANGUAGES-077 … -078):
`content: '$t:portal.dashboard.hello[, $session.name]'` resolves.
The rule: a value that STARTS with `$t:<key>` — the key ending at the first
character that cannot belong to a key — resolves the key and keeps the rest as
written, so the session segment, literal words and punctuation after it reach the
page unchanged. Writing the session segment into the dictionary entry itself
stays valid; neither form is refused at validate. `-078` reads the anonymous half:
the optional segment drops whole, as it does after a literal word.

**A label a panel reads, and tokens a translation carries** (APP-LANGUAGES-093 … -094): a field's label resolves in a grid's `rowExpand` panel as it does everywhere else, whether or not the field is a column, and the invitation tokens (`$invitation.inviter.name`) are filled in a translated value, as `$record.*` and `$session.*` are.

### Implementation References

---

## US-I18N-MULTI-LANGUAGE-APPS-004: Language URL Routing

**As a** developer,
**I want to** configure URL-based language routing,
**so that** users can access localized content via language-prefixed URLs.

### Configuration

```yaml
settings:
  i18n:
    urlStrategy: prefix # /en/page, /fr/page
```

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                          | Status |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-LANGUAGES-025          | App serves / with default language (cacheable)                                                                                                                                                                     | ✅     |
| APP-LANGUAGES-026          | App redirects from / to /:lang/ when detected language differs                                                                                                                                                     | ✅     |
| APP-LANGUAGES-027          | App renders homepage at /:lang/ with correct language                                                                                                                                                              | ✅     |
| APP-LANGUAGES-028          | User navigates between language subdirectories when switching                                                                                                                                                      | ✅     |
| APP-LANGUAGES-029          | App returns 404 for invalid language subdirectory                                                                                                                                                                  | ✅     |
| APP-LANGUAGES-030          | App 301-redirects `/:lang` (no trailing slash) to `/:lang/`                                                                                                                                                        | ✅     |
| APP-LANGUAGES-031          | A non-language path is unaffected by the trailing-slash redirect                                                                                                                                                   | ✅     |
| APP-LANGUAGES-REGRESSION   | User can complete full languages workflow                                                                                                                                                                          | ✅     |
| APP-LANGUAGES-034          | `/:lang/` renders body text in the URL locale even when the page pins `meta.lang`                                                                                                                                  | ✅     |
| APP-LANGUAGES-035          | `/:lang/` stamps `<html lang>` with the URL locale, not the pinned `meta.lang`                                                                                                                                     | ✅     |
| APP-LANGUAGES-036          | `/:lang/` resolves `<title>` in the URL locale, not the pinned `meta.lang`                                                                                                                                         | ✅     |
| APP-LANGUAGES-037          | `/:lang/<page>` honours the URL locale on a non-homepage path                                                                                                                                                      | ✅     |
| APP-LANGUAGES-038          | The default-locale prefix overrides a page pinned to a non-default `meta.lang`                                                                                                                                     | ✅     |
| APP-LANGUAGES-039          | Every `hreflang` URL the sitemap advertises serves that locale                                                                                                                                                     | ✅     |
| APP-LANGUAGES-REGRESSION-2 | The URL locale prefix overrides a pinned `meta.lang` across every surface                                                                                                                                          | ✅     |
| APP-LANGUAGES-061          | `<html lang>` answers the DECLARED locale, and the short code only where none is declared                                                                                                                          | ✅     |
| APP-LANGUAGES-062          | A remembered choice at `/` redirects to its `/{lang}/` address rather than rendering in place                                                                                                                      | ✅     |
| APP-LANGUAGES-040          | An unprefixed path whose page exists only under a locale prefix 302-redirects to the default language                                                                                                              | ✅     |
| APP-LANGUAGES-041          | The unprefixed-path redirect targets the browser-detected language when it differs from the default                                                                                                                | ✅     |
| APP-LANGUAGES-042          | With `detectBrowser: false` the unprefixed-path redirect always targets `languages.default`                                                                                                                        | ✅     |
| APP-LANGUAGES-043          | A path that resolves unprefixed is served 200 and never redirected                                                                                                                                                 | ✅     |
| APP-LANGUAGES-044          | An unprefixed path that resolves under no locale stays a clean 404, never a redirect into a 404                                                                                                                    | ✅     |
| APP-LANGUAGES-045          | The unprefixed-path redirect preserves the incoming query string                                                                                                                                                   | ✅     |
| APP-LANGUAGES-046          | The unprefixed-path redirect emits `Vary: Accept-Language`                                                                                                                                                         | ✅     |
| APP-LANGUAGES-047          | An app declaring no `languages` never redirects an unprefixed path                                                                                                                                                 | ✅     |
| APP-LANGUAGES-048          | API and static-asset paths are never swallowed by the unprefixed-path redirect                                                                                                                                     | ✅     |
| APP-LANGUAGES-049          | A path already carrying a valid language prefix is never prefixed a second time                                                                                                                                    | ✅     |
| APP-LANGUAGES-REGRESSION-3 | Unprefixed paths reach their localized page without shadowing any existing route                                                                                                                                   | [ ]    |
| APP-LANGUAGES-050          | A trailing-slash unprefixed path reaches its localized page in two hops, a 301 then a 302                                                                                                                          | ✅     |
| APP-LANGUAGES-051          | The root redirect to `/:lang/` declares `Vary: Accept-Language`                                                                                                                                                    | ✅     |
| APP-LANGUAGES-052          | The root 200 served in the default language also declares `Vary: Accept-Language`                                                                                                                                  | ✅     |
| APP-LANGUAGES-102          | Every page answer the browser's language chose declares `Vary: Accept-Language`: a bare path served or redirected by it, and the not-found page written in it                                                      | ✅     |
| APP-LANGUAGES-053          | An unprefixed path whose prefixed page is not anonymously readable stays a clean 404, never a redirect                                                                                                             | ✅     |
| APP-LANGUAGES-REGRESSION-4 | Canonicalizing redirects never disclose a locale-scoped gated page                                                                                                                                                 | [ ]    |
| APP-LANGUAGES-067          | With neither `BASE_URL` nor an absolute `canonical`, a page emits no `hreflang` alternate and no `x-default` link, rather than relative ones                                                                       | ✅     |
| APP-LANGUAGES-068          | With `BASE_URL` set, every `hreflang` alternate and the `x-default` link are absolute URLs on that origin, and the page lists itself among them                                                                    | ✅     |
| APP-LANGUAGES-069          | Booting an app that declares more than one language without `BASE_URL` prints one warning naming `BASE_URL` and the `hreflang` links it withholds                                                                  | ✅     |
| APP-LANGUAGES-REGRESSION-5 | Language alternates are absolute or absent, never relative                                                                                                                                                         | ✅     |
| APP-LANGUAGES-082          | A page whose path already names its language (`/fr/pricing`) advertises the same alternates as the sitemap, `/en/pricing` and `/fr/pricing` with `x-default` on the English page, never a doubled `/en/fr/pricing` | ✅     |
| APP-LANGUAGES-083          | A page written in one language only advertises no alternate for a twin that does not exist, only itself                                                                                                            | ✅     |
| APP-LANGUAGES-084          | An address whose remainder after the language starts with another supported language (`/en/fr/pricing`, `/en/en/pricing`, `/fr/en/about`) answers 404 rather than a copy of the page                               | ✅     |
| APP-LANGUAGES-085          | A page whose `path` is a map of one path per language (`{ en: /manifesto, fr: /manifeste }`) serves each translated slug in its own language                                                                       | ✅     |
| APP-LANGUAGES-086          | The language switcher, the `hreflang` alternates, `x-default`, the canonical and the sitemap all pair a page's translated slugs                                                                                    | ✅     |
| APP-LANGUAGES-087          | A translated slug requested in the wrong language (`/fr/manifesto`) answers 301 to the slug of that language                                                                                                       | ✅     |
| APP-LANGUAGES-088          | An unprefixed translated slug (`/manifeste`) follows the unprefixed-path rule to the language that owns it                                                                                                         | ✅     |
| APP-LANGUAGES-089          | A translated path keeps its dynamic segment (`{ en: /blog/:slug, fr: /articles/:slug }`), and its alternates carry the captured value                                                                              | ✅     |
| APP-LANGUAGES-090          | `sovrium validate` refuses a path per language naming a language `languages.supported` does not declare, naming the page, the language and its path                                                                | ✅     |
| APP-LANGUAGES-091          | `sovrium validate` refuses two pages claiming the same localized address, naming both pages and the address                                                                                                        | ✅     |
| APP-LANGUAGES-092          | `sovrium validate` refuses a `:lang` segment inside a path per language (`{ fr: /:lang/manifeste }`), naming the page, the language and its path                                                                   | ✅     |
| APP-LANGUAGES-REGRESSION-6 | Per-language paths that would misroute a visitor are refused before the app starts                                                                                                                                 | ✅     |

### Notes

**Absolute or absent `hreflang` (APP-LANGUAGES-067..069).** A page's `hreflang` alternates take their
origin from an absolute `canonical`, then from `BASE_URL` (`SOVRIUM_BASE_URL` during `sovrium build`),
and with neither `resolveHreflangOrigin` in `src/presentation/render/page/page-head-seo.tsx` returns
nothing and the page emits no alternates: search engines require absolute `hreflang` URLs and ignore
relative ones. `createServer` prints one `[seo]` boot warning naming `BASE_URL` when a multi-language
app starts without it. The sitemap is unaffected: its entries already fall back to the request's
origin and are always absolute. Content-directory pages build their own per-file alternates and are
not covered by these criteria.

**Unprefixed-path language fallback (APP-LANGUAGES-040..049).** See [DEC-078](../../decisions.md). The
engine strips a language prefix that is present (`handleLanguagePageRoute` retries the bare path), and
adds one that is absent: on an app whose docs live at `/en/docs` and `/fr/docs`, `/docs` answers a
redirect to the visitor's language, as `/` does.

**Only a page authored per locale needs it.** A page whose `path` is locale-agnostic is served
unprefixed. A page whose `path` carries an explicit `/${lang}/` segment is per-locale, typically
because each language binds a different `contentDir.directory`.

**A `redirects[]` row does not replace it.** A row cannot follow the visitor's language, and its
localised form is applied to the language-prefixed addresses as well.

**The guardrails carry the design.** The fallback fires ONLY from the 404 branch of the dynamic-page
catch-all — the last handler, after public files, `app.redirects`, `/api/*`, `/_admin`, `/feed.xml`,
`/sitemap.xml`, `/robots.txt` and the `.md` export twin have declined — and ONLY when the
language-prefixed path actually resolves to a declared page. It answers **302**, not 301, because the
target depends on `Accept-Language`: the codebase already draws that line, with `/en` → `/en/` a
deterministic 301 and `/` → `/fr/` a header-dependent 302. `Vary: Accept-Language` is required for
shared-cache correctness.

**A trailing slash is its own hop, see [DEC-079](../../decisions.md).** `/en/docs/` and `/manifesto/`
are normalised by a SEPARATE handler owned by
[`US-PAGES-CREATING-PAGES-004`](../pages/creating-pages.md) (`APP-PAGES-PATH-021..030`), because a
monolingual app needs it too: it is page routing, not i18n.

`/docs/` reaches the localized docs by COMPOSITION: **301** `/docs/` → `/docs` (a pure function of the
URL, so permanently cacheable), then **302** `/docs` → `/en/docs` (header-dependent, so deliberately
not). `APP-LANGUAGES-050` pins that chain end to end.

The bare language root is EXEMPT from stripping — `/en/` stays 200 and `/en` answers its
`APP-LANGUAGES-030` 301 to `/en/`.

**The fallback target must be PUBLIC, not merely declared (`APP-LANGUAGES-053`).** On a bilingual app
whose `/en/private` page is admin-gated, `/private` answers an anonymous visitor **404**, exactly as an
undeclared `/nope` and the direct `/en/private` do: a redirect would tell her that the page exists. The
fallback is gated on [`isPublicPage`](../../../../src/domain/models/app/pages/is-public.ts), the same
predicate that filters static emission and the search index. The trailing-slash form follows the same
rule: `APP-PAGES-PATH-031` in [`US-PAGES-CREATING-PAGES-004`](../pages/creating-pages.md). See
[DEC-079](../../decisions.md).

**Server mode only.** `sovrium build` emits `{outputDir}/{lang}/…` plus a default-language root
`index.html` and no redirects at all (`app.redirects[]` is inert there too). A static host cannot
return a 302. A `<meta http-equiv="refresh">` stub was rejected: it returns 200, so it becomes an
indexable near-empty URL — the duplicate-content problem the redirect exists to avoid.

**Root `Vary: Accept-Language` (`APP-LANGUAGES-051/052`).** The root declares `Vary` on both branches,
the redirect and the 200: `/` is served with `Cache-Control: public, max-age=300`, and a shared cache
must not hand one language's answer to a visitor of another.

`Vary` is emitted only where the header actually steered the response: the root (both branches), the
unprefixed fallback 302 (`APP-LANGUAGES-046`), and the trailing-slash 301 on its `viaLanguage` branch
only. It is deliberately NOT added to `securityHeaders`, which is a `use('*')` and would stamp every
PNG and asset, multiplying the CDN cache key by an unbounded header cardinality. A monolingual app
emits no `Vary` at all — correct, since no branch there reads the header.

**Locale precedence (APP-LANGUAGES-034..039).** **URL prefix > `page.meta.lang` > browser detection >
`languages.default`.** `meta.lang` is the answer for a page reached WITHOUT a language prefix.

The URL prefix travels as its OWN `urlLanguage` field, apart from `detectedLanguage`, which also
carries the browser's `Accept-Language` guess: only a locale the visitor asked for BY URL may override
a page's declared `meta.lang`. It is also part of the page cache key (`getPageCacheKey`), since
`/fr/about` and a French-browser request to `/about` can produce different HTML.

`resolvePageLanguage` is the single source of truth: the page metadata receives the resolved `lang`, so
`<title>` and `<html lang>` cannot disagree (APP-LANGUAGES-036). The client switcher
(`src/presentation/render/scripts/client/language-switcher.js`) resolves its locale from `<html lang>`,
then the remembered choice, then browser detection, so `/en/` stays English in a French browser.

**A path that names its language is never prefixed again (APP-LANGUAGES-082..084).** A page authored
per locale, `/en/pricing` beside `/fr/pricing`, is the manual's own pattern for pages that cannot be
one page. Its HTML alternates are the pairs the sitemap lists (`-082`), a twin no page declares is
never advertised (`-083`), and a doubled language segment such as `/en/fr/pricing` is a 404 (`-084`).
The sitemap and the HTML alternates read one computation of a page's twins. A language-agnostic page's
alternates are guarded by `APP-PAGES-META-013`. The static build is specified separately:
`CLI-BUILD-I18N-005..010` in [building a static application](../cli/building-static.md) require every
address the sitemap and the alternates name to exist as a file.

**Translated page slugs (APP-LANGUAGES-085..091).** The
option is a per-language map on `path` itself, and a slug in the wrong language answers 301 to the
right one. Shape and refusals are recorded in [DEC-838](../../decisions.md). A plain string `path`
keeps every behaviour of this story.
The static build's handling of the map is
`CLI-BUILD-I18N-010`.

**No `:lang` inside a path per language (APP-LANGUAGES-092).** In a per-language map the key already names
the language, so a `:lang` segment in a value is redundant at best and a doubled language prefix at worst.
`sovrium validate` refuses it, naming the page, the language and the path, as `-090` refuses an
undeclared language ([DEC-866](../../decisions.md)). A plain string `path` keeps accepting `:lang`.

### Implementation References

- Locale precedence (body + `<html lang>`): `src/presentation/render/page/page-lang-resolver.ts`
- Locale precedence (page metadata): `src/presentation/render/page/page-metadata.ts`
- URL-prefix routing: `src/presentation/api/pages/page-routes.ts`
- Client-side locale resolution: `src/presentation/render/scripts/client/language-switcher.js`
- Sitemap `hreflang` generation: `src/application/use-cases/server/static-content-generators.ts`
- Per-language page path schema: `src/domain/models/app/pages/path.ts`; its refusals: `src/domain/models/app/pages/localized-path-validation.ts`
- E2E spec: `specs/internationalization/language-url-routing.spec.ts`

---

## US-I18N-MULTI-LANGUAGE-APPS-005: Language Configuration Properties

**As a** developer,
**I want to** configure individual language properties,
**so that** each language displays correctly with appropriate labels, flags, and text direction.

### Configuration

```yaml
languages:
  supported:
    - code: en
      locale: en-US
      label: English
      direction: ltr
      flag: /flags/en.svg
    - code: ar
      locale: ar-SA
      label: العربية
      direction: rtl
      flag: /flags/ar.svg
```

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                     | Status |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-LANGUAGES-CONFIG-001        | Language config is valid with LTR direction by default                                                                                                                                        | ✅     |
| APP-LANGUAGES-CONFIG-002        | Language config supports right-to-left text rendering                                                                                                                                         | ✅     |
| APP-LANGUAGES-CONFIG-003        | Language config is valid with 2-letter code                                                                                                                                                   | ✅     |
| APP-LANGUAGES-CONFIG-004        | Language config is valid with country-specific format (en-US)                                                                                                                                 | ✅     |
| APP-LANGUAGES-CONFIG-005        | Language config displays the flag in language switcher                                                                                                                                        | ✅     |
| APP-LANGUAGES-CONFIG-006        | Language config loads the flag image from the path                                                                                                                                            | ✅     |
| APP-LANGUAGES-CONFIG-007        | Language config displays correctly in all character sets                                                                                                                                      | ✅     |
| APP-LANGUAGES-CONFIG-008        | Language config uses default LTR direction and no flag                                                                                                                                        | ✅     |
| APP-LANGUAGES-072               | A supported language declaring `locale: en-GB` makes the grids of a page with no `meta.lang` write their dates in British English                                                             | ✅     |
| APP-LANGUAGES-079               | A page without `meta.lang` reached under `/fr/` declares `fr-FR` and writes its date and size cells in French (`22 sept. 2025`, `1,5 ko`), while its plain address answers `en-US` in English | ✅     |
| APP-LANGUAGES-080               | A page without `meta.lang` follows the remembered language choice, and its date and size cells follow it                                                                                      | ✅     |
| APP-LANGUAGES-081               | A page without `meta.lang` follows the browser-detected language, and its date and size cells follow it                                                                                       | ✅     |
| APP-LANGUAGES-CONFIG-REGRESSION | User can complete full language-config workflow                                                                                                                                               | ✅     |

### A page without `meta.lang` speaks the request's language

A page that pins no `meta.lang` has no language of its own, so it takes the one
the request resolved to, by the same chain every other page decision uses: the
`/{lang}/` prefix when the address carries one, else the remembered choice, else
the browser's `Accept-Language` when detection is on, else `languages.default`.
`<html lang>` names that language as its declared `locale` (`fr-FR`, not `fr`),
and every locale-aware cell on the page — dates, numbers, byte sizes, elapsed
times — reads `<html lang>`. `APP-LANGUAGES-079` .. `-081` assert the cells as well as
the attribute, and `-079` and `-080` also prove the plain address answers English first.
answered French everywhere cannot pass.

The remembered choice is honoured in place: a plain single-segment address
such as `/archive` answers in the remembered language without redirecting, the
same as a deeper one.

### Implementation References

---

## Regression Tests

| Spec ID                                    | Workflow                                                                                                                 | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| `APP-LANGUAGES-REGRESSION`                 | Developer sets up multi-language application                                                                             | ✅     |
| `APP-LANGUAGES-REGRESSION-2`               | URL locale prefix overrides a pinned `meta.lang`                                                                         | ✅     |
| `APP-LANGUAGES-REGRESSION-3`               | Unprefixed paths reach their localized page (DEC-078/079)                                                                | [ ]    |
| `APP-LANGUAGES-TRANSLATION-REGRESSION-4`   | A client reads a greeting written as a key followed by their name, in both languages                                     | [ ]    |
| `APP-LANGUAGES-CONFIG-REGRESSION`          | User configures language properties                                                                                      | ✅     |
| `US-I18N-MULTI-LANGUAGE-APPS-REGRESSION-3` | An operator's remembered language survives into the documents the server composes, on their own app and on a mounted one | [ ]    |

---

## Coverage Summary

| User Story       | Title                             | Spec Count | Status      |
| ---------------- | --------------------------------- | ---------- | ----------- |
| US-INTL-LANG-001 | Basic Language Configuration      | 15         | In Progress |
| US-INTL-LANG-002 | Language Validation               | 5          | Complete    |
| US-INTL-LANG-003 | Translation System                | 11         | In Progress |
| US-INTL-LANG-004 | Language URL Routing              | 37         | In Progress |
| US-INTL-LANG-005 | Language Configuration Properties | 11         | Complete    |
| **Total**        |                                   | **46**     |             |
