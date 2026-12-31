# Assigned Records

> Row rules that keep a person to the records she is assigned, such as her clients, her teams or the projects she manages.

Use when the person asks: "each account manager sees only their clients", "team members see their team's projects", "project managers edit only their projects".

## Operation

No operation ships for this yet: edit the config below.

## Config

`$currentUser.assignments.<table>` holds the records a person is granted; add a role to keep only those granted under it. `field` may read one many-to-one link deep (`project.teams`). `contains` tests a field holding several values (a many-to-many link, a multi-person `user` field):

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

The long form of a value is `{ kind: currentUser, path: { kind: assignment, tableSlug: clients } }`.

## Constraints

- An assignment's role counts only on a table that declares `rowLevelPermissions`. On a scope table it reaches only the records the assignment names. Elsewhere, a rule that never names the assignment lets that role read every row it passes.
- On a table with no row rule, an assignment opens nothing.
- A role in an assignment path (`…projects.project-manager`) must be declared in `auth.roles`.
- Refused: `contains` on a field holding one value (use `eq` or `in`). An empty field or list matches nothing.
- Refused by `validate`: a chain through two links, or one whose parts are not a many-to-one link and a column of its table. A record with an empty link matches no rule naming its target.
- Refused in a rule: `activeAssignment` (the tenant switcher's scope). Use `assignment`.
- The rest of the row-rule grammar: **Row-Level Permissions**.

## Prove it live

A manager assigned one client lists that client's tickets only; a ticket of another client answers `404`.
