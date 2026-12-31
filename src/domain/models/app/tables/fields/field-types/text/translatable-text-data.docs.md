# Translated Values in Search, Exports and Changes

> How a translatable text field behaves when it is unique, searched, exported, or turned on or off on a table that holds records.

Use when the person asks: "the French name is not found", "each language needs its own page slug", "export the translations", "stop translating this field", "add German to the products".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
languages:
  default: en
  supported:
    [{ code: en, locale: en-GB, label: English }, { code: fr, locale: fr-FR, label: Français }]
tables:
  - name: pages
    fields:
      - { id: 1, name: slug, type: single-line-text, translatable: true, unique: true } # unique per language
```

## Constraints

- `unique: true` on a translatable `single-line-text` holds within each language: `/en/menu` and `/fr/menu` coexist. A record with no value in a language never collides; a value held only in the trash can be reused.
- A clash answers `409` naming the field and language (`slug (fr)`), never the value.
- Refused by `sovrium migrate --dry-run` and at boot: making it unique, declaring a language again, or turning `translatable` off while two records would share a value. The message lists each value, language and id; `allowDestructive` does not lift it.
- Filters and sorts compare the default-language value. A search with `q` reads every language.
- Exports, webhooks, realtime events, a GDPR export and the MCP record tools carry the whole map. The CSV export writes `name.en`, `name.fr`, which the import reads back.
- In an automation, `{{trigger.data.record.name}}` prints the default language, `{{trigger.data.record.name.fr}}` the French.
- Turning it on: each stored value becomes the default-language value. Off: each record keeps the default language's value, else the first present; this needs `allowDestructive: true` on the table, or the server refuses to start.
- Adding a language changes no column. A removed language's values stay stored but are served nowhere, exports included; `sovrium migrate --dry-run` warns, naming each.

## Prove it live

Saving `menu` as the French slug of two pages answers `409` naming `slug (fr)`; the English `menu` of one of them is kept.
