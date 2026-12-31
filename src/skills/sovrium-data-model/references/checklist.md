# The data-model checklist, in full

Every check behind the entry file's rules, the output to produce, and the anti-patterns. Read it when designing or reviewing tables by hand.

## Contents

- What a bare agent gets wrong
- Ask first
- Checklist
- Output template
- Anti-patterns

## What a bare agent gets wrong

A bare agent models a Sovrium app like a spreadsheet: one wide table, comma-separated lists in a text cell, a copy of the customer's email on every order, a select that should have been a table, and permissions added last as an afterthought. Then it renames a field by deleting and recreating it, and the column's data goes with it. In Sovrium the table list is also the API, the permission boundary and the migration plan, so these mistakes ship to users.

## Ask first

Before writing a table, get one-sentence answers to these. If the person cannot answer one, propose a default and say so.

```
- [ ] The things the app tracks (nouns), each in one sentence
- [ ] How they relate, each as a sentence: "a company has many contacts; a contact works at one company"
- [ ] Who creates, edits and reads each thing (the roles, named by job, not by person)
- [ ] SQLite (default, no DATABASE_URL) or PostgreSQL (DATABASE_URL set)
- [ ] When a person asks to be forgotten: erasure (hard delete) or keep an anonymised row
- [ ] Rough volume per table in a year: tens, thousands, millions
```

## Checklist

**Tables**

- [ ] One table per real-world thing. Two look-alike tables ("Leads", "Customers") become one table with a `status` field and two views.
- [ ] A `single-select` that starts growing attributes (a colour, an owner, a price per option) becomes its own table, linked.
- [ ] No per-period tables (`orders_2025`, `orders_2026`): one table with a date field and a filtered view.
- [ ] No god table: when half the fields are empty for half the rows, it is two things.

**Relations**

- [ ] Every relation chosen on purpose: many-to-one (the default), one-to-many, many-to-many or one-to-one. Write the example sentence next to it.
- [ ] The link lives on the "many" side for many-to-one: an order points at its customer.
- [ ] `displayField` set to the field people recognise the related record by.
- [ ] `onDelete` decided: what happens to the orders when the customer is deleted.

**Derive, don't store**

- [ ] A number of related records is a `count` field; a value from the related record is a `lookup`; an aggregate over related records is a `rollup`. Never a copied value that can drift.
- [ ] One hop at a time: derive from a direct relation; if you need two hops, derive on the middle table first and read that.
- [ ] Computed values that depend only on the same row are `formula` fields.

**Normalisation smells, in plain words**

- [ ] Numbered fields (`phone_1`, `phone_2`, `phone_3`) → a related table.
- [ ] The same details typed on several rows (the customer's address on every order) → a related table plus a lookup.
- [ ] A parent's attribute copied onto every child → a lookup.
- [ ] A comma-separated list in a text cell → `multi-select` for a fixed vocabulary, a relationship for real things.
- [ ] A "custom fields" table of name/value rows → real fields; the config is cheap to change.

**Fields written by hand** (`add_field` and `add_entities` do all of this for you)

- [ ] Every field has an explicit `id`, unique in its table, never reused, never renumbered.
- [ ] A field added later takes a large `id` no field of its table ever had, a removed one included. An omitted `id` is not "no id": it is assigned by position, so inserting a field above it re-points the data behind every later field.
- [ ] `name` is the column and API key: lowercase letters, digits and underscores, starting with a letter, 63 characters at most. `label` is what people read.
- [ ] One naming convention across the app: singular snake_case field names (`due_date`, `customer`), table names naming the collection.
- [ ] The field people recognise a record by is short, unique where it can be (`unique: true`), and meaningful — not an internal code.
- [ ] Field type picked for the behaviour you need, not the look: see the choice table below and `references/field-types.generated.md`.
- [ ] A `signature` field is written by the engine only, from a `signature-pad`, a form field bound to it, or a signing flow: never seed it, import it, map a form answer onto it, or set it from an automation. A table whose records are sent for signature also holds the PDF in a `single-attachment` field and the fields the flow writes back (the signed document, the proof file, a status), which nothing else writes either. Manual: `sovrium docs signatures/signing-flows`.

**Permissions** (`set_access` writes a table or detail rule; it never creates a role)

- [ ] Roles named after job functions (`sales`, `support`), declared under `auth.roles`; built-ins are `admin`, `member`, `viewer`.
- [ ] Least privilege: each table's `permissions` names who may `read`, `create`, `update`, `delete`. Declaring one operation denies the others to non-admins; declaring none leaves the table open to every non-viewer role.
- [ ] Separation of duties where it matters: the role that creates an invoice is not the only role that approves it.
- [ ] Field permissions only narrow what the table allows; never use them to widen.
- [ ] Row scoping (`rowLevelPermissions`) declared once, server-side — not re-implemented as page filters.
- [ ] A private record answers 404 to everyone else. That is correct; test it.

**Change over time**

- [ ] A new word for something is `rename_label`: every label that says the old word follows, in that language; nothing stored moves. Relay what its answer says stays (longer texts, other languages). By hand, a rename keeps the `id` and changes the `name`. The data stays; API clients using the old name break, so tell them.
- [ ] Type change or split = expand → migrate → contract: add the new field, copy the data, move readers, then remove the old field in a later change.
- [ ] Never retype a populated field in place without `sovrium migrate --dry-run` first.
- [ ] Dropping a column that holds values needs `allowDestructive: true` on the table and the owner's explicit yes; an empty one drops unasked.

**Seed data**

- [ ] Reference data (statuses, categories) and samples kept apart.
- [ ] 5–15 realistic sample rows per table, linked to each other, with dates relative to today.
- [ ] Re-runnable: `sovrium seed` defaults to `if-empty`; use `upsert` with `mergeOn` for reference data.

## Output template

Produce these, in this order, before or with the config edit:

1. **Table list**: one line per table — what one row is, and roughly how many there will be.
2. **Field table** per table: `id | name | label | type | required | notes`.
3. **Relation diagram** in Mermaid:

   ```mermaid
   erDiagram
     COMPANY ||--o{ CONTACT : "employs"
     CONTACT ||--o{ DEAL : "owns"
     DEAL }o--o{ PRODUCT : "includes"
   ```

4. **Permissions table**: `table | read | create | update | delete | field and row rules`.
5. **The change**: one operation call per change; a config edit, then `sovrium validate`, only where no operation covers it.
6. **Verification**: `sovrium dev` (fresh seed, a printed admin); `GET /api/tables/<table>/records` as an allowed role and as a denied one (expect `404` or an omitted field); one record page in the browser; a lower-privilege account sees what it should and nothing more.
7. **Decisions to record**: `Decisions to record: <title — touches>`, one line per nominated decision, or `Decisions to record: none`. Nominate only a choice a future operator would ask about (the data-model shape, the permissions or auth model, SQLite or PostgreSQL, a design character, a disabled automation, a security trade-off left in place such as dev mode on a public origin or an open table), never labels, copy or colours. Skills only nominate; only the `sovrium-config-editor` agent writes the `decisions:` register.

## Anti-patterns

- Deleting a field and adding a new one to "rename" it (the data is dropped).
- Omitting field `id`s, then inserting a field in the middle.
- A text cell holding "Acme, Globex, Initech".
- A `settings` or `metadata` JSON field as a place to put structure.
- Storing a total and updating it from an automation instead of a `rollup`.
- Copying the customer's email onto every order.
- Tables per client, per year, or per region.
- Permissions checked in page filters instead of on the table.
- Turning on `allowDestructive` to make a validation error go away.
- Seed files with `test1`, `foo`, `lorem ipsum`.
