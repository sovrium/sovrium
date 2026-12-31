# User Fields

> **Feature Area**: Tables - Field Types - User
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ADVANCED-USER: User Fields

**As a** developer,
**I want to** define user reference fields,
**so that** I can assign records to users.

### Configuration

```yaml
tables:
  - id: 1
    name: tasks
    fields:
      - id: 1
        name: assignee
        type: user
        allowMultiple: false
      - id: 2
        name: watchers
        type: user
        allowMultiple: true
      - id: 3
        name: reviewer
        type: user
        candidates:
          roles: [admin, engineer]
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                                  | Status |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-USER-001          | Creates a PostgreSQL TEXT column with a FOREIGN KEY to the Better Auth `auth.user` table                                                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-USER-002          | Enforces valid user foreign key references, rejecting unknown ids and allowing NULL when optional                                                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-USER-003          | Supports multiple user assignments via a junction table (the junction table is created by the test, not generated from `allowMultiple`)                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-USER-004          | A user field crosses the records API as the account id, resolved to a name by the directory                                                                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-USER-005          | A view filtering on a user field is served by the index the engine keeps on that column, with no second index                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-USER-REGRESSION   | User can complete full user field workflow                                                                                                                                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-USER-006          | The candidate directory offers a display name, never an email                                                                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-USER-007          | The candidate directory refuses an unauthenticated caller with 401                                                                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-USER-008          | The candidate directory lists people, not agent accounts                                                                                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-USER-009          | The candidate directory caps a page and searches by name                                                                                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-USER-010          | The directory answers on the SQLite default engine                                                                                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-USER-011          | A user field with `default: $currentUser` is filled with the signed-in person when a record is created without it (from the API or a form), keeps a value the author gives, and can be changed afterwards                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-USER-REGRESSION-2 | A writer adds pieces and owns them, then hands one on                                                                                                                                                                                                      | [ ]    |
| APP-TABLES-FIELD-TYPES-USER-012          | A batch create fills a `$currentUser` default for every row that leaves it absent, null or empty, and keeps an owner a row names                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-USER-013          | An upsert fills a `$currentUser` default on the rows it creates, and never on the rows it updates                                                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-USER-REGRESSION-3 | A writer re-imports her pieces by slug and owns only the new ones                                                                                                                                                                                          | [ ]    |
| APP-TABLES-FIELD-TYPES-USER-014          | A `user` field with `allowMultiple: true` stores the people a record lists, through the records API: they read back in the order written, a person named twice is kept once, a new list replaces the old one, and an empty list names no one               | ✅     |
| APP-TABLES-FIELD-TYPES-USER-015          | A list naming an account that does not exist is refused with `400`, naming the field, and nothing of it is written, on a create and on an update                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-USER-016          | On SQLite, a `user` field with `allowMultiple: true` stores, replaces, clears and refuses lists exactly as on PostgreSQL                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-USER-017          | A records filter `contains` on a `user` field holding several people lists the records naming that person among others, and no record that does not name her                                                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-USER-018          | A grid cell, a `description-list` entry and a `record-field` show every person of the list by name, in the stored order, and never an account id                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-USER-019          | A form's people picker for a `user` field with `allowMultiple: true` offers people by name and files the record with every person picked                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-USER-020          | A record an AI client creates over MCP stores the list of account ids it gives a `user` field with `allowMultiple: true`, in order                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-USER-021          | On PostgreSQL, an upgrade that keeps the same config keeps the one account an older version stored in a `user` field with `allowMultiple: true`, as a one-person list that can then take more people                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-USER-022          | On SQLite, an upgrade that keeps the same config keeps the one account an older version stored in a `user` field with `allowMultiple: true`, as a one-person list that can then take more people                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-USER-025          | On SQLite, changing a one-person `user` field that carries a foreign key to `allowMultiple: true` keeps its person as a one-person list and drops the key                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-USER-REGRESSION-4 | A harbour desk crews its jobs with several people, on every door and both engines                                                                                                                                                                          | [ ]    |
| APP-TABLES-FIELD-TYPES-USER-023          | A page list whose filter is `contains` a person on a `user` field holding several people lists the records naming that person, on both engines, and never a record whose list merely holds an id containing hers as text                                   | ✅     |
| APP-TABLES-FIELD-TYPES-USER-024          | An automation record filter `contains` a person on a `user` field holding several people lists and updates the records naming that person, on both engines                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-USER-026          | A signed-in reader who may neither create nor update records in any table holding a person field is answered 404 by the directory                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-USER-027          | On an app with no person field, no presence shown and no page listing the directory, the directory answers 404 to every signed-in account, admins included                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-USER-028          | A reader who may add records to a table but may write none of its `user` fields is answered 404 by the directory, and a `created-by` or `updated-by` field gives no reason to pick anyone, while an administrator who may write the field lists the people | ✅     |
| APP-TABLES-FIELD-TYPES-USER-029          | In an app scoped by `auth.scopeTables`, the directory lists only the accounts sharing a scope record with the reader, a search by name reaches nobody else, and an administrator lists everyone                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-USER-030          | The directory read for a `user` field with `candidates` lists only the accounts whose role is a candidate and who can act, never with their role, while a field with no candidates and a read naming no field list every account that can act              | ✅     |
| APP-TABLES-FIELD-TYPES-USER-031          | A form's picker for a `user` field with `candidates` offers only the accounts whose role is a candidate, and a field with no candidates still offers everyone                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-USER-032          | A records API create or update naming an account outside a `user` field's candidates, or a banned one, is refused with `400` naming the field, a list naming one such account is refused whole, and nothing of it is written                               | ✅     |
| APP-TABLES-FIELD-TYPES-USER-033          | A form submission naming an account outside a `user` field's candidates is refused with `400` and files nothing                                                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-USER-034          | A record naming someone who is no longer a candidate keeps that person, shows her name in its edit form, and saves when the field is left unchanged, while naming her anew is refused                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-USER-035          | The directory read for a field the caller may not write, a field that is not a `user` field, or a table or field the app does not have is answered `404` and names no one                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-USER-036          | `sovrium validate` refuses `candidates` naming a role the app does not have, naming the field and the role                                                                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-USER-037          | `sovrium validate` warns that `options` and `optionsSource` do not apply to a page form field bound to a `user` column, and still accepts the config                                                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-USER-038          | On SQLite, the directory narrows a `user` field to its candidates and a write outside them is refused, exactly as on PostgreSQL                                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-USER-039          | A form answer naming many people is answered in time with their number: four times as many people take about four times as long, never sixteen, and unknown ones are refused with nothing filed                                                            | ✅     |

### Only where a person can be picked (`-026` … `-029`)

The candidate directory (`GET /api/users/directory`) names every account to whoever reads it. It answers a signed-in caller only where the app gives her a reason to pick a person — a `user` field she may write on a table she may create or update records in, presence shown to her role (`auth.presence.visibleTo`), or a page whose component lists the directory. Anywhere else it answers 404, as a route the app does not have. A caller with no session is still answered 401.

A person field only counts when the caller may write it: a `user` field her field grants keep her from writing gives her nobody to pick, and a `created-by` or `updated-by` field is filled by the engine, so it gives no reason either (`-028`). In an app that declares `auth.scopeTables`, the directory lists only the accounts that share at least one scope record with the caller through their assignments, so one client's people never see another's; an admin-equivalent role still lists everyone (`-029`).

### Who a field may name (`-030` … `-038`)

A staff-only field ("lead engineer") on a table every account may write offers and accepts staff accounts only, so a project cannot be handed to a client by mistake (DEC-1661):

- **`candidates: { roles }` on the field** names the roles whose accounts it may hold. It is a business rule, so it binds every road a record is written by, not only the picker: a records API create or update, and a form submission, naming anyone else is refused with `400 VALIDATION_ERROR` naming the field (`-032`, `-033`). A list naming one outsider is refused whole.
- **The picker offers only the candidates.** The directory takes `?table=&field=` and narrows to them (`-030`); a form's picker does the same (`-031`). Without the parameters the directory is unchanged. The narrowing is only ever a narrowing: the caller's scope still applies, and a field she may not write, a field that is not a person field, or a table or field the app does not have is answered `404` (`-035`). Entries never carry a role.
- **A person already held stays.** Someone who falls out of the set (her role changed, or the rule arrived after the record) is kept, still reads by name, and a write that sends the field back unchanged is accepted, since an edit form sends every field it shows; naming her anew is refused (`-034`).
- **No `status` key.** An account that cannot act (banned, or deactivated by the identity provider, which bans it) is never offered by any picker already: that has one right answer, which the engine gives, so it is not configuration. With `candidates` it is also refused on write.
- **No form-level `candidates`.** The rule lives once, on the field. A form-only narrowing would be a filter the records API does not enforce, which reads like a rule and is not one.
- **`validate` names the misleading keys** (`-036`, `-037`): an unknown role in `candidates` is refused; `options` or `optionsSource` on a page form field bound to a `user` column is a warning, saying those keys do not apply to a person column. A top-level `forms[]` field already refuses `optionsSource` on a `user` column.

### A batch and an upsert fill it too (`-012`, `-013`)

A batch create fills a `$currentUser` default on every row that leaves the field absent, `null` or empty, and keeps an owner a row names.

An upsert is half create, half update. The rows an upsert **creates** are filled like any create; the rows it **updates** never are — a default describes a new row, and re-importing a record must not hand it to whoever ran the import (DEC-207).

### Owned by whoever adds it (`-011`)

`created-by` is a stamp nobody can change; an owner must be handed on. `default: $currentUser` fills the field with the signed-in person on create when no value is given, and nothing else (DEC-206). Pointer: the create path's default application (`src/application/use-cases/tables/write-record-programs.ts`), resolved from the caller's session beside the `created-by` stamp.

### Several people in one field (`-014` … `-022`)

A `user` field with `allowMultiple: true` holds a list of people (DEC-579):

- **The value is a list of account ids**, everywhere it crosses: the records API (read and write), the MCP tools (described as an array of strings), a form (a multi-select people picker), automations and webhooks. The list keeps the order it was written in and holds each person once (the first appearance wins). An empty list names no one. A one-person field is unchanged: it still reads and writes one id.
- **Every id must be an account.** A list naming an unknown account is refused with `400 VALIDATION_ERROR` on the field, and nothing of the list is written — the integrity a foreign key gives a one-person field, checked by the write path because a list column carries no foreign key.
- **It reads as names.** A grid cell, a card, a drawer, a `description-list` entry and a `record-field` show each person's name (or email when the account has none), in order, through the same name lookup a one-person field uses.
- **Filters and rules read it as membership.** `contains` in a records filter answers the records naming the person; `contains` in a row rule (own column, or one many-to-one relationship away) does the same for access — see [Row rules by grant role and membership](../../permissions/row-level-membership.md).
- **Erasure takes an erased account out of every list** naming it, by a hard edit inside the erasure transaction: the others stay in order; a list that named only her names no one (`API-ACCOUNT-DELETE-047`).
- **Upgrades keep the stored person.** A column an older version created holds one account; the first boot of the new version (even with an unchanged config, which skips the ordinary migration) turns it into a one-person list on both engines, and from then on it takes more people (`-021`, `-022`). Changing the config of a one-person field to `allowMultiple: true` does the same: on SQLite, where its foreign key cannot be dropped in place, the table is rebuilt into a list column that keeps the person and no longer carries the key (`-025`).

**Storage: a list column, not a link table.** On PostgreSQL the column is `text[]`; on SQLite it is JSON text — exactly how a `multi-select` field stores its options. The value stays on the row, so every reader that already carries a row (the records API, webhooks, automation payloads, the activity history, exports, a page's in-memory row rule) carries the people with no join, and the written order is kept for free. The write path and the erasure carry what a foreign key would give: an id is checked against the account table on write, and erasure edits the lists explicitly.

`-003` pins a link table the spec creates by hand, not the field's own storage.

### Every filter path reads it as membership (`-023`, `-024`)

A page component's `dataSource.filter`, an automation `record` action's `filter` (`list`, and the filter an `update` or `delete` resolves its records by), the records API and row rules all read `contains` on a `user` field holding several people as membership: the record passes when its list names the value, never when it merely holds an id that contains the searched id as text (DEC-580). Pointers: `buildFilterCondition` (`src/infrastructure/database/repositories/tables/data-source-repository-live.ts`), `toQueryFilter` (`src/application/use-cases/automations/action-handlers/record/filters.ts`) and `withListMembershipConditions` (`src/domain/models/app/tables/user-list-field-service.ts`).

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/user/user-field.ts` (`allowMultiple`)
- **E2E Spec**: `specs/tables/field-types/advanced/user.spec.ts`
- **Erasure**: `specs/account/erasure-coverage.spec.ts` (`API-ACCOUNT-DELETE-047`)

---
