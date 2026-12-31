# Internationalization — Translatable Record Content

> **Feature Area**: Internationalization - Localizing the data an app's users write (record values), not the strings the app authors
> **Schema**: `src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts` (the shared `translatable` option and the per-language `default`), `src/domain/models/app/tables/fields/field-types/text/long-text-field.ts`, `src/domain/models/api/tables/params.ts` (the `lang` query parameter)
> **E2E Specs**: `specs/internationalization/record-content/` (one file per story, named after it)
> **Decision**: ADR-052, translatable record content as a per-field translations map
> **Status**: `[~]` Partial — `US-I18N-RECORD-CONTENT-009` and `-010` are not built

---

## Overview

An app declares `languages`, and every string the app AUTHORS can be translated: `$t:` keys in pages, the interpreter's own words, the console labels. The data the app's USERS write needs a home for "the same title in French and in English" too: duplicating the row or the field breaks lookups, search, forms and the GDPR export in its own way.

`translatable: true` on a `single-line-text` or `long-text` field keeps one value per declared language in the field's own column, as a map from language code to text (`{ "en": "Linen shirt", "fr": "Chemise en lin" }`). One field, one column, one row: relationships, forms, search, export and erasure keep working with no second table to cover.

- **A reader gets one string**, in the active language, else `languages.fallback`, else `languages.default`. The active language is the request's `lang` parameter, then its `Accept-Language` header, then the default; on a page it is the page's own language, the one `$t:` uses.
- **A program asking for every language** (`?lang=*`) gets the map, and so does every machine output: webhooks, CSV and JSON export, the GDPR export.
- **A write of a plain string** sets the active language and keeps the others; **a write of an object** merges by language, and `null` removes one.
- **Adding a language is a config change only.** Turning the option on wraps the stored values under the default language; turning it off keeps the default-language value and is a destructive change.

### What others do

| Product          | Model                                                                              | What Sovrium takes                               |
| ---------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------ |
| Payload CMS      | `localized: true` on a field; the stored value is a locale-keyed object            | The shape: an opt-in flag, a map in the field    |
| Contentful       | every field value is a per-locale map; the delivery API resolves one locale or `*` | The wire model: resolved by default, `*` for all |
| Directus, Strapi | a translations side table, or one row per locale, joined back to the parent        | Nothing: a join on every read, per-language DDL  |
| Airtable, Notion | nothing native; users add one column per language by hand                          | Nothing: this is the pain the option removes     |

### What is covered, and the limits

The stories cover the two plain text types, reads resolved through one fallback rule shared with `$t:`, writes per language through the API, the console and public forms, seeds and exports, toggling the option and editing the language list, and filter, sort and search with the limits below.

- **Filter and sort follow the default language**, so a reader browsing a sorted list in the second language sees it ordered by the first. Search looks in every language.
- **A formula, a rollup or a row-level permission condition cannot read a translatable field**: a stored or generated value cannot change with the request's language.
- **A lookup carries the map** and resolves at read with the same rule, so a lookup and its source never disagree.
- **Select-option labels are not record content.** Translating them is a `$t:` concern on authored config.
- **Machine translation is an AI step.** An `ai` step with the `translate` operator fills a record's other languages from its default one, keeping what a person wrote (`-011`).

**Machine outputs.** Realtime events and the MCP record tools carry the full map by the same rule as webhooks, and an automation template prints a translatable field in the default language unless it names one (`{{trigger.data.record.name.fr}}`). A language removed from `languages` leaves every one of these outputs.

**A unique value per language (`-012`).** A translatable `single-line-text` may also be `unique`, and then it is unique within each language, never across them: two live records cannot share a French value, while a French and an English value may be spelled the same. This is what a slug written once per language needs, and a collection page can read its address from such a field in every language (`US-PAGES-COLLECTION-PAGES`). A `long-text` stays refused, and so does a table-level `unique` entry naming a translatable field. The criteria this adds to `-001`, `-003`, `-004` and `-007` sit in those stories, beside the behaviour they extend.

**What the specs do not cover, and why.** There is no anonymise action: a record is erased or edited, so a translatable value is never blanked to `{}` by one. If such an action is added, it sets a translatable value to `NULL`, the one spelling of an absent value.

---

## US-I18N-RECORD-CONTENT-001: Declare a translatable field

**As a** developer,
**I want to** mark a text field as translatable,
**so that** each record keeps that field's value in every language my app declares.

### Configuration

```yaml
languages:
  default: en
  supported:
    - { code: en, label: English }
    - { code: fr, label: Français }
tables:
  - id: 1
    name: products
    fields:
      - { id: 1, name: sku, type: single-line-text, required: true }
      - { id: 2, name: name, type: single-line-text, required: true, translatable: true }
      - { id: 3, name: description, type: long-text, translatable: true }
```

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                                                                                                                  | Status |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-I18N-RECORD-CONTENT-001 | A translatable `single-line-text` and a translatable `long-text` are each stored in one column holding a map from language code to text, a `jsonb` column on PostgreSQL, while an untranslatable text field keeps its text column                                                                          | ✅     |
| APP-I18N-RECORD-CONTENT-002 | A translatable field that is also `writeOnly` is refused when the config is read, and the refusal names the field and `writeOnly`                                                                                                                                                                          | ✅     |
| APP-I18N-RECORD-CONTENT-003 | A translatable `single-line-text` that is also `unique` is accepted; a translatable `long-text` that is also `unique` is refused, naming the field, `translatable`, `unique` and `long-text`; and a table `unique` entry naming a translatable field is refused, naming the table, the entry and the field | ✅     |
| APP-I18N-RECORD-CONTENT-004 | A translatable `long-text` that is also `fullTextSearch` is refused, naming the field and `fullTextSearch`                                                                                                                                                                                                 | ✅     |
| APP-I18N-RECORD-CONTENT-005 | A translatable field is refused in an app that declares one language, or none, and the refusal says two languages are needed                                                                                                                                                                               | ✅     |
| APP-I18N-RECORD-CONTENT-006 | A per-language `default` fills each language of a new record that leaves the field out, and a string `default` fills the default language only                                                                                                                                                             | ✅     |
| APP-I18N-RECORD-CONTENT-007 | A per-language `default` is refused on a field that is not translatable, and on a translatable field when it names a language the app does not declare                                                                                                                                                     | ✅     |
| APP-I18N-RECORD-CONTENT-023 | When a table is rebuilt at boot for a user list column or a user foreign key on SQLite, a create that omits a translatable field still gets its string `default` as its default-language value                                                                                                             | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts` (`TranslatableOptionSchema`), `src/domain/models/app/tables/fields/field-types/text/long-text-field.ts`
- **E2E Spec**: `specs/internationalization/record-content/declare-a-translatable-field.spec.ts`

---

## US-I18N-RECORD-CONTENT-002: Read in the active language

**As a** developer,
**I want to** serve each reader a translatable field as one string in their language,
**so that** a page, a mobile client or an integration shows content without handling maps unless it asks for them.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                   | Status |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-I18N-RECORD-CONTENT-001 | `?lang=fr` returns each translatable field as its French string, on the list and on a single record, and `?lang=en` returns the English one                                                 | ✅     |
| API-I18N-RECORD-CONTENT-002 | Without `lang`, the `Accept-Language` header picks the first declared language it names, and a request naming none of them, or sending no header, reads the default language                | ✅     |
| API-I18N-RECORD-CONTENT-003 | A field with no value in the active language reads its `languages.fallback` value, else its default-language value, and an undeclared `lang` is read as if it were absent                   | ✅     |
| API-I18N-RECORD-CONTENT-004 | `?lang=*` returns each translatable field as its whole map, every stored language included, and leaves the untranslatable fields as they are                                                | ✅     |
| API-I18N-RECORD-CONTENT-005 | A response holding resolved values says which language it served in `Content-Language` and sends `Vary: Accept-Language`                                                                    | ✅     |
| API-I18N-RECORD-CONTENT-006 | A lookup of a translatable field reads in the active language, the same string its source record reads, and carries the map under `?lang=*`                                                 | ✅     |
| API-I18N-RECORD-CONTENT-007 | The label of a related record taken from a translatable field, asked for with `labels=`, reads in the active language                                                                       | ✅     |
| APP-I18N-RECORD-CONTENT-008 | A page shows a translatable field in the page's own language, `/fr/` in French and `/en/` in English, and a record with no French value shows its default-language value on the French page | ✅     |
| API-I18N-RECORD-CONTENT-020 | A saved view's records read each translatable field in the active language, from `lang` or `Accept-Language`, name it in `Content-Language`, and return the maps under `lang=*`             | ✅     |
| APP-I18N-RECORD-CONTENT-022 | Kanban and gallery cards bound to a table show a translatable field in the page's language whatever the browser prefers, and the console shows the default language                         | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts` (`TranslatableOptionSchema`), `src/domain/models/api/tables/params.ts` (`lang`)
- **E2E Spec**: `specs/internationalization/record-content/read-in-the-active-language.spec.ts`

---

## US-I18N-RECORD-CONTENT-003: Write per language through the API

**As a** developer,
**I want to** write one language of a translatable field without losing the others,
**so that** a translator, an editor and an import can each fill their part of the same record.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                                                                                     | Status |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-I18N-RECORD-CONTENT-008 | A plain string writes the active language: a create with no `lang` stores the default language, and an update with `?lang=fr` adds the French value and keeps the English one                                                                                                 | ✅     |
| API-I18N-RECORD-CONTENT-009 | An object merges by language: the languages it names are replaced, the others kept, and a language set to `null` is removed from the map                                                                                                                                      | ✅     |
| API-I18N-RECORD-CONTENT-010 | An object naming a language the app does not declare, or holding a value that is not a string, is answered `400` naming the field, and nothing is written                                                                                                                     | ✅     |
| API-I18N-RECORD-CONTENT-011 | An empty string removes that language from the map, so an absent translation has one spelling                                                                                                                                                                                 | ✅     |
| API-I18N-RECORD-CONTENT-012 | On a `required` translatable field, a create holding no default-language value is answered `400`, and a create holding only the default-language value is accepted                                                                                                            | ✅     |
| API-I18N-RECORD-CONTENT-013 | An import record carrying `name` fills the default language and one carrying `name.fr` fills French, the way the columns of a CSV file arrive                                                                                                                                 | ✅     |
| API-I18N-RECORD-CONTENT-027 | On a `unique` translatable field, a create or an update taking a value another live record holds in the same language is answered `409` `CONFLICT`, naming the field and the language (`slug (fr)`), and writes nothing, while the same value in another language is accepted | ✅     |
| API-I18N-RECORD-CONTENT-028 | A plain string written with `?lang=fr` to a `unique` translatable field is compared with French values only: it is accepted when only an English value matches it, and refused naming `slug (fr)` when a French value does                                                    | ✅     |
| API-I18N-RECORD-CONTENT-029 | A write taking a value held in that language by a record the caller may not read is answered the `404` a write out of her reach gets, body for body, and writes nothing, while a caller who reads that record gets the `409`                                                  | ✅     |
| API-I18N-RECORD-CONTENT-030 | A batch create one of whose records takes a value another record holds in the same language is answered `409` and stores none of the batch                                                                                                                                    | ✅     |
| API-I18N-RECORD-CONTENT-031 | A value held in a language only by a record in the trash can be taken again, and restoring that record is then answered `409`, naming the field and the language, leaving it in the trash                                                                                     | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts` (`TranslatableOptionSchema`)
- **E2E Spec**: `specs/internationalization/record-content/write-per-language-through-the-api.spec.ts`

---

## US-I18N-RECORD-CONTENT-004: Edit per language in the console and in public forms

**As a** business admin,
**I want to** edit each language of a record in the console and on the app's own pages, and let a visitor answer a form in theirs,
**so that** translating content needs no API call and a visitor's words land in the language they wrote them in.

A write made from one of the app's pages — an edit form, a form placed with `formRef`, a bulk action — fills the language of the page it was served on: an editor working under `/en/` writes English and leaves every other language as it was, and on the unprefixed page she writes the language that page was shown to her in: the default language, or, when `detectBrowser` is on, the one her browser asked for. The language she reads is the language she writes.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                                          | Status |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-I18N-RECORD-CONTENT-009 | The console's record drawer shows a translatable field with one tab per declared language, each holding that language's value, and saving an edit made in the French tab keeps the English value                                   | ✅     |
| APP-I18N-RECORD-CONTENT-010 | A public form answered in French stores the answer to a translatable field as its French value                                                                                                                                     | ✅     |
| APP-I18N-RECORD-CONTENT-026 | A public form answered in French, giving a `unique` translatable field a value another record holds in French, shows the error under that field and stores nothing, while a value another record holds only in English is accepted | ✅     |
| APP-I18N-RECORD-CONTENT-033 | A page form under `/en/` saves the edit of a translatable field as its English value and keeps the French one, while the same form on the default-language page saves French                                                       | ✅     |
| APP-I18N-RECORD-CONTENT-034 | A page form under `/en/` creating a record stores a translatable field as its English value, and on the default-language page as its French value                                                                                  | ✅     |
| APP-I18N-RECORD-CONTENT-035 | A bulk update run from a list page under `/en/` writes a translatable field as its English value and keeps the French one                                                                                                          | ✅     |
| APP-I18N-RECORD-CONTENT-036 | With browser detection on, a page form on the unprefixed page served in English saves the edit of a translatable field as its English value and keeps the French one                                                               | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts` (`TranslatableOptionSchema`)
- **E2E Spec**: `specs/internationalization/record-content/edit-per-language-in-the-console.spec.ts`

---

## US-I18N-RECORD-CONTENT-005: Seed a string or a map

**As a** developer,
**I want to** seed a translatable field with a string or with a value per language,
**so that** a bilingual catalogue starts populated, and a typo in a language code is caught before it is loaded.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                               | Status |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-I18N-RECORD-CONTENT-011 | A seed value written as a string fills the default language, and one written as a map fills each language it names                      | ✅     |
| APP-I18N-RECORD-CONTENT-012 | `sovrium validate` refuses a seed file whose map names a language the app does not declare, naming the file, the field and the language | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts` (`TranslatableOptionSchema`)
- **E2E Spec**: `specs/internationalization/record-content/seed-a-string-or-a-map.spec.ts`

---

## US-I18N-RECORD-CONTENT-006: Machine outputs carry the full map

**As a** developer,
**I want to** receive every language of a translatable field in exports, the GDPR export, webhooks, realtime events, the MCP record tools and automation templates,
**so that** a backup, a data-access request or an integration never receives a value with the other languages lost.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                           | Status |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-I18N-RECORD-CONTENT-014 | The JSON export carries each translatable field as its map, and the CSV export gives it one column per declared language, `name.en` and `name.fr`                                                                   | ✅     |
| API-I18N-RECORD-CONTENT-015 | A user's GDPR export carries the full map of each translatable field on the records she authored, and erasing her account deletes those rows                                                                        | ✅     |
| API-I18N-RECORD-CONTENT-016 | A webhook fired by a create carries the translatable field as its full map, whatever language the write was made in                                                                                                 | ✅     |
| API-I18N-RECORD-CONTENT-023 | A realtime change event carries a translatable field as its full map, whatever language the write was made in                                                                                                       | ✅     |
| API-I18N-RECORD-CONTENT-024 | The MCP list and read tools return a translatable field as its full map, and the create and update tools write a map, merged by language                                                                            | ✅     |
| API-I18N-RECORD-CONTENT-025 | In an automation template, a translatable field of the trigger record prints its default-language value (`{{trigger.data.record.name}}`), and naming a language prints that one (`{{trigger.data.record.name.fr}}`) | ✅     |
| API-I18N-RECORD-CONTENT-026 | Once a language is removed from `languages`, its values leave the JSON and CSV exports, webhooks and the GDPR export, while staying stored                                                                          | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts` (`TranslatableOptionSchema`)
- **E2E Spec**: `specs/internationalization/record-content/machine-outputs-carry-the-full-map.spec.ts`

---

## US-I18N-RECORD-CONTENT-007: Turn translatable on or off, add or remove a language

**As a** developer,
**I want to** change my mind about which fields are translatable and which languages my app speaks,
**so that** a monolingual app can grow a second language without losing its data, and back.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                                                                             | Status |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-I18N-RECORD-CONTENT-013 | Turning `translatable` on keeps every stored value as the default-language value of its new map, on SQLite and on PostgreSQL                                                                                                                                          | ✅     |
| APP-I18N-RECORD-CONTENT-014 | Turning `translatable` off without `allowDestructive` is refused at boot, naming the field, and leaves every language of every row in place                                                                                                                           | ✅     |
| APP-I18N-RECORD-CONTENT-015 | Turning `translatable` off with `allowDestructive` keeps each row's default-language value, else its first non-empty value, on SQLite and on PostgreSQL                                                                                                               | ✅     |
| APP-I18N-RECORD-CONTENT-016 | Adding a language changes no column: every stored value is kept, and the new language can be written and read at once                                                                                                                                                 | ✅     |
| APP-I18N-RECORD-CONTENT-017 | Removing a language prints a warning in `sovrium migrate --dry-run` naming the language and the fields holding values in it; once removed, those values stay stored but are neither served nor writable                                                               | ✅     |
| APP-I18N-RECORD-CONTENT-027 | Making a translatable field `unique` over live records sharing a value in one language is refused, by `sovrium migrate --dry-run` and at boot, listing the value, its language and the ids holding it, and changes nothing                                            | ✅     |
| APP-I18N-RECORD-CONTENT-028 | Turning `translatable` on for a `unique` field replaces its unique index with one per declared language, the stored values becoming default-language values, on SQLite and on PostgreSQL                                                                              | ✅     |
| APP-I18N-RECORD-CONTENT-029 | Turning `translatable` off on a `unique` field whose collapsed values would collide is refused, even with `allowDestructive`, listing the value and the ids holding it, and every language of every row stays in place                                                | ✅     |
| APP-I18N-RECORD-CONTENT-030 | Declaring again a removed language whose kept values collide on a `unique` translatable field is refused, listing the value, the language and the ids holding it                                                                                                      | ✅     |
| APP-I18N-RECORD-CONTENT-031 | Removing a language drops the unique index of that language, and its kept values are no longer held unique                                                                                                                                                            | ✅     |
| APP-I18N-RECORD-CONTENT-032 | A boot with an unchanged config keeps the per-language unique indexes without recreating them, and creates again one missing from the database                                                                                                                        | ✅     |
| APP-I18N-RECORD-CONTENT-037 | Renaming a `unique` text field and turning `translatable` on in the same config edit converts its column, each stored value becoming the default-language value of its map, and replaces its unique index with one per declared language, on SQLite and on PostgreSQL | ✅     |
| APP-I18N-RECORD-CONTENT-038 | Renaming a plain text field and turning `translatable` on in the same config edit converts its column, so the field is read and written as a language map, on SQLite and on PostgreSQL                                                                                | ✅     |
| APP-I18N-RECORD-CONTENT-039 | On PostgreSQL, the `sovrium migrate --dry-run` plan of an edit that renames a `unique` text field and turns `translatable` on lists the rename, then the conversion of the column to a language map, before any per-language index                                    | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts` (`TranslatableOptionSchema`)
- **E2E Spec**: `specs/internationalization/record-content/turn-translatable-on-or-off-add.spec.ts`
- **A rename in the same edit** (037-039): the translatable toggle of a renamed field is applied before the per-language indexes are built. A rename with no translatable change follows the plan held by `specs/migrations/schema-evolution/field-identity-across-config-edits.spec.ts`.

---

## US-I18N-RECORD-CONTENT-008: Filter, sort and search a translatable field

**As a** developer,
**I want to** filter, sort, search and index a translatable field, and get a clear refusal where that cannot work yet,
**so that** a bilingual table is as usable as a monolingual one, with its limits stated rather than discovered.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                        | Status |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-I18N-RECORD-CONTENT-017 | A filter on a translatable field matches its default-language value, whatever the active language                                                                | ✅     |
| API-I18N-RECORD-CONTENT-018 | A sort on a translatable field orders records by their default-language value, whatever the active language                                                      | ✅     |
| API-I18N-RECORD-CONTENT-019 | A search with `q` finds a record by a word of any of its languages                                                                                               | ✅     |
| APP-I18N-RECORD-CONTENT-018 | A translatable field a view filters on gets one derived index per declared language on PostgreSQL                                                                | ⏳     |
| APP-I18N-RECORD-CONTENT-019 | A formula naming a translatable field is refused when the config is read, naming the formula and the field                                                       | ✅     |
| APP-I18N-RECORD-CONTENT-020 | A rollup reading a translatable field of a related table is refused, naming the rollup and the field                                                             | ✅     |
| APP-I18N-RECORD-CONTENT-021 | A row-level permission condition naming a translatable field is refused, naming the table and the field                                                          | ✅     |
| API-I18N-RECORD-CONTENT-021 | A saved view's filter on a translatable field matches its default-language value, on the view's records route and on the records list read through the view      | ✅     |
| API-I18N-RECORD-CONTENT-022 | On SQLite, a filter and a sort on a translatable field follow its default-language value and a search finds a record by a word of any language, as on PostgreSQL | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts` (`TranslatableOptionSchema`)
- **E2E Spec**: `specs/internationalization/record-content/filter-sort-and-search-a-translatable.spec.ts`

---

## US-I18N-RECORD-CONTENT-011: Translate records with an AI step

**As a** developer of a multilingual catalogue,
**I want to** have each new or changed record translated into my other languages by an automation step that follows my glossary, my terms never translated, my formality and my tone,
**so that** every product reads well in French and German the moment it is written in English, without paying twice for a text that has not changed, and without losing a translation a person corrected.

### Configuration

```yaml
languages:
  default: en
  supported:
    - { code: en, label: English }
    - { code: fr, label: Français }
  translation:
    tone: Warm and plain; short sentences.
    formality: informal
    glossary:
      - term: linen
        translations: { fr: lin }
        note: The fabric, never bed linen.
    exclude: [Atelier Lumen]
tables:
  - id: 1
    name: products
    fields:
      - { id: 1, name: name, type: single-line-text, translatable: true }
      - { id: 2, name: description, type: long-text, translatable: true }
      - { id: 3, name: sku, type: single-line-text }
automations:
  - name: translate-products
    trigger: { type: record-created, table: products }
    actions:
      - name: translateProduct
        type: ai
        operator: translate
        props:
          table: products
          record: '{{trigger.data.record.id}}'
```

### Behavior

1. **What it translates.** The translatable fields of one record (all of them, or `fields`), from `from` (the default language unless named) into `to` (every other declared language unless named), written through the record write path as the automation's run-as identity and merged by language.
2. **What it sends, and to whom.** One call per field and target language that is not reused, to the instance's provider through the provider precedence resolver: the source text, the two language names, the table's and the field's names, the tone, the formality for that language, the glossary entries whose term occurs in the source text and the excluded terms that occur in it. Never any other field's value, any other record, the record's id, account or session data, a `$env` value or a connection's secret.
3. **The previous translation is reused.** While a field's source text and the settings applied are unchanged and the stored value is still the one the step wrote, the step reuses it and makes no call, under `replace: all` too. It keeps hashes of the source, of the settings (the tone, the formality, the glossary entries and exclusions sent, and the model asked: the operator's `AI_MODEL`, else the provider's default) and of the value it wrote, never the text, keyed by the record, the field and the language, never by the app's name: a renamed app, table or field keeps it. The translations a run writes and their memory are committed together.
4. **A person's translation is kept, with its reason.** A stored value the step cannot vouch for is kept, unless `replace: all`, and reported in `kept` with its `reason`: "changed since the step wrote it", or "not written by the step" when the step holds no memory for it.
5. **The memory ends with its record.** Every way the engine removes a record for good deletes its memory in the same transaction: a permanent delete of one record or many, a bulk delete on a table keeping no trash, the trash's purge, a retention sweep, an account's erasure, `sovrium seed` replacing a table's rows. A sweep at start and a daily one delete the memory of records that left otherwise (a foreign-key cascade, SQL written directly); the migration that stops declaring a table or a translatable field deletes theirs.
6. **The settings are enforced.** A translation that changes an excluded term occurring in the source, or does not use a glossary term's translation where the source uses the term, is not written; the others are.
7. **Limits and cost.** `maxCharacters` (default 20,000) caps the source characters a run sends, and a run waits at most 120 seconds on the provider: what is not yet asked then is skipped, 'time limit reached: 120 seconds'. The step's output reports `translated`, `reused`, `kept` and `skipped` (each a list of `{ field, language }`, a skip with its reason: "no source text", 'too long: 25000 characters over the 20000 limit', 'excluded term changed: "Atelier Lumen"', 'glossary term not used: "linen" must be "lin"'), `calls` and `characters`.
8. **Nothing written, nothing started.** A run that changes nothing writes nothing, so an automation on record updates that translates the record that started it runs once more and stops.
9. **Refused at load**:
   - 'Step "translateProduct" translates records, but the app declares no languages: add a languages block with at least two languages.'
   - 'Step "translateProduct" translates from "de", which is not one of the app's languages (en, fr).'
   - 'Step "translateProduct" of automation "translate-product" and step "translateProduct" of automation "translate-from-french" both translate field "name" of table "products" into "de" from different languages ("en" and "fr"): translate it from one language, or translate other fields or languages.'
   - 'Step "translateProduct" translates table "products", which has no translatable field: mark a single-line-text or long-text field translatable: true.'
   - 'Step "translateProduct" translates field "sku" of table "products", which is not translatable: mark it translatable: true, or remove it from fields.'
   - 'Step "translateProduct" translates into "de", which is not one of the app's languages (en, fr).'
   - 'Step "translateProduct" translates from "en" into "en": remove en from to.'

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                                                                                                                                | Status |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-I18N-RECORD-CONTENT-040                     | A record created in English is translated into French by the step, reads in French, and the provider receives its source text with the tone, the formality, the glossary entry and the excluded term it uses, and no other field's value | ✅     |
| APP-I18N-RECORD-CONTENT-041                     | A second run on an unchanged record makes no call and is reported reused; a changed source is translated again; a value a person corrected is kept, unless the step replaces all                                                         | ✅     |
| APP-I18N-RECORD-CONTENT-042                     | A translation that changes an excluded term or leaves out a glossary term's translation is not written and is reported skipped with its reason, while the record's other field is written                                                | ✅     |
| APP-I18N-RECORD-CONTENT-043                     | A field longer than the run's character limit is not sent and is reported skipped as too long                                                                                                                                            | ✅     |
| APP-I18N-RECORD-CONTENT-044                     | A translate step in an app with no languages, on a field that is not translatable, into an undeclared language, or from a language it also translates into is refused at load, naming why                                                | ✅     |
| APP-I18N-RECORD-CONTENT-045                     | A record's unchanged translations are still reused after the app and its table are renamed, and a value the step cannot vouch for is reported kept with its reason                                                                       | ✅     |
| APP-I18N-RECORD-CONTENT-046                     | A permanent delete of many records deletes their translation memory, as a permanent delete of one does                                                                                                                                   | ✅     |
| APP-I18N-RECORD-CONTENT-047                     | A translate step translating from an undeclared language is refused at load, naming the language and the app's languages                                                                                                                 | ✅     |
| APP-I18N-RECORD-CONTENT-048                     | Two translate steps writing the same field and language from different languages are refused at load, each named with its automation, even when both steps share a name                                                                  | ✅     |
| APP-I18N-RECORD-CONTENT-049                     | A failed run whose writes are undone undoes its translation as one of them, then the product it created, and the product's translation memory goes with it                                                                               | ✅     |
| APP-I18N-RECORD-CONTENT-AI-TRANSLATE-REGRESSION | A catalogue's products are translated as they are written, reused, corrected by a person, refused by the glossary, and every refusal holds                                                                                               | ✅     |

### Unit contracts (no new spec)

- Under `ECO_AI_PROVIDER_PRECEDENCE=local-only` with no local provider, the step fails with the resolver's refusal and makes no call.
- The hashes a record's translations keep are hard-deleted with the record, on erasure and on the trash's purge.
- The settings hash covers the tone, the formality for the language, the glossary entries and exclusions sent and the model asked (the operator's `AI_MODEL`, else the resolved provider's default): changing any of them translates again.
- The translations a run writes and their memory are committed together: a memory that cannot be written leaves every translation unwritten and fails the step, "The translation memory could not be written, so no translation was written."
- The memory is deleted in the transaction that removes its record on every path: a permanent delete of one or many, a bulk delete on a table keeping no trash, the trash's purge, a retention sweep, an erasure and `sovrium seed`'s replacement of a table's rows (which deletes the rows' AI-field statuses too). The sweep at start and the daily one delete the memory of records the table no longer holds and keep that of a record in the trash; a migration that renames a table or a field renames its memory, and one that stops declaring them deletes it.
- A run waits at most 120 seconds on the provider; the fields and languages not yet asked are reported skipped, 'time limit reached: 120 seconds', and what was translated is written.
- `calls` and `characters` count every request sent to the provider, answered or cut by the time limit, and `maxCharacters` counts the characters of a cut request too.
- Undoing a run's translation restores, for each language it restores, the memory as it was before the run: a language the run translated for the first time has no memory afterwards, and one it translated again has its earlier memory back, so the next run reuses, keeps or translates exactly as it would have. Undoing a run's creation of a record deletes the record's translation memory and AI-field statuses in the same transaction.
- A provider failure fails the step and writes nothing.
- A plain stored string is the default language's value: with `from` naming another language, it is no source text.
- No request to an AI provider carries a trace context header (`traceparent`, `tracestate`, `b3`, `x-b3-*`).
- A translation is stored as plain text and drawn escaped; the settings are checked by presence (each excluded term once unchanged, each glossary translation once).

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/ai/translate.ts`, `src/domain/models/app/languages/translation-settings.ts`
- **E2E Spec**: `specs/internationalization/record-content/translate-records-with-an-ai-step.spec.ts`

---

## US-I18N-RECORD-CONTENT-012: A translatable slug, unique in each language

**As a** developer,
**I want to** declare one translatable slug field and make it `unique`,
**so that** each language's address of a record is held by that record alone, without a second field per language.

### Configuration

```yaml
languages:
  default: en
  supported:
    - { code: en, label: English }
    - { code: fr, label: Français }
tables:
  - id: 1
    name: places
    fields:
      - { id: 1, name: name, type: single-line-text, required: true, translatable: true }
      - { id: 2, name: slug, type: single-line-text, translatable: true, unique: true }
```

Uniqueness holds within each language, never across languages: `{ fr: menu }` and `{ en: menu }` may both exist, on one record or on two, because `/fr/menu` and `/en/menu` are different addresses. A record with no value in a language holds nothing there, and any number of records may hold nothing. Values compare exactly, as for any `unique` field, and a value held only by a record in the trash can be used again.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                                                                                                                    | Status |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-I18N-RECORD-CONTENT-024 | A `unique` translatable field gets one unique index per declared language, `places_slug_en_key` and `places_slug_fr_key`, over live records only, on SQLite and on PostgreSQL, and no second index beside them                                                                                               | ✅     |
| APP-I18N-RECORD-CONTENT-025 | Two live records cannot hold the same value in the same language, while the same value in two languages is accepted on one record and across records, records with no value in a language never collide, values compare exactly, and a value held only in the trash is accepted, on SQLite and on PostgreSQL | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts` (`TranslatableOptionSchema`)
- **E2E Spec**: `specs/internationalization/record-content/a-translatable-slug-unique-in-each.spec.ts`

---

## Not covered

Two parts of translatable content are not built, and have no criteria:

- **US-I18N-RECORD-CONTENT-009 — Translatable rich text**: `rich-text` does not take `translatable`.
- **US-I18N-RECORD-CONTENT-010 — Per-language addressing, active-language sort and the console's language switcher**: a formula, a rollup or a condition cannot name one language, and filter and sort follow the default language.

---

## Regression Tests

| Spec ID                                           | Workflow                                                                                                                                 | Status |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `APP-I18N-RECORD-CONTENT-SCHEMA-REGRESSION`       | A developer declares translatable fields and meets every field-level refusal                                                             | ✅     |
| `API-I18N-RECORD-CONTENT-READ-REGRESSION`         | A catalogue is read in English, in French, through fallbacks, as maps, through a saved view, on a page and on cards                      | ✅     |
| `API-I18N-RECORD-CONTENT-WRITE-REGRESSION`        | A catalogue is written per language through the API and an import                                                                        | ✅     |
| `APP-I18N-RECORD-CONTENT-EDIT-REGRESSION`         | A record is edited per language in the console, and a form answered in French                                                            | ✅     |
| `APP-I18N-RECORD-CONTENT-SEED-REGRESSION`         | A catalogue project is validated, then seeded with strings and maps                                                                      | ✅     |
| `API-I18N-RECORD-CONTENT-OUTPUTS-REGRESSION`      | A catalogue is exported, sent by webhook, read in realtime, by MCP and by automations, loses a language, is exported for GDPR and erased | ✅     |
| `APP-I18N-RECORD-CONTENT-MIGRATION-REGRESSION`    | A field is made translatable, given a language, loses one, and turned off                                                                | ✅     |
| `API-I18N-RECORD-CONTENT-QUERY-REGRESSION`        | A bilingual catalogue is filtered, sorted, searched and refused                                                                          | ✅     |
| `APP-I18N-RECORD-CONTENT-UNIQUE-REGRESSION`       | A bilingual guide's slugs are held unique in each language, on both engines                                                              | ✅     |
| `APP-I18N-RECORD-CONTENT-AI-TRANSLATE-REGRESSION` | A catalogue's products are translated as they are written, reused, corrected by a person and refused by the glossary                     | [ ]    |

---
