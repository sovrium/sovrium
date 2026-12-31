# Choosing a Reader's Language

> Which language a page is drawn in, how a reader's choice is remembered on her browser or her account, and what an address without a language segment answers.

Use when the person asks: "remember the language people pick", "open the site in the visitor's browser language", "my French users keep landing on English", "what happens to /docs without /en".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
languages:
  default: en
  detectBrowser: true # the default: guess from Accept-Language when nothing better is known
  supported:
    - { code: en, locale: en-GB, label: English }
    - { code: fr, locale: fr-FR, label: 'Français' }
pages:
  - name: home
    path: /
    components:
      - { type: language-switcher }
```

A signed-in person saves a language on her account, which beats the browser's memory everywhere:

```bash
curl -X POST https://app.example.com/api/auth/update-user -H "Cookie: $SESSION" \
  -H "Content-Type: application/json" -d '{"language":"fr"}'
```

## Constraints on the order

The first source that resolves wins:

1. the `/{lang}/` URL prefix: an address typed, shared or linked is never rewritten;
2. the signed-in person's saved language, on paths with no prefix;
3. the choice this browser remembers, on paths with no prefix;
4. the page's own `meta.lang` (a saved or remembered choice outranks it);
5. `Accept-Language`, when `detectBrowser` is on;
6. `languages.default`.

## Constraints on remembering

- A `language-switcher` choice is kept in a `sovrium_language` cookie for a year; the server composes every later page in it. Signing out forgets it. A cookie naming an undeclared language changes nothing.
- On `/en/about`, choosing French opens `/fr/about`, keeping the query and fragment. On an unprefixed `/about`, it reloads the page so the server recomposes it.
- The saved language takes the `code` (`fr`) or the `locale` (`fr-FR`); `null` clears it; an undeclared language answers `400`. A form `select` with `defaultValue: $session.language` starts on the page's language.
- On `http://localhost` the cookie is not marked `Secure`, so the choice reaches a development server. Responses that read it send `Vary: Cookie`, so shared caches never mix languages.

## Constraints on unprefixed addresses

- `/` with a remembered non-default language answers `302` to `/fr/`. A bare path that exists only under a prefix answers `302` to it: `/docs` goes to `/en/docs` (or `/fr/docs`, by the browser's language when `detectBrowser` matches, else `default`); `/docs/` answers `301` to `/docs` first.
- A locale-agnostic page such as `/manifesto` answers `200` in place; `/en/docs` is never prefixed twice; `/nope` answers `404`.
- The query string is kept, and `/api/`, `/assets/`, `/_admin/` and `/.well-known/` are never touched.
- A bare address answers `404` instead when the prefixed page is closed to anonymous visitors (a redirect would reveal it exists).
- A static build (`sovrium build`) emits no redirects: declare the rule on your host, never as a `<meta http-equiv="refresh">` page, which is indexed as a near-empty duplicate.

## Prove it live

Choose Français in the switcher, then open `/`: it answers `302` to `/fr/`.
