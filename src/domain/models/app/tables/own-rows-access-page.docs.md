# Own Rows on the Access Page

> Why the console's Access page reports a table every account can read, and which row rules keep it quiet.

Use when the person asks: "the Access page warns about my journal table", "why is this table flagged as readable by everyone?", "silence the warning on purpose".

## Operation

No operation ships for this yet: edit the row rule, or accept the read in a decision.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - name: journal_entries
    fields: [{ id: 1, name: created_by, type: created-by }]
    permissions: { read: authenticated }
    rowLevelPermissions:
      read: { when: { field: created_by, operator: eq, value: $currentUser.id } } # own rows: not reported
```

## Constraints

- The page reports a table every account can read (`authenticated` or `all`), unless the `read` rule keeps each caller to her own rows.
- Own rows: every row the rule admits is tied to the caller by an `eq`, `in` or `contains` on `$currentUser.id`, `$currentUser.email` or `$currentUser.assignments.<table>`.
- Still reported: a value many accounts share (`.role`, `.isUnrestricted`, `.attributes.<name>`); a `neq` on `$currentUser`; an `or` with a branch naming no one (`owner eq $currentUser.id` or `status eq published`). An `and` adding a condition is not reported.
- A role in `exemptRoles` reads every row, so the table is reported and the role named. Listing `admin` changes nothing.
- To keep a reported read on purpose, accept it in a decision (`decisions[].accepts`).

## Prove it live

After adding the own-rows rule, the console's Access page no longer lists `journal_entries`.
