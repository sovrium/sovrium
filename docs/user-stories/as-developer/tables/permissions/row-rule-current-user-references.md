# Row Rules — `$currentUser` References the Engine Cannot Resolve

> **Feature Area**: Tables — Permissions (row-level rules)
> **Schema**: `src/domain/models/app/tables/row-level-permissions.ts` (`RowLevelPredicateSchema`), resolved by `src/domain/models/app/pages/current-user-ref.ts` and `src/domain/models/app/tables/row-level-evaluator-service.ts`
> **E2E Specs**: `specs/tables/permissions/row-rule-current-user-references.spec.ts`

---

## Overview

A row-level rule compares a field with a value, and the value may name the signed-in person: `$currentUser.id`, `.email`, `.role`, `.isUnrestricted`, `.assignments.<table>` or `.assignments.<table>.<role>`, in the string form or the structured one. The engine substitutes the reader's own value per request; for a visitor who is not signed in, a rule naming the signed-in person admits no row (`row-level-permissions.md`, `-042`; DEC-1317).

This story covers a value that looks like such a reference but is not one the engine resolves.

### Which spellings the engine recognises

The engine recognises a reference only when the whole value is exactly one of the spellings above, a space before or after it and another letter case excluded. A value that names `$currentUser` in any other way resolves to nothing, so the rule holding it admits no row, and `sovrium validate` refuses it. A reference inside a list under `in` is resolved entry by entry.

---

## US-TABLES-PERMISSIONS-ROW-RULE-CURRENT-USER-REFERENCES: A row rule admits only what its references resolve to

**As a** developer writing row-level rules that name the signed-in person,
**I want to** have a reference the engine cannot resolve to admit no row and to be reported when I validate or start the app, and a reference inside a list to be resolved,
**so that** a typo in a rule can never open a table I meant to narrow, and I find it before my users do.

### Configuration

```yaml
tables:
  - name: submissions
    permissions:
      read: all
    rowLevelPermissions:
      read:
        # A reviewer reads every submission but her own
        when: { field: author, operator: neq, value: $currentUser.email }
  - name: my_submissions
    permissions:
      read: authenticated
    rowLevelPermissions:
      read:
        # Her own submissions and the editors'
        when: { field: author, operator: in, value: [$currentUser.email, editors@journal.example] }
```

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Status |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-ROW-REF-001        | A read rule comparing a field with a `$currentUser` property the engine does not know admits no row, on the list and on a single read, to a signed-in reader and to a visitor, with and without an `auth` block, while a property it knows is resolved                                                                                                                                                                                                        | ✅     |
| APP-TABLES-ROW-REF-002        | A read rule whose `$currentUser` reference is written with a space before or after it, in another letter case or with a misspelled path admits no row, to a signed-in reader and to a visitor                                                                                                                                                                                                                                                                 | ✅     |
| APP-TABLES-ROW-REF-003        | A `$currentUser` reference inside a list is resolved entry by entry, so a signed-in reader reads her own rows and the listed ones, and a visitor, who has no identity to resolve, reads none                                                                                                                                                                                                                                                                  | ✅     |
| APP-TABLES-ROW-REF-004        | On an app with no `auth` block, a table whose read rule names a `$currentUser` property the engine does not know shows a visitor no row on a page, on a record page, in the search palette or in its figures, while a table ruled by no one is shown                                                                                                                                                                                                          | ✅     |
| APP-TABLES-ROW-REF-005        | A write or delete rule naming a `$currentUser` property the engine does not know admits no row to an update or a delete, which answer as for a missing record, while a property it knows lets the caller change the rows it names                                                                                                                                                                                                                             | ✅     |
| APP-TABLES-ROW-REF-006        | `sovrium validate` refuses a row rule whose `$currentUser` value is not a known spelling, a list entry included, naming the table, the rule, the field, the value and, in backticks, what to write instead (the nearest known spelling, or the list of them), while the startup still starts the configuration with a warning and the rule admits no row; rules whose references resolve, inside a list included, validate                                    | ✅     |
| APP-TABLES-ROW-REF-007        | A `$currentUser` value that is not a known spelling in a view filter, a page data-source filter or a form choice filter is refused by `sovrium validate`, naming where it stands, and a page or a view whose filter holds one, alone or in a list and under `neq` too, draws no row, while the same filters spelled right validate and draw the reader her own rows                                                                                           | ✅     |
| APP-TABLES-ROW-REF-008        | A known `$currentUser` reference inside a list in a page data-source filter or a form choice filter is resolved entry by entry, as it is in a row rule, so the reader is shown her own rows and the listed ones                                                                                                                                                                                                                                               | ✅     |
| APP-TABLES-ROW-REF-009        | A `count` or `lookup` filter, or the choice filter of a form open to everyone, that names `$currentUser` in another letter case or inside a list is refused by `sovrium validate` and by the startup, naming the field or the form, while the same filters on a literal value validate                                                                                                                                                                        | ✅     |
| APP-TABLES-ROW-REF-010        | A form choice filter on `$currentUser.isUnrestricted` is resolved on the form's own page as on a page that embeds it, so a reader of the app's top role is offered the choices kept for it and a member the others                                                                                                                                                                                                                                            | ✅     |
| APP-TABLES-ROW-REF-011        | `sovrium validate` accepts a row rule, view filter or page filter whose value reads like the signed-in person but is not a `$currentUser` reference (`{{currentUser.email}}`, `${currentUser.email}`, `currentUser.email`, `$curentUser.email`, `$current_user.email`), and warns for each, naming where it stands, the field and the value, that it is compared as text, and the `$currentUser` spelling to write instead; a plain value is not warned about | ✅     |
| APP-TABLES-ROW-REF-012        | `sovrium validate` accepts a `$currentUser` value that is not a known spelling in a relationship field's `selection.filter` or a page's `collection.filter`, and warns, naming the field or the page and the value and saying it will be refused in a later release; the same filters spelled right validate without that warning                                                                                                                             | ✅     |
| APP-TABLES-ROW-REF-REGRESSION | A row rule naming the signed-in person admits only what its references resolve to, and is reported when they cannot                                                                                                                                                                                                                                                                                                                                           | ✅     |

### The rule (DEC-1317, point 12)

1. **A reference is a value that names `$currentUser`.** A string value is a reference when it contains `$currentUser.` in any letter case, wherever it stands in the value. It resolves only when the whole value is exactly one of the known spellings; a structured value (`{ kind: currentUser, … }`) is already checked by the schema.
2. **A list is resolved entry by entry.** Each entry of an `in` or `contains` list that is a reference is replaced by the reader's value, or by her assignment ids (flattened into the list); the literal entries stay. A list with an entry that cannot be resolved for this reader (an unknown reference, or any reference for a visitor) cannot be resolved as a whole, as a list naming the signed-in person already is on pages.
3. **A rule whose reference cannot be resolved admits no row**, whatever its operator, wherever it stands in a group (an `or` branch included), and for every rule: read, write, create and delete. It holds on every path that judges a row rule, in memory and in SQL alike: the records API (lists, single reads, figures, exports, writes, batches, upserts), server-drawn pages and their islands, record and collection pages, feeds, the sitemap, the search palette, hosted-form choices and submitted links, lookups judged for a reader, the AI chat and the MCP tools, and automations started by hand.
4. **`sovrium validate` refuses it; the startup reports it.** It is a named exception to the deprecation rule (ADR-039). `sovrium validate` exits `1`, with one problem per such value: `table "<table>": the <read|write|create|delete> row rule compares "<field>" with <value as JSON>, which names $currentUser but is not a reference the engine resolves. Write <replacement> instead.` The replacement is the known spelling the value matches once its spaces are trimmed and its letter case ignored, in backticks (``Write `$currentUser.email` instead.`` for `' $CurrentUser.email'`), otherwise the known spellings, each in backticks (``Write one of `$currentUser.id`, `$currentUser.email`, `$currentUser.role`, `$currentUser.isUnrestricted` or `$currentUser.assignments.<table>` instead.``), as every refusal quotes what to write, so the upgrade guide's compatibility check can see it; the value compared and the field stay in double quotes; the active scope is never offered, since a row rule refuses it. `sovrium start`, `sovrium build` and a watch reload do not refuse: they print the same text as one `Warning:` line per value, and the rule admits no row (point 3). An instance upgraded in place therefore keeps serving, with the table it meant to narrow closed, and the operator's own `sovrium validate`, in a deploy gate or by hand, stops the next deploy until the value is spelled right.
5. **The same recognition everywhere a `$currentUser` value is written.** A view's `filters`, a page `dataSource.filter` (a value, or a token inside a filter text) and a form's `optionsSource.filter` use the same classifier: a value naming `$currentUser` in a spelling the engine does not resolve matches no row at runtime, is refused by `sovrium validate` naming where it stands (`table "<table>" view "<id>"`, `page "<name>"`, `form "<name>"`), and is reported by the startup. A field `default: $currentUser` is a different feature and is not concerned.
6. **A business rule never names the person writing.** Its existing refusal (a rule names `$currentUser`) extends to every spelling and every list entry, at `sovrium validate` and at load, so no business rule is ever evaluated with a `$currentUser` value (`APP-TABLES-RULES-052`, `lock-rules.md`).
7. **Where no reader exists, the startup refuses too.** A `count`, `rollup` or `lookup` is computed once and read alike by everyone, and a form without `access.require` is opened by people who have not signed in: in either place no reader exists to resolve `$currentUser`, so a value naming it in any spelling, a list entry included, is refused by `sovrium validate` and by the startup alike (DEC-1317).
8. **One reader on every door.** A hosted form reads its signed-in visitor through the same reader as rules and pages (id, email, role, and whether her role is the app's top one), so `$currentUser.isUnrestricted` in a choice filter resolves on the form's own page as on a page that embeds it.

### Implementation References

- **Recognition**: `src/domain/models/app/current-user-mention.ts` (`namesCurrentUser`, `valueNamesCurrentUser`, the one "does this value name the reader" test every validator reads) and `src/domain/models/app/pages/current-user-ref.ts` (`parseCurrentUserRef`, `normalizeCurrentUserRef`, `resolveCurrentUserOperand`) — "names `$currentUser` but is not a known reference" is an outcome of its own, distinct from a literal.
- **Evaluation**: `src/domain/models/app/tables/row-level-evaluator-service.ts` (`resolvePredicateValue`, `projectPredicateToFilter`, `rowRuleNamesCurrentUser`) — an unresolvable value admits no row in the in-memory check and projects to "no row" in SQL; a list resolves entry by entry; `rowRuleNamesCurrentUser` counts a reference inside a list and an unresolvable one, so a visitor is refused outright.
- **Warning**: the row-rule checks run by `sovrium validate` and at startup (alongside `row-rule-types-validation.ts` and `row-rule-grant-role-validation.ts`), printed as the deprecated-key warnings are.
- **No AppSchema change.**
