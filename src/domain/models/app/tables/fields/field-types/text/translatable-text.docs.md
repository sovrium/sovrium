# Translatable Text

> Keep one value per language in a text field, such as a product name in English and French, read in each reader's language.

Use when the person asks: "product names in English and French", "translate the descriptions", "each visitor reads the name in their language", "a different page slug per language".

## Operation

No operation ships for this yet: edit the config below.

## Config

`translatable: true` on a `single-line-text` or `long-text` field stores one value per declared language:

```yaml
languages:
  default: en
  supported:
    - { code: en, locale: en-GB, label: English }
    - { code: fr, locale: fr-FR, label: Français }
tables:
  - name: products
    fields:
      - { id: 1, name: sku, type: single-line-text, required: true } # same in every language
      - {
          id: 2,
          name: name,
          type: single-line-text,
          translatable: true,
          default: { en: Untitled, fr: Sans titre },
        }
      - { id: 3, name: description, type: long-text, translatable: true }
```

## Constraints

- Refused by `sovrium validate`, naming the field: `writeOnly` or `fullTextSearch` on it; `unique` on a translatable `long-text`; a table `unique` entry or unique index naming it; an app declaring fewer than two languages; a map `default` (or seed value) on a field that is not translatable or naming an undeclared language; a formula, rollup or row-level permission condition reading it.
- A `default` or seed value written as a string fills the default language; a map fills each language it names.
- A translatable field gets no derived index: a filter or sort on it scans.
- A read returns one string in the reader's language: `?lang=fr`, then `Accept-Language` (`fr-CH` reads as `fr`), then `languages.default`. An undeclared `?lang` is ignored. `?lang=*` returns the whole map.
- A missing value falls back to `languages.fallback`, then `languages.default`. The answer names its language in `Content-Language` and sends `Vary: Accept-Language`.
- Lookups and related-record labels read in the same language. A page reads in its own: `$record.name` on `/fr/catalogue` is French. The operator console shows the default language.
- A write changes only the languages it names (`{ "name": { "fr": "Chemise", "de": null } }`); `null` or `""` removes one. A plain string writes the writer's language; `null` for the whole field clears every language.
- Two writers changing two languages at once both keep their change.
- `required: true` asks for the default language only: a create must name it, and no write may remove it.
- Refused with `400` naming the field, nothing written: an undeclared language (one removed from `languages` counts) or a value that is not text.
- Uniqueness, search, exports and turning the option on or off: **Translated Values in Search, Exports and Changes**.
- The import route reads `name` for the default language and `name.fr` for French. The console's record sheet shows one tab per language. A public form files answers under its page's language.

## Prove it live

`GET /api/tables/products/records/12?lang=fr` answers `"name": "Chemise"` with `Content-Language: fr`.
