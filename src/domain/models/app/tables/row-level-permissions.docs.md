# Row-Level Permissions

> Narrowing a role to some rows of a table: owner-only records, records a person is assigned, and the roles a rule does not narrow.

Use when the person asks: "each person only sees their own entries", "members can only edit what they created", "readers see only published articles", "editors see everything".

## Operation

No operation ships for this yet: edit the config below.

## Config

`rowLevelPermissions` narrows each operation to the rows a `when` condition matches:

```yaml
auth: { strategies: [{ type: emailAndPassword }], roles: [{ name: editor }] }
tables:
  - name: journal_entries
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: status, type: single-select, options: [Draft, Published] }
      - { id: 3, name: created_by, type: created-by } # stamped on create, never sent
    permissions:
      { read: authenticated, create: authenticated, update: authenticated, delete: authenticated }
    rowLevelPermissions:
      read: { when: { field: status, operator: eq, value: Published }, exemptRoles: [editor] }
      write: { when: { field: created_by, operator: eq, value: $currentUser.id } }
      delete: { when: { field: created_by, operator: eq, value: $currentUser.id } }
```

<!-- sovrium:options RowLevelPredicateSchema -->

## Constraints

- A row the rule does not match answers `404`, as a missing one does. An `admin` still reaches every row. A rule only narrows: the table's `permissions` decide first.
- `exemptRoles` lifts the condition for the roles it lists, everywhere the rule applies; it never lifts the table's permissions. Never list the `defaultRole` new accounts get, or every sign-up is exempt.
- A signed-out visitor, an account with no role and one with an undeclared role are never exempt. A role change applies from the next request.
- Refused by `validate` in `exemptRoles`: an empty list, `all`, `authenticated`, an undeclared role.
- An update must pass the `read` rule too. A `write` rule is checked on the record before and after the change: an editor scoped to one client cannot reassign a ticket to another (`404`, nothing written). A condition that holds for every caller ("a validated invoice no longer changes") is a **Table Rules** lock.

## Constraints on values

- Write `value` in the field's own type: `12.5`, `2026-10-01`, `2026-10-01T09:30:00.000Z`, `true`. Refused at validate: a mismatched type, a rule on a multi-select field.
- A value that cannot be one of the field's matches no record, under `neq` too: a word over a number, or `""` over a `time`, a `duration` or a link. So `neq ""` means "is filled in" on a text or a choice only.
- A `time` is one time as `17:30` or `17:30:00`. A `date` compares by its day: an instant written to it counts as the day the record keeps, in the field's `timeZone`, else `SOVRIUM_TIMEZONE` (UTC when unset).
- When a rule compares a `formula` with a number, give the formula `resultType: number`. Without it, a number written as a text (`'0750'`) may not be read as that number.
- Over a `formula`, a text that is a number with decimals loses its closing zeros: `1.10` is `1.1`. To keep versions or codes apart, compare the field itself.
- An empty value matches no `eq`, `neq`, `in` or `contains`: under `status neq draft`, a record with no status is hidden. A `create` rule judges left-out fields at their `default`.
- On a multi-person `user` or a many-to-many, `eq` and `in` match when the field holds one of the values, `neq` when it holds something and none of them. A record with no link is hidden under all three.

## Constraints on who asks

- `$currentUser` spellings: `.id`, `.email`, `.role`, `.isUnrestricted`, `.assignments.<table>`. Any other matches no row; `validate` refuses it and `start` warns. A literal containing `$currentUser` is always read as a reference.
- `{{currentUser.email}}`, `${currentUser.email}` or `$curentUser.email` is compared as plain text, so under `neq` it matches every row; `validate` warns, naming the spelling to write. In a `selection.filter` or a page's `collection.filter`, a misspelled `$currentUser` warns, admits no row, and will be refused in a later release.
- A signed-out visitor never matches a rule naming `$currentUser`: on a `read: all` table she sees no record. A rule naming no one applies to her as written.
- Row rules govern links: a many-to-many field lists only linked records she may read; a many-to-one link's label is left out when she may not read its target.
- A server-drawn page and a hosted form's choices show exactly what the records API lists the same reader.
- Records granted to a person: **Assigned Records**. The console's Access page report: **Own Rows on the Access Page**.

## Prove it live

Signed in as one member, `GET /api/tables/journal_entries/records/7` for another member's draft answers `404`.
