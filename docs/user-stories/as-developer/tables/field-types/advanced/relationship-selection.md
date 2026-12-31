# Relationship Fields — A Link's Choices Limited to a View or a Filter

> **Feature Area**: Tables - Field Types - Relationship
> **Schema**: `src/domain/models/app/tables/fields/field-types/relational/relationship-selection.ts`
> **E2E Spec**: `specs/tables/field-types/advanced/relationship-selection.spec.ts`
> **Parent story**: [Relationship Fields](./relationship.md)

---

## US-TABLES-FIELD-TYPES-ADVANCED-RELATIONSHIP-SELECTION: A link's choices limited to a view or a filter

**As a** developer building a sales pipeline,
**I want to** say which records a link offers, as a view of the related table, a filter, or a filter on the record being edited,
**so that** a deal is only ever linked to an active company and to a contact of that company, whichever page, form or script writes it.

> **Decision**: `docs/user-stories/decisions.md` DEC-1535.

### Configuration

```yaml
tables:
  - id: 1
    name: companies
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: status, type: single-line-text }
    views:
      - id: active_companies
        name: Active companies
        filters: { and: [{ field: status, operator: equals, value: active }] }
  - id: 2
    name: contacts
    fields:
      - { id: 1, name: name, type: single-line-text }
      - {
          id: 2,
          name: company,
          type: relationship,
          relatedTable: companies,
          relationType: many-to-one,
        }
  - id: 3
    name: deals
    fields:
      - { id: 1, name: name, type: single-line-text }
      - id: 2
        name: company
        type: relationship
        relatedTable: companies
        relationType: many-to-one
        displayField: name
        selection: { view: active_companies }
      - id: 3
        name: contact
        type: relationship
        relatedTable: contacts
        relationType: many-to-one
        displayField: name
        selection:
          filter: { field: company, operator: equals, value: $record.company }
```

### Acceptance Criteria

| Spec ID                                                  | Criterion                                                                                                                                                                                                                                              | Status |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-054                  | A deal's company picker on an edit form offers only the companies its view lists, and the company chosen there is saved                                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-055                  | A write linking a deal to a company its view does not list is refused with 400 naming the field and writes nothing, while a deal keeps, and may save again, a link whose company has since left the view                                               | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-056                  | A contact is accepted only when it belongs to the deal's own company, judged on the company the same write sets, on a create, an update and a batch alike                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-057                  | A company the writer may not read is neither offered nor linkable, and linking it is answered exactly as linking a company that does not exist                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-058                  | `sovrium validate` refuses a selection on a one-to-many link, an empty one, one naming a missing view or field, and one comparing a field a role writing the link may not read, naming the table and field                                             | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-059                  | `sovrium validate` refuses a selection comparing a field, or reading a field of the record, that a role writing the link reads only masked                                                                                                             | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-060                  | `sovrium validate` refuses a selection whose view sorts its records by a field a role writing the link may not read                                                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-061                  | `sovrium validate` refuses a selection on a many-to-many link that the related table also writes through a reciprocal field                                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-062                  | The offered-records read lists a member exactly the records a deal's link offers her, in the view's order, reading the record's own values from the values sent or the record named, and each listed record is accepted on a write                     | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-063                  | The offered-records read answers the same 404 for a link field that does not exist, one without a selection, one the caller may not write and a record she may not read, and 400 for values that are not an object                                     | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-064                  | A selection comparing with the signed-in person offers in the picker exactly the records a write accepts, with a negated operator as with a plain one                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-065                  | A page holding a link with a selection carries neither the selection's view, its filter, its literal values nor a reference to the signed-in person                                                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-066                  | For a condition on a link's display text, on a many-to-many field and on a list of people, the records the picker offers are exactly the records a write accepts                                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-067                  | A hosted form's link question offers only the records the selection holds, and a submitted record outside them is answered exactly as a record that does not exist, with nothing written                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-068                  | `sovrium validate` refuses a form writing a link whose selection compares a field its table withholds from some of its readers, reads a field of the record, or reads the signed-in person on a form anyone may open                                   | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-069                  | Duplicating a record whose link has since left the selection writes the copy without that link and keeps the source's link                                                                                                                             | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-070                  | A hosted form answer the mapping files into a link column is judged as a question bound to the link: a record outside the selection and a record the visitor may not read are answered exactly as a record that does not exist, and nothing is written | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-071                  | `sovrium validate` counts a form whose mapping files an answer into a link as a form writing that link, and refuses it on the same terms as a question bound to it                                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-RELATIONSHIP-SELECTION-REGRESSION | A sales team links a deal to an active company and to one of its contacts, sees a churned company and another company's contact refused, and keeps an older link                                                                                       | ✅     |

### Behaviour

**One rule for the picker and the write.** `selection` limits a link to the records a view of the related table lists, those meeting a filter, or both. A picker (a grid cell, a form, a sheet, the record picker) offers only those records, and a write a person makes may add only those. A filter may compare with the record being written as `$record.<field>`, so a deal's contact is limited to the deal's own company; on a new record the values typed so far are read.

**Only what a write adds is judged.** A link the record already holds stays, even when its target has since left the view, and saving the record again keeps it. A write that adds a record the selection does not offer is refused whole with `400` and `<field>: the linked record is not one this field offers`, naming nothing of the record it refused. A record the writer may not read is answered exactly as a record that does not exist.

**Who is held to it.** Every write a person makes: the records API (create, update, batch, upsert, import), forms, restores, duplicates, record templates, and a person's writes through the chat or an MCP client. Automations, an AI agent's own declared actions, seeds and a command-line import write as the app and are not limited.

**One answer, on the server.** A picker reads the records a link offers from the records API, naming the link (`GET /api/tables/{related}/records?offeredFor=<table>.<field>`, with the record being edited as `recordId` and the values typed so far as `values`). The server applies the selection there exactly as it applies it to a write, so the picker offers precisely the records a write accepts, whatever the condition: a translated field, a link's display text, a many-to-many field, a list of people. The page itself carries only that the link has a selection and which of the record's own fields it reads, never the view, the filter or its values. The read answers the same 404 for every link the caller may not use this way.

**Nothing to read through it.** The picker lists records through the reads its user already has. A selection that compares, or sorts by, a field some role writing the link may not read whole, masked fields included, is refused when the config is read, so the choices never tell anyone a value they could not read.

**Forms.** A hosted form judges a selection with its own authority, as it reads its choices: its question offers the records both its choices and the selection hold, the signed-in person read as the respondent, and a link outside them is answered exactly as a record that does not exist. A form's choices are public to whoever may open it, so a selection a form writes may compare only fields its table withholds from none of its readers, may not read the record's own values, and may name the signed-in person only on a form that requires signing in. Each row of a repeating group is held to the same check as a question of the form.

**Duplicates.** A duplicate copies each link the selection still offers; a link that has since left it is left out of the copy, as a link to a record the caller may not read is.

**Refused when the config is read**, by `sovrium validate` and at start: on a `one-to-many` link; on a many-to-many link the related table also writes through a reciprocal field; with neither `view` nor `filter`; naming a view the related table lacks; naming a field the related table, or the record (`$record.<field>`), lacks; comparing or sorting by a field a role, a group or a form writing the link may not read whole.

**Out of scope.** Limiting a lookup's or a rollup's source records (they have `filters`); judging a many-to-many link from its reciprocal side.

### Implementation References

- **Decision**: `docs/user-stories/decisions.md` DEC-1535
- **Schema**: `src/domain/models/app/tables/fields/field-types/relational/relationship-selection.ts` (carried by `relationship-field.ts`)
- **E2E Spec**: `specs/tables/field-types/advanced/relationship-selection.spec.ts`
- **Sibling criteria**: `specs/tables/field-types/advanced/relationship.spec.ts`, `specs/tables/field-types/advanced/relationship-capacity.spec.ts`
- **Write check**: `src/application/use-cases/tables/link-target-check.ts` (`refuseUnreadableLinkTargets`)
- **Picker candidates**: `src/presentation/islands/parts/record-candidates.ts` (`buildCandidatesUrl`, `CandidateScope`)
- **Unit contract**: the write check's conditions pass through the records list's masked-field rewrite, so a field is never compared with its stored text for a person who reads it masked
