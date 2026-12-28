# Indexes & Constraints

> Primary keys, the top-level `unique` rules (partial ones included), and CHECK constraints for rules a single field cannot state.

Use when the person asks: "two pages can't have the same slug in one workspace", "the price must be above zero", "the end date must be after the start date", "use random ids instead of 1, 2, 3".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: pages
    primaryKey: { type: uuid, field: id } # ids that do not reveal how many records exist
    fields:
      - { id: 1, name: workspace, type: single-line-text }
      - { id: 2, name: slug, type: single-line-text }
      - { id: 3, name: status, type: single-select, options: [draft, published] }
      - { id: 4, name: price, type: decimal }
    unique:
      - { fields: [workspace, slug], where: "status = 'published'", name: uq_pages_workspace_slug }
    constraints:
      - { name: chk_price_positive, check: 'price > 0' }
```

## Constraints on the primary key

- Without `primaryKey`, an auto-generated `id` column is the key.
- `type` is `auto-increment`, `uuid` or `composite`. `field` applies to `auto-increment` and `uuid`; `fields` to `composite`: `primaryKey: { type: composite, fields: [tenant_id, slug] }`.
- Prefer `uuid` when ids travel outside the app: a sequential number tells readers how many records exist.

## Constraints on `unique`

- `unique` declares uniqueness over one field or several. A one-field entry equals that field's `unique: true`.
- `where` keeps the values unique only among the live records meeting a condition, written in the formula language. `name` names the index.
- In an app declaring `auth.organizations`, a rule holds inside one organisation. `across: all-organizations` on the entry holds it over all of them: **Records of an Organization**.
- Two entries of one table giving the same `name` are refused, naming it: one index could hold only one of the two rules.
- A `name` another table's rule already gives, or one of the engine's own indexes holds (`account_userid_idx`), letter case ignored, is refused at `sovrium validate`, `start` and `build`, on every engine. Index names are shared by the whole database. Give the rule a name of its own.
- A `where` calling a function outside the formula language is refused at `sovrium validate`, `start` and `build`.
- Naming an index already in the database keeps it. An earlier unique index that counted trashed records is rebuilt once to count live records only; an ordinary index of that name is rebuilt as unique.
- If records already break the rule, the start is refused.
- Two unique fields whose table and field names spell the same text, such as `team_member` with `email` and `team` with `member_email`, each get an index of their own. A database where an earlier version enforced only one of them gets the other at its next start.

## Constraints on CHECK

- A CHECK constraint holds a formula-language condition the database checks on every write. Use one when a rule relates two columns or depends on a third: `'end_date > start_date'`, `'(is_active = false) OR (email IS NOT NULL)'`.
- Constraint names are unique within the table, and their fields are checked when the config is decoded.
- The indexes that keep lookups fast are the engine's job: **Derived Indexes**.

## Prove it live

`POST /api/tables/pages/records` with `{ "fields": { "price": 0 } }` is refused. Two published pages with one `workspace` and `slug` are refused on the second; two drafts are accepted.

<!-- sovrium:options PrimaryKeySchema -->

<!-- sovrium:options CheckConstraintSchema -->
