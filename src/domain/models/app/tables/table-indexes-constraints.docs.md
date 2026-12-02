# Indexes & Constraints

> Primary keys, the indexes the engine derives from how the app reads a table, the top-level `unique` rules, and CHECK constraints for rules a single field cannot state.

A table can declare how its rows are identified and which rules the database enforces on every write. Which lookups stay fast is the engine's job: it indexes the table from how the app reads it.

## Primary key

Without `primaryKey`, an auto-generated `id` column is the key.

```yaml
primaryKey: { type: auto-increment, field: id }
```

```yaml
primaryKey: { type: composite, fields: [tenant_id, slug] }
```

`field` applies to `auto-increment` and `uuid`, `fields` to `composite`. Prefer `uuid` when ids travel outside the app: a sequential number tells readers how many records exist.

<!-- sovrium:options PrimaryKeySchema -->

## Indexes

A table declares no index. At every start the engine reads its views, the data sources bound to it, its row rules and its retention field, and gives each read one index, named `sovrium_<table>_<fields>`.

```yaml
views:
  # One index, over status then placed_at: sovrium_orders_status_placed_at
  - id: open_orders
    name: Open orders
    filters: { field: status, operator: equals, value: open }
    sorts: [{ field: placed_at, direction: desc }]
```

A read only an outside client makes, an API caller or a report, is indexed the same way once you describe it as a view.

:::details How the engine picks and keeps indexes

- An index leads with the fields a read compares for equality, then the field it groups or sorts by, or else the field it compares by range.
- A name longer than 63 bytes is cut and ends with eight hexadecimal characters. A name a table of your app already has ends with them too, such as `sovrium_orders_status_3f9a1c07`.
- A read another index already serves gets none. A table keeps at most eight; `sovrium advise` lists the reads left over.
- An index already in the database over exactly the fields a read needs, in the same order, serves it as it is.
- A long or rich text, a JSON, array, multi-select, attachment or geolocation field, and a translatable field, get no derived index.
- The engine drops one of its own indexes when no read needs it, and never touches an index it did not create.
- An index an earlier version made from `indexed` or `indexes` is kept on upgrade. `sovrium advise --database` names the ones a derived index now covers.
- On PostgreSQL the indexes are built after the server starts answering, without blocking writes. A read runs without its index until the index exists. One that fails to build is logged, and the next start tries again.

:::

## The top-level `unique` array

`unique` declares uniqueness over one field or several. A one-field entry equals that field's `unique: true`.

```yaml
unique:
  - { fields: [slug] }
  - { fields: [tenant_id, slug] }
  - { fields: [tenant_id, slug], where: "status = 'published'", name: uq_pages_tenant_slug }
```

`where` keeps the values unique only among the live records meeting a condition, written in the formula language. `name` names the index.

:::details When a unique rule is refused or rebuilt

- Two entries of one table giving the same `name` are refused, naming it: one index could hold only one of the two rules.
- A `where` calling a function outside the formula language is refused at `sovrium validate`, `start` and `build`.
- Naming an index already in the database keeps it. An earlier unique index that counted trashed records is rebuilt once to count live records only; an ordinary index of that name is rebuilt as unique.
- If records already break the rule, the start is refused.

:::

## CHECK constraints

A CHECK constraint holds a formula-language condition the database checks on every write. Use one when a rule relates two columns or depends on a third.

```yaml
constraints:
  - { name: chk_price_positive, check: 'price > 0' }
  - { name: chk_end_after_start, check: 'end_date > start_date' }
  - { name: chk_active_members_have_email, check: '(is_active = false) OR (email IS NOT NULL)' }
```

Constraint names are unique within the table, and their fields are checked when the config is decoded.

<!-- sovrium:options CheckConstraintSchema -->
