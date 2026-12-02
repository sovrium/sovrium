# Languages

> Serve one app in several languages: declare the supported set, route them under `/{lang}/`, remember a reader's choice, and translate strings with `$t:` keys.

`languages` serves one app in several languages. Declare the default and the supported set, then translate your strings with `$t:` keys.

```yaml
languages:
  default: en
  supported:
    - code: en # the routing segment: /en/about
      locale: en-US # formats dates and numbers, and sets <html lang>
      label: English
      direction: ltr
    - code: fr
      locale: fr-FR
      label: 'Français'
      direction: ltr
    - code: ar
      locale: ar-SA
      label: 'العربية'
      direction: rtl # mirrors the layout
  translations:
    en:
      nav.pricing: Pricing
    fr:
      nav.pricing: Tarifs
```

Each page is published in every language unless it lists its own `languages`. The others are drafts that answer `404`, served only by an instance started with `PAGES_PREVIEW_DRAFT_LANGUAGES=true`; see **Pages Overview**.

<!-- sovrium:options LanguagesSchema depth=2 -->

## Translation keys

Reference a key anywhere you write a string, with `$t:`:

```yaml
- type: button
  label: '$t:cta.bookDemo'
- type: text
  content: '$t:portal.dashboard.hello[, $session.name]' # Bonjour, Camille Martin
```

A key is letters, digits, `.`, `_` and `-`. Anything after it is kept as written, `$session.*` tokens included. When word order differs between languages, put the whole sentence in the dictionary instead: `portal.dashboard.hello: 'Bonjour[, $session.name]'`.

A translation may hold `$record.<field>` (`post.byline: 'Écrit par $record.author'`) and, on a collection page, `$collection.previous.<field>`, `next` and `resume`. A table field's `label` and a form field's `takenMessage` accept `$t:` keys too.

:::details When a translation shows the key itself

- A key missing in the page's language falls back to `fallback`, then `default`. Missing everywhere, it shows the key itself, so a typo is visible.
- Key names are never validated, so a misspelt key shows up only on the page.
- A key declared empty (`subtitle: ""`) renders empty in that language and borrows nothing.

:::

To rename the words Sovrium itself draws, such as a grid's pager or a form's **Create**, see **Engine Interface Text**.

## How a page's language is chosen

The first source that resolves wins.

| Rank | Source                                | Notes                                                                    |
| ---- | ------------------------------------- | ------------------------------------------------------------------------ |
| 1    | The `/{lang}/` URL prefix             | An address a visitor typed, shared or was linked to is never rewritten.  |
| 2    | The signed-in person's saved language | Follows them to any browser. Consulted only on paths with no prefix.     |
| 3    | The remembered choice                 | What this one browser remembers. Consulted only on paths with no prefix. |
| 4    | The page's own `meta.lang`            | A saved or remembered choice outranks a page's pinned language.          |
| 5    | `Accept-Language`, if `detectBrowser` | A guess about the visitor, not a statement by them.                      |
| 6    | `languages.default`                   | The final fallback.                                                      |

Whatever decides it, `<html lang>` carries the matching entry's `locale` (or its `code`), so `/fr/about` says `lang="fr-FR"`. Dates and numbers use that locale too: declare `locale: en-GB` for English with the day first.

## Remembering a choice

A `language-switcher` choice is kept in a `sovrium_language` cookie for a year, and the server composes every later page in it. Signing out forgets it. A cookie naming a language your app does not declare changes nothing.

On `/en/about`, choosing French opens `/fr/about`, keeping the query and fragment. On an unprefixed `/about`, it reloads the page so the server recomposes it.

A signed-in person can save a language on her account, which beats the cookie on every browser:

```bash
curl -X POST https://app.example.com/api/auth/update-user \
  -H "Cookie: $SESSION" \
  -H "Content-Type: application/json" \
  -d '{"language":"fr"}'
```

Send the `code` (`fr`) or the `locale` (`fr-FR`); `null` clears it. A form `select` with `defaultValue: $session.language` starts on the page's language.

:::details When a saved language is refused or ignored

- A language the app does not declare answers `400`.
- On `http://localhost`, the cookie is not marked `Secure`, so the choice still reaches a development server.
- Responses that read the cookie send `Vary: Cookie`, so shared caches never mix languages.

:::

## Unprefixed addresses

`/` with a remembered non-default language answers `302` to `/fr/`, by its `code`. A bare path that only exists under a prefix answers `302` to it, negotiated per visitor:

| Request      | Answer                                                       |
| ------------ | ------------------------------------------------------------ |
| `/docs`      | `302` → `/en/docs` (or `/fr/docs`, negotiated)               |
| `/docs/`     | `301` → `/docs`, then `302` → `/en/docs`                     |
| `/manifesto` | `200`: a locale-agnostic page resolves in place, no redirect |
| `/en/docs`   | `200`: an explicit prefix is never prefixed a second time    |
| `/nope`      | `404`: nothing to redirect to                                |

The language is the browser's when `detectBrowser` is on and matches, else `languages.default`. The query string is kept, and `/api/`, `/assets/`, `/_admin/` and `/.well-known/` are never touched.

:::details When a bare address answers `404` instead

- The prefixed page is closed to anonymous visitors: redirecting would reveal it exists.
- A static build (`sovrium build`) emits no redirects. Declare the rule on your host, never as a `<meta http-equiv="refresh">` page, which is indexed as a near-empty duplicate.

:::
