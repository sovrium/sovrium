# Row-Level Permissions

> Narrowing a role to some rows of a table: owner-only records, records a person is assigned, and the roles a rule does not narrow.

`rowLevelPermissions` narrows each operation to the rows a `when` condition matches. The most common rule lets each person reach only what she created:

```yaml
tables:
  - name: journal_entries
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: created_by, type: created-by } # stamped on create, never sent
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: authenticated
    rowLevelPermissions:
      read: { when: { field: created_by, operator: eq, value: $currentUser.id } }
      write: { when: { field: created_by, operator: eq, value: $currentUser.id } }
      delete: { when: { field: created_by, operator: eq, value: $currentUser.id } }
```

Another person's entry answers `404`, as a missing one does. An `admin` still reaches every row. A rule only narrows: the table's `permissions` decide first.

<!-- sovrium:options RowLevelPredicateSchema -->

## Records a person is assigned

`$currentUser.assignments.<table>` holds the records a person is granted. Add a role to keep only the records granted under it.

```yaml
rowLevelPermissions:
  read:
    when:
      field: client_id
      operator: in
      value: { kind: currentUser, path: { kind: assignment, tableSlug: clients } }
  write:
    when:
      field: client_id
      operator: in
      value: { kind: currentUser, path: { kind: assignment, tableSlug: clients } }
```

`field` may read one many-to-one link deep (`project.client_id`). `contains` tests a field holding several values, such as a many-to-many link or a multi-person `user` field:

```yaml
rowLevelPermissions:
  read:
    when:
      field: project.teams
      operator: contains
      value: $currentUser.assignments.teams
  write:
    when:
      field: project
      operator: in
      value: $currentUser.assignments.projects.project-manager
```

:::details Assignments and links

- An assignment's role counts only on a table that declares `rowLevelPermissions`. On a scope table it reaches only the records the assignment names. Elsewhere, a rule that never names the assignment lets that role read every row it passes.
- On a table with no row rule, an assignment opens nothing.
- A role in an assignment path (`…projects.project-manager`) must be declared in `auth.roles`.
- `contains` on a field holding one value is refused; use `eq` or `in`. An empty field or list matches nothing.
- `validate` refuses a chain through two links, or one whose parts are not a many-to-one link and a column of its table. A record with an empty link matches no rule naming its target.
- `activeAssignment` (the tenant switcher's scope) is refused in a rule; use `assignment`.

:::

## Roles a rule does not narrow

`exemptRoles` lifts the condition for the roles it lists, everywhere the rule applies. It never lifts the table's permissions.

```yaml
rowLevelPermissions:
  read: { when: { field: status, operator: eq, value: Published }, exemptRoles: [editor] }
```

Do not list the `defaultRole` new accounts get, or every sign-up is exempt.

:::details `exemptRoles` rules

- A signed-out visitor, an account with no role and one with an undeclared role are never exempt. A role change applies from the next request.
- `validate` refuses an empty list, `all`, `authenticated` and an undeclared role.

:::

## Own rows on the Access page

The console's Access page reports a table every account can read (`authenticated` or `all`). It stays quiet when the `read` rule keeps each caller to her own rows.

:::details Which rules count as own rows

- Every row the rule admits must be tied to the caller by an `eq`, `in` or `contains` on `$currentUser.id`, `$currentUser.email` or `$currentUser.assignments.<table>`.
- A value many accounts share (`.role`, `.isUnrestricted`, `.attributes.<name>`) keeps no one to her own rows, so the table is still reported.
- A `neq` on `$currentUser` admits every row but the caller's: still reported.
- An `or` with a branch naming no one (`owner eq $currentUser.id` or `status eq published`) admits rows tied to no one: still reported. An `and` that adds a condition is not.
- A role in `exemptRoles` reads every row, so the table is reported and the role named. Listing `admin` changes nothing.
- To keep a reported read on purpose, accept it in a decision (`decisions[].accepts`).

:::

## How rules judge writes

An update must pass the `read` rule too. A `write` rule is checked on the record before and after the change, so an editor scoped to one client cannot reassign a ticket to another (`404`, nothing written). For conditions that hold for every caller, such as "a validated invoice no longer changes", use **Table Rules**.

:::details Values, empty fields and signed-out readers

- Write a rule's `value` in the field's own type: a number as `12.5`, a date as `2026-10-01`, a datetime as `2026-10-01T09:30:00.000Z`, a checkbox as `true`. A mismatched type, or a rule on a multi-select field, is refused at validate.
- An empty value matches no `eq`, `neq`, `in` or `contains`: under `status neq draft`, a record with no status is hidden. A `create` rule judges left-out fields at their `default`.
- The `$currentUser` spellings are `.id`, `.email`, `.role`, `.isUnrestricted` and `.assignments.<table>`. Any other spelling matches no row; `validate` refuses it and `start` warns. A literal containing `$currentUser` is always read as a reference.
- A value that reads like the signed-in person but is not written `$currentUser.<property>` (`{{currentUser.email}}`, `${currentUser.email}`, `$curentUser.email`) is compared as plain text, so under `neq` it matches every row. `validate` warns, naming the spelling to write. In a relationship's `selection.filter` or a page's `collection.filter`, a misspelled `$currentUser` warns now, admits no row, and will be refused in a later release.
- A signed-out visitor never matches a rule naming `$currentUser`, so on a `read: all` table she sees no record. A rule naming no one applies to her as written.
- Row rules also govern links: a many-to-many field lists only linked records you may read, and a many-to-one link's label is left out when you may not read its target.
- A server-drawn page and a hosted form's choices show exactly what the records API lists the same reader.

:::
