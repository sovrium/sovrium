# Data Access Notices

> The notices `sovrium validate` prints when a lookup, formula, rollup or count of a valid config reads differently for some readers, and what to change for each.

Use when the person asks: "why does this lookup read empty for viewers?", "what does 'reads the clock' mean?", "validate says my rollup reads hidden records".

## Operation

No operation ships for this yet: edit the config below. A notice never fails the config: the exit code stays 0, and under `--json` it goes into `notices`.

```yaml
tables:
  - name: tasks
    fields:
      - { id: 1, name: due_on, type: date }
      - {
          id: 2,
          name: state,
          type: formula,
          formula: "IF(due_on < CURRENT_DATE, 'late', 'on time')",
        }
```

This formula prints the clock notice below.

## The notices

- **A lookup a role cannot read through**: `Lookup "occupant_address" on table "desks" copies "home_address" of table "staff", which role "viewer" may not read: it reads empty for that role.` Grant that role the related table and field, or accept the empty value.
- **A formula reading the clock**: `Formula "state" on table "tasks" reads the clock (CURRENT_DATE): its value is computed when the row is saved and does not change until the row is saved again.` It applies to a formula reading `CURRENT_DATE` or `CURRENT_TIMESTAMP` and no lookup, rollup or count.
- **A formula whose own read grant its inputs narrow**: `Formula "availability" on table "workshops" has a read grant of its own, but it reads "registrations_count", built from table "registrations", which visitors and roles "member", "viewer" may not read: it is left out for them.`
- **A rollup or count reading past a row-level read rule**: `Rollup "hours_total" on table "projects" reads every record of table "tasks" it links to, including the records the row-level read rule of "tasks" hides from a reader: everyone who may read "hours_total" reads the value over all of them.`
- **Browser notices**: `browser-credential-host` for a credential written alone in an agent on several hosts (declare `{ value, hosts }`); `browser-heal-secret` for an ignored `heal: true` on a fill typing a secret.
- **A superseded design key.** Use the key the notice names.

## Constraints

- Admin-equivalent roles are never named.
- On a table with no `permissions.fields`, the defaults already hide most fields from `viewer`, so no lookup notice names it.

## Prove it live

`sovrium validate app.yaml --json | jq '.notices'` lists each notice; after the fix it no longer names that field.
