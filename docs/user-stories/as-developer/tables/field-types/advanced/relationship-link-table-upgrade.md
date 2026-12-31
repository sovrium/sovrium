# Relationship Fields — Link Tables Across Upgrades and Renames

> **Feature Area**: Tables - Field Types - Relationship
> **Schema**: `src/domain/models/app/tables/`
> **E2E Spec**: `specs/tables/field-types/advanced/relationship-link-table-upgrade.spec.ts`
> **Parent story**: [Relationship Fields](./relationship.md), which holds the other criteria of two many-to-many fields that point at the same table (`-038` to `-043`)

---

## US-TABLES-FIELD-TYPES-ADVANCED-RELATIONSHIP-LINK-TABLE-UPGRADE: Link tables kept across upgrades, long names and renames

**As a** developer running an app whose articles cite some sources and feature others,
**I want to** upgrade Sovrium without touching my config, give my tables long names and rename those fields, and have each many-to-many field keep its own links,
**so that** the upgrade every existing install takes, and the renames any config goes through, neither copy a link twice nor lose one.

### Configuration

```yaml
tables:
  - id: 1
    name: sources
    fields:
      - id: 1
        name: title
        type: single-line-text
  - id: 2
    name: articles
    fields:
      - id: 1
        name: headline
        type: single-line-text
      - id: 2
        name: source
        type: relationship
        relatedTable: sources
        relationType: many-to-many
      - id: 3
        name: featured
        type: relationship
        relatedTable: sources
        relationType: many-to-many
```

### Acceptance Criteria

| Spec ID                                                           | Criterion                                                                                                                                                                                                                                                                                                                                                                                                     | Status |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-044                           | A database an earlier version left with one link table for two fields is split on the first start of the upgraded version although the config did not change, and only then: each field keeps every link, one warning names the table, the fields and the number of links, and the next start changes nothing. A field alone with its related table keeps its link table and its fast start — on both engines | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-045                           | On PostgreSQL, two many-to-many fields whose link tables are named past the 63 characters PostgreSQL keeps of a name start again and again with every link, on a fresh database and after an upgrade from one shared link table                                                                                                                                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-046                           | Renaming one of two many-to-many fields that point at the same table, under its id, keeps its links and its sibling’s, and leaves no link table behind — on both engines                                                                                                                                                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-047                           | Renaming one of two many-to-many fields that point at the same table while removing the other, which holds no links, on the same start keeps the renamed field’s links in the table named after the two tables — on both engines                                                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-LINK-TABLE-UPGRADE-REGRESSION | An editorial desk upgrades on its unchanged config, renames its fields and keeps every link, on either engine, and a newsroom with long names does on PostgreSQL                                                                                                                                                                                                                                              | ✅     |

**Names longer than PostgreSQL keeps.** PostgreSQL keeps the first 63
characters of a name and cuts the rest silently. A field's own link table,
named after both tables and the field, can pass that: a newsroom's
`newsroom_articles` and `newsroom_wire_sources` with a field called
`featured_wire_sources_of_the_week` derive a name of 73 characters. Such a
table starts on a fresh database, starts again with every link, and is split
out of a shared table on an upgrade like any other (`-045`): its constraints
take names that fit, and the table is recognised under the name PostgreSQL
lists. SQLite keeps names whole, so this is PostgreSQL's alone.

**Renaming a field.** Renaming one of two many-to-many fields that point at
the same table, under the `id` it was stored under, moves its links to the
table its new name derives; its sibling keeps its own (`-046`). Renaming it
while removing the sibling on the same start moves its links back to the table
named after the two tables, the one a field alone with its related table uses
(`-047`). The removed sibling must hold no links there: a start never drops a
populated link table, so removing a field that still has links is refused with
the message naming `sovrium migrate --allow-destructive`, as for any
relationship removed from the config.

### Why a separate story

The relationship story holds fifty criteria, the most a story takes. This one
covers the restarts of the same behaviour — the upgrade, long names and renames —
so it lives beside it as a sub-story
with its own test file, and the parent's section on two many-to-many fields that
point at the same table links here.

### Behaviour

**The upgrade on an unchanged config.** Sovrium skips the schema migration on
a start whose config did not change since the last one: it compares a
checksum of the config with the one stored by the last migration. That
checksum covers the config alone, so it cannot tell that the database was
written by an earlier version that stored two fields' links in one table. Before
skipping, a start therefore also checks that every many-to-many field's own
link table exists. On a database an earlier version left with the shared
table, one of them is missing, so the start migrates: it copies every link
of the shared table to each field that shared it, drops the shared table, and
prints one warning naming the table, the fields and the number of links, as a
start after a config change does (`-042`).

**Only once.** The copies are the fields' own tables, so the next start finds
them all and skips the migration again: no link is copied a second time, a
link removed from one field since stays removed, and no second warning is
printed.

**A field alone with its related table is untouched.** A many-to-many field
that is the only one from its table to the related table keeps the link table
it always had, `<table>_<related>`. That table exists, so a start on an
unchanged config skips the migration as before, and the table is not rebuilt.

### Implementation References

- **Schema**: `src/domain/models/app/tables/`
- **E2E Spec**: `specs/tables/field-types/advanced/relationship-link-table-upgrade.spec.ts`
- **Sibling criteria**: `specs/tables/field-types/advanced/relationship.spec.ts` (`-038` to `-043`)
