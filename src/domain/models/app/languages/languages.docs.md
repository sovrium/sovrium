# Languages

> Serve one app in several languages: declare the supported set, route them under `/{lang}/`, remember a reader's choice, and translate strings with `$t:` keys.

Use when the person asks: "make the site available in French", "add Arabic, written right to left", "translate the menu", "show dates the British way".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
languages:
  default: en
  supported:
    - code: en # the routing segment: /en/about
      locale: en-US # formats dates and numbers, and sets <html lang>
      label: English
    - { code: fr, locale: fr-FR, label: 'Français' }
    - { code: ar, locale: ar-SA, label: 'العربية', direction: rtl } # mirrors the layout
  translations:
    en: { nav.pricing: Pricing, portal.hello: 'Hello[, $session.name]' }
    fr: { nav.pricing: Tarifs, portal.hello: 'Bonjour[, $session.name]' }
pages:
  - name: pricing
    path: /pricing
    components:
      - { type: button, label: '$t:nav.pricing' }
      - { type: text, content: '$t:portal.hello' } # Bonjour, Camille Martin
```

<!-- sovrium:options LanguagesSchema depth=2 -->

## Constraints

- Each page is published in every language unless it lists its own `languages`. The others are drafts that answer `404`, served only by an instance started with `PAGES_PREVIEW_DRAFT_LANGUAGES=true` (**Environment Variables: Framing, Public Dev and Draft Languages**).
- `<html lang>` carries the chosen entry's `locale` (or its `code`), so `/fr/about` says `lang="fr-FR"`. Dates and numbers use that locale: declare `locale: en-GB` for English with the day first.
- How a page's language is picked, the switcher's memory and unprefixed addresses: **Choosing a Reader's Language**. The words Sovrium draws itself (a pager, a form's **Create**): **Engine Interface Text**.

## Constraints on `$t:` keys

- A key is letters, digits, `.`, `_` and `-`. Anything written after it is kept as written, `$session.*` tokens included (`'$t:portal.hello[, $session.name]'`). When word order differs between languages, put the whole sentence in the dictionary instead, as above.
- A translation may hold `$record.<field>` (`post.byline: 'Écrit par $record.author'`) and, on a collection page, `$collection.previous.<field>`, `next` and `resume`. A table field's `label` and a form field's `takenMessage` accept `$t:` keys too.
- A key missing in the page's language falls back to `fallback`, then `default`. Missing everywhere, it shows the key itself, so a typo is visible.
- Key names are never validated: a misspelt key shows up only on the page.
- A key declared empty (`subtitle: ""`) renders empty in that language and borrows nothing.

## Prove it live

`curl -s http://localhost:3000/fr/pricing | grep -o 'lang="fr-FR"'` prints `lang="fr-FR"`, and the page's button reads Tarifs.
