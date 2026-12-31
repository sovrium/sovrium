# ADR 052: Translatable record content as a per-field translations map

**Status**: Accepted. Amended by A1 below.
**Amendment A1**: Accepted (2026-10-26), ratified by the founder
**Date**: 2026-10-25
**Decision Makers**: Founder + Architecture Review
**Related**: [ADR-030 — Drizzle v1 migration folders](./030-drizzle-v1-migration-folders.md) (the dual-dialect DDL this ADR alters) · [ADR-035 — documentation co-located with code](./035-documentation-co-located-with-code.md) (the option ships with its annotation) · [ADR-039 — config stability on 0.x](./039-config-stability-on-0x.md) (an additive option) · `src/domain/models/app/languages/translation-resolver.ts` (the `$t:` fallback rule this ADR reuses) · `docs/architecture/patterns/pre-launch-security-checklist.md` (S5)

---

## Context

An app declares `languages` (`default`, optional `fallback`, the supported list), and
every string the app AUTHORS can be translated: `$t:` keys in pages, the interpreter's
own UI strings, the console labels. The data the app's USERS write cannot. A product
catalogue, a blog, an FAQ or an event list in two languages has no home for "the same
title in French and in English" short of duplicating the row or the field, and either
duplicate breaks lookups, search, forms and GDPR coverage in its own way.

The starter-app programme needs a bilingual content table on day one, so this is the
first gap it must close.

**What others do** (research basis for the decision):

| Product          | Model                                                                              | Verdict                                         |
| ---------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------- |
| Payload CMS      | `localized: true` on a field; the stored value is a locale-keyed object            | Adopted shape                                   |
| Contentful       | every field value is a per-locale map; the delivery API resolves one locale or `*` | Adopted wire model (`?lang=*`)                  |
| Directus, Strapi | a translations side table / one row per locale, joined back to the parent          | Rejected: joins on every read, per-language DDL |
| Airtable, Notion | nothing native; users add one column per language by hand                          | Rejected: what users do today, and what hurts   |

**Options considered**: (D1) one row per language; (D2) a side table of
`(record, field, lang, value)`; (D3) one physical column per language; (D4) a per-field
map stored in the field's own column. The founder chose **D4** on 2026-10-25 and
accepted the thirteen recommended decision points below as written.

## Decision

### D1 — Storage: a JSON map in the field's own column

- **PostgreSQL**: the column is `jsonb`. **SQLite**: the column stays `TEXT` with a
  `CHECK (json_valid(<col>))`.
- The value is `{ "fr": "…", "en": "…" }`. Keys are declared language codes only;
  an empty string is dropped from the map on write, so "absent" has one spelling.
- A side table (D2) and a column per language (D3) are rejected: the first adds a join
  to every read and a second place GDPR export and erasure must cover; the second makes
  adding a language a DDL migration on every table that uses it.

### D2 — The option: `translatable: true` on the field

- One shared `TranslatableOptionSchema`, following the `WriteOnlyOptionSchema`
  precedent (`src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts`,
  reused by `long-text-field.ts`).
- **Refused at validation** with `writeOnly`, `unique` and `fullTextSearch`, and when
  the app declares fewer than two languages. Each refusal names the field and the
  conflicting option.
  - **Amended by A1 (Accepted 2026-10-26); implementation pending**:
    [A1](#amendment-a1--unique-on-a-translatable-field-unique-within-each-language-accepted-2026-10-26)
    lifts the `unique` refusal for `single-line-text`, meaning unique within each language. The
    code still refuses the pair until A1's implementation lane ships.
- `required: true` means **the default-language value is present**; other languages
  may be missing.
- `default` accepts a string (the default-language value) or a map.

### D3 — Which field types

- **MVP**: `single-line-text` and `long-text`.
- **P2**: `rich-text` (its sanitiser runs per language value).
- **Never**: `select` (its labels are a separate story, D12), `email`, `url`, `number`
  — values that are not prose and must not differ by language.

### D4 — The wire shape

- **Resolved by default**: a read returns a plain string, resolved through
  **active language → `languages.fallback` → `languages.default`**.
- **`?lang=*`** returns the maps unresolved.
- **Machine outputs always carry full maps**: webhooks, realtime events, automation
  trigger data, the MCP record tools, CSV and JSON export, and GDPR export. A consumer
  that is not a reader in one language never receives a lossy value.
- **Automations**: `{{record.title}}` resolves to the default language;
  `{{record.title.fr}}` addresses one language.
- Responses carrying resolved values send `Content-Language` and
  `Vary: Accept-Language`.

### D5 — The active language

- **API**: `?lang=` → `Accept-Language` matched against the declared languages →
  `languages.default`.
- **Pages**: the page's own resolved language (the same one `$t:` uses).
- **Console**: the default language in the MVP; a language switcher comes in P2.

### D6 — Lookups carry the map

A lookup of a translatable field carries the map through and resolves at read, with the
same rule as D4, so a lookup and its source never disagree.

### D7 — Formulas, rollups and conditions are refused in the MVP

A formula, rollup or condition that references a translatable field is **refused at
validation**: stored and generated columns cannot vary per request. P2 adds explicit
`{field.lang}` addressing, which names one language and is therefore computable.

### D8 — Filter and sort

- **MVP**: filter and sort run on the default-language expression —
  `col->>'<default>'` on PostgreSQL, `json_extract(col, '$.<default>')` on SQLite —
  built through the dialect seam, never as raw dialect SQL in a use-case.
- **P2**: the active language with a `COALESCE` fallback chain, and locale collation.
- With `indexed: true`, one expression index per declared language.

### D9 — Search

Every language value is concatenated into the field's searchable text
(`src/domain/models/app/tables/searchable-text-columns.ts`), so a search in either
language finds the record.

### D10 — Writes

- A **plain string** writes the active language and merges into the existing map.
- An **object** merges by key; `{ "<lang>": null }` removes that language.
- An **unknown language key** or a **non-string value** answers `400`.
- **Console drawer**: one tab per declared language.
- **Public forms**: write the visitor's language.
- **CSV import**: a `title` column fills the default language; `title.fr` / `title.en`
  columns fill each language.

### D11 — Turning it on and off, adding and removing a language

- **Off** collapses each map to its default-language value (else the first non-empty
  value), behind the existing destructive dry-run confirmation.
- **On** wraps existing values as `{ "<default>": value }`: PostgreSQL
  `ALTER … TYPE jsonb USING jsonb_build_object('<default>', <col>)`; SQLite a table
  rebuild, the same path every SQLite column-type change takes.
- **Adding a language** needs no DDL.
- **Removing a language** keeps its values in the maps (still exported, D4) and prints
  a dry-run warning; they are no longer served or writable.

### D12 — Select-option labels are out of scope

Translating a `select`'s option labels is a `$t:` concern on authored config, not record
content. It is a separate story.

### D13 — `ai-translate` is unchanged

The `ai-translate` action keeps its current contract. A P3 mode will fill the missing
languages of a map.

## Implementation anchors

- **One resolver**: a shared pure `resolveLocalized(map, lang, languages)` beside
  `src/domain/models/app/languages/translation-resolver.ts`, reusing
  `normalizeLanguageCode`, so `$t:` keys and record values share one fallback rule. It
  has a co-located unit test (ADR-010 presence rule).
- **One read hook**: `src/application/use-cases/tables/record-transformer.ts` resolves
  maps on the way out, plus
  `src/infrastructure/database/table-queries/query-helpers/related-label-helpers.ts`
  for the labels of related records. No other read path resolves.
- **Seed format**: a seed value is a string (the default language) or a map, validated
  by `sovrium validate` against the declared languages.
- **Dual dialect**: every JSON expression (D1, D8, D11) goes through the dialect seam
  held by `sovrium/no-dialect-specific-sql`; the SQLite `json_valid` check and the
  PostgreSQL `jsonb` type are both covered by the specs, never one dialect only.

## Security and GDPR (S5)

- **Export** carries the full map of every translatable field.
- **Erasure** hard-deletes the row, as for every other field.
- **Anonymise** sets the value to `NULL`, never `{}`: one spelling of "no value", the
  same one every other anonymised field uses.
- Resolved strings pass through the same output shaping as any text field
  (`src/domain/models/api/`); no raw map reaches a page renderer.

## Consequences

**Positive**

- One field, one column, one row: lookups, forms, search, export and erasure keep
  working with no new table to cover.
- Adding a language is a config change only.
- `$t:` and record content resolve with one rule, so a page never shows its chrome in
  one language and its content's fallback in another.

**Negative**

- Formulas, rollups and conditions over translatable fields wait for P2 (D7).
- Sort and filter follow the default language until P2 (D8), which a reader browsing in
  the second language will notice on a sorted list.
- Toggling the option on a populated SQLite table costs a table rebuild.

**Neutral**

- Every machine consumer receives maps (D4); integrations reading a translatable field
  must expect an object. The option is opt-in per field, so no existing field changes
  shape.

## MVP scope and ownership

- **User stories**: `-001` to `-008` in
  `docs/user-stories/as-developer/internationalization/record-content.md`, written by
  `product-specs-architect`.
- **Specs**: `specs/internationalization/record-content/`.
- The option's annotation and `*.docs.md` fragment ship in the GREEN commit (D1 of the
  docs-sync rule), not before.
- P2 (rich-text, `{field.lang}`, active-language sort with collation, the console
  switcher) and P3 (`ai-translate` fill mode) are separate stories.

## Alternatives

- **D1 — one row per language** (Strapi's model): rejected; relations, counts, unique
  constraints and every permission check would have to know which row is "the record".
- **D2 — a side table** (Directus): rejected; a join on every read, a second surface for
  GDPR export and erasure, and realtime events that must assemble two tables.
- **D3 — a column per language**: rejected; per-language DDL on every table and an open
  schema that changes when the operator edits `languages`.

## Review

2027-04-25, or when P2 (formula addressing and active-language sort) is scheduled.

---

## Amendment A1 — `unique` on a translatable field: unique within each language (Accepted, 2026-10-26)

**Status**: Accepted (founder, 2026-10-26). Proposed 2026-10-25 at the founder's request. Amends
D2 and D3; adds to D10/D11.

> **Ratified 2026-10-26 by the founder.** A1 is in force: `unique: true` is accepted on a
> translatable `single-line-text` field, meaning unique within each language, under the rules
> enumerated below.

A1 is in force as a decision; its implementation is a follow-up lane (A1.7). Until that lane
ships, the code still refuses `translatable` with `unique`, as D2 did before A1.

**Context.** D2 refuses `translatable` with `unique`. A bilingual site wants one `slug` field
holding `{ "fr": "cafe-du-coin", "en": "corner-cafe" }`, and wants each language's value to be a
URL no other record holds in that language. A collection page with a per-language slug map
(`slugField: { fr: slug_fr, en: slug_en }`) does this today with two plain `unique` fields; A1
lets one translatable field do it. Payload stores a localized unique field as one value per
locale, unique within it; Webflow localizes a CMS item's slug per locale.

### A1.1 — What `unique: true` means on a translatable field

- **Unique within each language, never across languages.** No two live records hold the same
  value under the same language key.
- The same value under two different keys is allowed, on one record or across records:
  `fr: "menu"` and `en: "menu"` coexist. This is the right rule for slugs. `/fr/menu` and
  `/en/menu` are different addresses, and a loanword or brand name is often spelled the same in
  both languages. A cross-language rule would refuse real data and protect no address.
- **"No value" never collides.** A language key that is missing (D1 drops empty strings on
  write, so empty is never stored) holds nothing, and any number of records may hold nothing in
  a language.
- **Comparison is exact**, as for a plain `unique` field: case-sensitive, no normalisation.
  Normalising a slug is the job of whatever writes it.
- **The trash does not count.** A value held only by a soft-deleted record can be reused, as for
  a plain `unique` field. Restoring that record answers the existing restore conflict.
- **Composite uniqueness stays refused.** A table-level `unique` / constraint entry naming a
  translatable field is still refused, naming the table, the entry and the field. A per-language
  composite is a separate decision.

### A1.2 — Which field types

- **`single-line-text` only.** It is the only type whose values are identifiers: slugs, codes,
  titles a site addresses.
- `long-text` keeps the D2 refusal. Uniqueness over prose is not a use case, and a btree index
  over long values is a hazard.
- `rich-text` (P2) is the same as `long-text`.
- The refusal names the field, `translatable`, `unique` and the field type.
- `writeOnly` and `fullTextSearch` stay refused as in D2.

### A1.3 — Storage

- **One UNIQUE expression index per declared language, on both dialects, limited to live
  rows.** This follows the precedent of plain `unique` fields, which are live-rows partial
  unique indexes on both engines.
  - PostgreSQL:
    `CREATE UNIQUE INDEX <table>_<field>_<code>_key ON public.<table> ((<col>->>'<code>')) WHERE deleted_at IS NULL`
  - SQLite:
    `CREATE UNIQUE INDEX <table>_<field>_<code>_key ON <table> (json_extract(<col>, '$."<code>"')) WHERE deleted_at IS NULL`
- **Missing language keys never collide.** `->>` and `json_extract` return `NULL` for a missing
  key, and both engines treat `NULL`s as distinct in a unique index. No extra predicate is
  needed for "no value".
- **Index names.** The `_key` suffix keeps these names apart from the non-unique
  `idx_<table>_<field>_<code>` indexes D8 builds for `indexed: true`. The name is parsed back to
  field and language for error mapping (A1.4). Language codes are two lowercase letters, so the
  name needs no quoting.
- When a field is both `indexed` and `unique`, the unique index serves the lookups and the
  `idx_…_<code>` index is not built. A plain field already works this way.
- **Every expression goes through the dialect seam** that `sovrium/no-dialect-specific-sql`
  holds. Both dialects are covered by the specs.
- **Convergence on an unchanged config.** The PostgreSQL boot fast path re-syncs no unique index
  when the stored checksum matches. A1's indexes must be reconciled by the same unique-index
  drift path as plain `unique` fields, on both engines.

### A1.4 — Errors

- A write that would take a value already held in that language is refused with the **existing
  taken-unique-value answer**:
  - the same status (`409`, code `CONFLICT`, the one unique-conflict wording);
  - the same `404` mask for a caller who cannot read the record holding the value;
  - the same batch rule (one clash refuses the whole batch);
  - the same form answer (the error drawn on the field).
- **What changes is attribution.** Where the answer names a field, it names the field and the
  language (`slug (fr)`), and only when the caller submitted that field. That is the existing
  guard against echoing columns the caller did not send.
- **The driver does not name the column itself.**
  - PostgreSQL reports the index name and a `Key ((slug ->> 'fr'::text))=…` detail.
  - SQLite reports `UNIQUE constraint failed: index '<name>'`.
  - So attribution is a reverse lookup of the `<table>_<field>_<code>_key` name against the
    table's translatable unique fields. It is never read out of the detail text.
- **Every road that writes the column** answers the same way: create, update (JSON and form),
  batch, upsert, import, seed, restore, and the public form, whose plain-string write fills the
  visitor's language (D10).

### A1.5 — Turning it on, adding and removing a language (D11 additions)

- **`unique` added to an existing translatable field, or a language added to a field that is
  already unique.** The dry run probes each affected language for duplicate values among live
  rows. If any value collides, it **refuses**, listing each colliding value with its language
  and the ids holding it. This is the destructive-gate pattern: nothing is written, and the
  operator cleans the data and runs again.
  - Adding a brand-new language normally finds nothing, because every record is empty in it.
  - The probe is still needed because D11 keeps a removed language's values. Re-adding that
    language can meet values that went unchecked while it was removed.
- **`translatable` turned on for a field that is already `unique`.** Wrapping as
  `{ "<default>": value }` cannot create a collision. The plain `<table>_<field>_key` index is
  dropped, and the per-language indexes are created in the same migration.
- **`translatable` turned off on a unique field.** Collapsing each map to its default-language
  value (else the first non-empty value) can make two records equal. The dry run computes the
  collapsed values. If any collide, it refuses with the list, the same as the probe above.
- **A language removed.** Its unique index is dropped. The values stay in the maps (D11) and are
  no longer enforced, served or writable. A later re-add is probed as above.

### A1.6 — Collection pages: `slugField` naming a translatable field

- **The plain-string form, `slugField: slug`, may name a translatable `single-line-text`
  field.**
  - In language L, the page resolves the record by `slug->>'L'` (the A1.3 index serves this
    lookup).
  - The record's address in language M is the M path filled with the record's M value.
  - The `hreflang` alternates, `x-default`, the language switcher and the sitemap all read **the
    same address computation as the per-language map form** (`recordLanguageAddresses`). That
    computation is extended to take a translatable field. There is no second pairing rule.
- **No fallback for slugs.** D4's fallback chain does **not** apply to slug resolution or to
  addresses. A record with no value in M has no page in M, and no alternate or sitemap entry
  points there, exactly as DEC-990 point 4 rules. The resolver reads the raw map. It never reads
  the D4-resolved string.
- **Path.** `path` may be a plain string (one `:slug` pattern, under each language's routing) or
  a per-language map. In a map, each language's path carries the same `:<field>` segment. The
  route's language is the page's resolved language (D5).
- **The two forms do not mix.** A per-language map entry naming a translatable field is refused
  at decode time, naming the page, the language and the field.
- **Uniqueness warns, matching DEC-990 point 6.** A translatable slug field without `unique` is
  accepted, with one `sovrium validate` warning naming the page and the field.

### A1.7 — Scope

A follow-up to the MVP of this ADR, in the starter programme. It needs:

- D1 storage and the per-language index machinery of D8, both shipped;
- DEC-990's per-language address computation.

It is specified and implemented as its own lane, after record-content lanes 3–4. A cut that
ships those lanes without A1 still refuses `translatable` with `unique`, as D2 says.

### Consequences

- **Positive.**
  - One field carries a per-language slug, and only one `unique` declaration applies to it.
  - Pairing, sitemap and alternates come free through the one address computation.
  - Adding a language costs an index and a dry-run probe, not a new column.
- **Negative.**
  - One unique index per language per unique translatable field.
  - Turning the option off on a unique field can be refused until the data is cleaned.
  - Error attribution needs a name-to-field-and-language lookup.
- **Neutral.**
  - The per-language map form stays, and is still the shape for two plain fields.
  - No wire shape changes.

### Alternatives

- **Unique across languages**: rejected. It refuses legitimate same-spelling slugs and protects
  no address.
- **Unique over the whole map**: rejected. Two records sharing `fr` but differing in `en` would
  pass, and the French address would be ambiguous.
- **An application-level check before write**: rejected. It races under concurrent writes, and
  every other `unique` in Sovrium is enforced by the database.
- **A generated column per language**: rejected for D3's reason (per-language DDL on every
  table).
- **Falling back to another language's slug**: rejected (A1.6, DEC-990 point 4).
