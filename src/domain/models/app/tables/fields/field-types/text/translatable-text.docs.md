# Translatable Text

> Keep one value per language in a text field, such as a product name in English and French, read in each reader's language.

`translatable: true` on a `single-line-text` or `long-text` field stores one value per declared language.

```yaml
languages:
  default: en
  supported:
    - { code: en, locale: en-GB, label: English }
    - { code: fr, locale: fr-FR, label: Français }
tables:
  - id: 1
    name: products
    fields:
      - { id: 1, name: sku, type: single-line-text, required: true }
      - {
          id: 2,
          name: name,
          type: single-line-text,
          translatable: true,
          default: { en: Untitled, fr: Sans titre },
        }
      - { id: 3, name: description, type: long-text, translatable: true }
```

Leave codes that read the same in every language, such as a SKU, untranslatable.

:::details Defaults and seeds

- A `default` or seed value written as a string fills the default language. A map fills each language it names.
- A translatable field gets no derived index. A filter or sort on it scans.

:::

:::details When a translatable field is refused

`sovrium validate` refuses, naming the field:

- `writeOnly` or `fullTextSearch` on it, `unique` on a translatable `long-text`, or a table `unique` entry or unique index naming it.
- An app declaring fewer than two languages.
- A map `default` on a field that is not translatable, or naming an undeclared language. The same for a seed value.
- A formula or rollup reading it, or a row-level permission condition naming it.

:::

## Reading

A read returns one string in the reader's language. `?lang=*` returns the whole map.

```
GET /api/tables/products/records/12?lang=fr
```

:::details How the language is picked

- The records API reads `?lang=fr`, then `Accept-Language` (`fr-CH` reads as `fr`), then `languages.default`. An undeclared `?lang` is ignored.
- A missing value falls back to `languages.fallback`, then `languages.default`, as `$t:` keys do.
- The answer names its language in `Content-Language` and sends `Vary: Accept-Language`.
- Lookups and related-record labels read in the same language.
- A page reads in its own language: `$record.name` on `/fr/catalogue` reads French. The operator console shows the default language.

:::

## Writing

A write changes only the languages it names. `null` or `""` removes one.

```json
{ "name": { "fr": "Chemise", "de": null } }
```

:::details Other writes

- A plain string writes the writer's language, picked as a read picks it. `null` for the whole field clears every language.
- Two writers changing two languages at once both keep their change.
- `required: true` asks for the default language only: a create must name it, and no write may remove it.
- The import route reads `name` for the default language and `name.fr` for French. The console's record sheet shows one tab per language. A public form files answers under its page's language.
- An undeclared language, or a value that is not text, answers `400` naming the field, and nothing is written. A language removed from `languages` counts as undeclared.

:::

## Unique in each language

On a translatable `single-line-text`, `unique: true` holds within each language, so `/en/menu` and `/fr/menu` may coexist.

:::details Uniqueness clashes

- A record with no value in a language never collides, and a value held only in the trash can be reused.
- A clash answers `409`, naming the field and the language (`slug (fr)`), never the value.
- Making the field unique, declaring a language again, or turning `translatable` off while two records would share a value is refused by `sovrium migrate --dry-run` and at boot. The message lists each value, its language and the ids. `allowDestructive` does not lift it: change the duplicates first.

:::

## Filtering, searching and exporting

Filters and sorts compare the default-language value. A search with `q` reads every language.

:::details Exports and automations

- A French reader filtering `name` on `Linen shirt` finds the shirt.
- Exports, webhooks, realtime events, a user's GDPR export and the MCP record tools carry the whole map.
- The CSV export writes one column per language (`name.en`, `name.fr`), which the import reads back.
- In an automation, `{{trigger.data.record.name}}` prints the default language and `{{trigger.data.record.name.fr}}` the French one.

:::

:::details Changing the option on a table with records

- **On**: each stored value becomes the default-language value.
- **Off**: each record keeps the default language's value, else the first present, and drops the rest. This needs `allowDestructive: true` on the table, or the server refuses to start.
- **Adding a language**: no column changes.
- **Removing a language**: its values stay stored but are no longer served anywhere, exports included. `sovrium migrate --dry-run` warns, naming the field and each language left.

:::
