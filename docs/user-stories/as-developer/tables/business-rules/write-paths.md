# Business Rules on Every Write Path

> **Feature Area**: Tables — Business Rules (enforcement across doors)
> **Schema**: `src/domain/models/app/tables/rules.ts` (`TableRulesSchema`), listed under `rules` in `src/domain/models/app/tables/table.ts`

---

## US-TABLES-BUSINESS-RULES-WRITE-PATHS: One Answer Whichever Way a Record Is Written

**As a** developer,
**I want to** have a table's rules applied on every way a record is written — a form, an import, an automation, the AI chat, the MCP tools — with the same refusal,
**so that** a rule I declare once cannot be bypassed by writing through a different door.

### No lock on a field's options

A single-select field takes no `conditions` lock: a config declaring one is refused, naming the table `rules` lock (`-031`).

### Behaviour

- **Every door answers alike**: the records API with `400` and the rule's message, the MCP tools with an invalid-params error carrying the same message, an automation step failed with the message and not retried, the AI chat with the message in its tool result, a hosted form in its error slot.
- **Batches are atomic.** A batch update, create, delete, an upsert or a bulk form breaking a rule on any row writes nothing, and `errors` lists each refused row with its position.
- **Automations are bound**, whether a record trigger, a schedule or a manual run started them.
- **In the reader's language.** A message written as a `$t:` key is answered in the language of the page the person writes from, and so are the reasons in `_locks`. A run, an assistant and an MCP client have no page: they read the default language.
- **`sovrium seed` is not bound**: seeding writes the rows it is given.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                                      | Status |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-RULES-022 | Saving an edit form without scripts on a locked record is refused with the rule's message, and the record keeps its values                                                     | ✅     |
| APP-TABLES-RULES-023 | A bulk form update touching one locked record writes no record and names the refused one                                                                                       | ✅     |
| APP-TABLES-RULES-024 | A CSV import overwriting a locked record reports that row as refused with the rule's message and leaves the record as it was                                                   | ✅     |
| APP-TABLES-RULES-025 | The MCP update tool refuses a change to a locked field with an invalid-params error carrying the rule's message                                                                | ✅     |
| APP-TABLES-RULES-026 | An AI chat asked to change a locked field reports the rule's message and the record keeps its value                                                                            | ✅     |
| APP-TABLES-RULES-027 | An automation step updating a locked record, started by a record trigger, fails with the rule's message, is not retried, and the record keeps its value                        | ✅     |
| APP-TABLES-RULES-028 | A manually started automation updating a locked record fails the same way                                                                                                      | ✅     |
| APP-TABLES-RULES-029 | Editing a hosted-form submission whose record is locked is refused with the rule's message in the form                                                                         | ✅     |
| APP-TABLES-RULES-030 | Pasting into, or dragging the fill handle over, a locked cell of a grid saves nothing and shows the rule's message                                                             | ✅     |
| APP-TABLES-RULES-031 | The config is refused when a single-select field declares `conditions`, with a message naming the table `rules` lock that replaces it                                          | ✅     |
| APP-TABLES-RULES-032 | `sovrium seed` writes a row a rule would refuse on any other door                                                                                                              | ✅     |
| APP-TABLES-RULES-059 | A rule whose message is a translated key refuses, and says why a field is locked, in the language of the page the person writes from; an automation keeps the default language | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/rules.ts`
- **Removed key**: `src/domain/models/app/tables/fields/field-types/selection/removed-keys.ts`
- **Upgrade note**: `src/docs/guides/upgrade-rollback.md`
- **Docs fragment**: `src/domain/models/app/tables/table-rules.docs.md`
- **Decision**: DEC-1045 in `docs/user-stories/decisions.md`

---

## Coverage Summary

| User Story                           | Title                                        | Spec Count | Status   |
| ------------------------------------ | -------------------------------------------- | ---------- | -------- |
| US-TABLES-BUSINESS-RULES-WRITE-PATHS | One Answer Whichever Way a Record Is Written | 12         | Complete |
| **Total**                            |                                              | **12**     |          |
