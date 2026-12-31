# Inline Relationship Create

> **Feature Area**: Forms — embedded forms with parent-record prefill
> **Schema**: `src/domain/models/app/forms/prefill.ts`
> (`InlinePrefillSchema`)
> **E2E Specs**: `specs/forms/inline-relationship-create.spec.ts`

---

## Overview

Inline relationship create lets a form embedded inside a parent record
(e.g., "+ New ticket" button on a Project detail page) **automatically
prefill the relationship field** that ties the new child record back to
the parent. The pattern matches Noloco's documented "Add to view" feature:
"the New Record Form will be brought up… the Project field value will be
prefilled."

The schema introduces a `$parent.<path>` prefill source alongside the
existing `$query.<name>` and `$user.<prop>` references. The
`lockPrefill: bool` flag controls whether the user may override the
prefilled value: when `true`, the field is hidden from the UI but the
value is still submitted; when `false` (default), the field is shown with
the prefilled value as the initial state.

Single AND multi-relationship fields are supported (Noloco's "linked
record" + multi-select equivalents). On submit, the engine **revalidates
parent existence** to defend against stale parent references (Noloco's
documented behaviour).

---

## US-FORMS-INLINE-RELATIONSHIP-CREATE: Inline Relationship Create

**As a** developer,
**I want to** embed a child-creation form inside a parent record's detail
page with the relationship field prefilled,
**so that** users can add child records (tickets, comments, line items)
in-place without manually picking the parent every time.

### Configuration

The full shape: a top-level form, a page bound to a parent record via
page-level `dataSource: { mode: single }`, and an embedded `formRef` form
that auto-prefills the relationship column from `$parent.<field>`. The
page-level `dataSource` also exercises `filter`, `sort`, and `pagination`
because in real apps the parent-detail page typically lists related
children below the form (e.g. a Project page showing the Project's existing
Tickets next to the "+ new ticket" form). One filter is a literal
(`status = open`), the other is a `$currentUser` reference resolved
per-request — covers both branches of `dataSource.filter[].value`.

```yaml
forms:
  - name: new-ticket
    submitTo: { table: tickets }
    fields:
      - kind: table-field
        column: title
        required: true
      - kind: table-field
        column: project_id
      - kind: table-field
        column: reporter_id

pages:
  - name: project-detail
    path: /portal/projects/:id
    dataSource: # page-level binding — $parent resolves against this record
      table: projects
      mode: single
      param: id
      fields: [id, name, owner_id]
      filter:
        - field: status
          operator: eq
          value: open
        - field: ownerId
          operator: eq
          value:
            kind: currentUser
            path:
              kind: scalar
              name: id
      sort:
        - field: createdAt
          direction: desc
      pagination:
        pageSize: 20
        style: numbered
    components:
      - type: text
        element: h2
        content: $record.name
      - type: form
        formRef: new-ticket
        inlinePrefill:
          prefill:
            project_id: $parent.id
            reporter_id: $user.id
          lockPrefill: true # project_id and reporter_id are hidden
```

#### Reusable Component Templates with `inlinePrefill`

The same `inlinePrefill` shape works on top-level reusable component
templates declared in `app.components[]` — useful when the same
"+ new child record" pattern appears on several parent-detail pages and
the team wants to package it once and `$ref` it from each page. Two
templates are shown: a flat `type: form` template that embeds the
prefill on the template root, and a wrapper `type: container` template
whose `children` include a prefill-bearing form (covers both
`components.inlinePrefill` and `components.children.inlinePrefill`).

```yaml
components:
  # Flat template — drop directly on a parent-detail page
  - name: new-ticket-inline
    type: form
    formRef: new-ticket
    inlinePrefill:
      prefill:
        project_id: $parent.id
      lockPrefill: true

  # Wrapper template — heading + form, both inside a container
  - name: ticket-quick-create
    type: container
    children:
      - type: text
        element: h2
        content: $title
      - type: form
        formRef: new-ticket
        inlinePrefill:
          prefill:
            project_id: $parent.id
          lockPrefill: true
```

### Acceptance Criteria

| Spec ID                                              | Criterion                                                                                                                                                                                                                                                                                                                               | Status |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-INLINE-CREATE-001                          | `$parent.<field>` prefill resolves the parent record's field at render time                                                                                                                                                                                                                                                             | ✅     |
| APP-FORMS-INLINE-CREATE-002                          | `lockPrefill: true` hides the prefilled field from the UI but submits its value                                                                                                                                                                                                                                                         | ✅     |
| APP-FORMS-INLINE-CREATE-003                          | `lockPrefill: false` (default) shows the field with the prefill as the initial value; user may change                                                                                                                                                                                                                                   | ✅     |
| APP-FORMS-INLINE-CREATE-004                          | Multi-relationship fields prefill an array (e.g., `tags: $parent.tags`)                                                                                                                                                                                                                                                                 | ✅     |
| APP-FORMS-INLINE-CREATE-005                          | Submit revalidates parent existence; if the parent was deleted, the request returns 422                                                                                                                                                                                                                                                 | ✅     |
| APP-FORMS-INLINE-CREATE-REGRESSION                   | User can complete full inline-create workflow                                                                                                                                                                                                                                                                                           | ✅     |
| APP-FORMS-INLINE-CREATE-006                          | Locked `$record.id` prefill renders a hidden input with the resolved host-record id, not the literal                                                                                                                                                                                                                                    | ✅     |
| APP-FORMS-INLINE-CREATE-007                          | Locked `$record.<non-id-field>` prefill resolves that column's value from the host record                                                                                                                                                                                                                                               | ✅     |
| APP-FORMS-INLINE-CREATE-RECORD-TOKEN-REGRESSION      | User can complete full `$record`-token inline-prefill workflow                                                                                                                                                                                                                                                                          | [ ]    |
| APP-FORMS-INLINE-CREATE-008                          | A form placed with `formRef` in a container on a record page resolves `inlinePrefill` `$parent.<field>`, rides a locked link in a hidden input, and creates the child linked to the page record                                                                                                                                         | ✅     |
| APP-FORMS-INLINE-CREATE-009                          | The same embed placed in a tab panel of the record page resolves `$parent.<field>` and creates the child linked to the page record                                                                                                                                                                                                      | ✅     |
| APP-FORMS-INLINE-CREATE-010                          | The same embed placed in a dialog on the record page resolves `$parent.<field>` and creates the child linked to the page record                                                                                                                                                                                                         | ✅     |
| APP-FORMS-INLINE-CREATE-INLINE-CRUD-REGRESSION       | A form placed with `formRef` links its child to the page record wherever it sits                                                                                                                                                                                                                                                        | [ ]    |
| APP-FORMS-INLINE-CREATE-011                          | A link hidden in the form's own declaration and filled from the page record accepts only a record its submitter may open that page for, judged when the form is submitted; any other value is answered exactly as a record that does not exist, and nothing is stored                                                                   | ✅     |
| APP-FORMS-INLINE-CREATE-HIDDEN-PIN-REGRESSION        | A client files a ticket only under a project she may open                                                                                                                                                                                                                                                                               | [ ]    |
| APP-FORMS-INLINE-CREATE-012                          | The page record a locked-prefill submission names is revalidated as its submitter reads it: a parent she may not read, or one in the trash, is answered exactly as a parent that does not exist (same status and body), and nothing is stored                                                                                           | ✅     |
| APP-FORMS-INLINE-CREATE-013                          | A page record whose table's read grant leaves out the submitter's role is answered exactly as a parent that does not exist (same status and body), while a submitter the grant admits is served, and nothing is stored for the refused one                                                                                              | ✅     |
| APP-FORMS-INLINE-CREATE-014                          | A page record the app's highest role reads through its bypass of row-level rules, and that the page shows her, is accepted when she submits from that page                                                                                                                                                                              | ✅     |
| APP-FORMS-INLINE-CREATE-015                          | Under a read rule naming the submitter's email, her own page record is accepted, and a page record whose compared field is empty is answered exactly as one that does not exist, and nothing is stored for it                                                                                                                           | ✅     |
| APP-FORMS-INLINE-CREATE-WHOLE-SESSION-REGRESSION     | A site note is accepted under every record the page shows its submitter, and under no other                                                                                                                                                                                                                                             | [ ]    |
| APP-FORMS-INLINE-CREATE-016                          | A page record of a table with no row-level rule, readable only through a role an assignment gives, is answered exactly as one that does not exist, as the records API answers it                                                                                                                                                        | ✅     |
| APP-FORMS-INLINE-CREATE-017                          | A fault reading the submitter's assignments refuses the page record exactly as a missing one, never with a server error, and nothing is stored                                                                                                                                                                                          | ✅     |
| APP-FORMS-INLINE-CREATE-ASSIGNMENT-SCOPE-REGRESSION  | An assigned engineer requests access only under a record her assignment opens                                                                                                                                                                                                                                                           | [ ]    |
| APP-FORMS-INLINE-CREATE-018                          | A signed-out reader leaves a comment from the page of a published essay served by a `collection` page, whose hidden link carries the essay's id, and the comment is stored under that essay                                                                                                                                             | ✅     |
| APP-FORMS-INLINE-CREATE-019                          | A hidden link filled from a `collection` page accepts only a record that page would show its submitter: a record the collection's `filter` leaves out (even one its table opens to her), a record the table's row rule keeps from her, and a deleted record are each answered exactly as one that does not exist, and nothing is stored | ✅     |
| APP-FORMS-INLINE-CREATE-020                          | A signed-in submitter is held to the same `collection`: her comment on a record the collection shows is stored, and one naming a record the collection's `filter` leaves out, though she can read it through the records API, is answered exactly as one that does not exist                                                            | ✅     |
| APP-FORMS-INLINE-CREATE-COLLECTION-PIN-REGRESSION    | A reader comments on the essay she reads, and on no post its page would not show her                                                                                                                                                                                                                                                    | [ ]    |
| APP-FORMS-INLINE-CREATE-021                          | A hidden link filled from a page bound to one record by a `filter` accepts only a record that filter admits: a record it leaves out, though its table opens it to the submitter, is answered exactly as one that does not exist, and nothing is stored                                                                                  | ✅     |
| APP-FORMS-INLINE-CREATE-022                          | A page record its submitter's list does not admit, on a table where a grant admits the rows she reads, is answered exactly as one that does not exist, and nothing is stored                                                                                                                                                            | ✅     |
| APP-FORMS-INLINE-CREATE-SINGLE-FILTER-PIN-REGRESSION | A site lead logs an expense under an active project's page, and under no project that page's filter leaves out                                                                                                                                                                                                                          | [ ]    |
| APP-FORMS-INLINE-CREATE-023                          | A link hidden in the form's own declaration and filled from a page address parameter (`$param.<name>`) stores the existing record it names; a record that does not exist answers 400 naming the field, and a record its submitter may not read is answered exactly as a missing one                                                     | ✅     |
| APP-FORMS-INLINE-CREATE-024                          | A hidden link filled from the query string (`$query.<name>`), in the form's own `prefill` or in a page `inlinePrefill`, stores the existing record it names, and a record its submitter may not read is answered exactly as one that does not exist                                                                                     | ✅     |
| APP-FORMS-INLINE-CREATE-025                          | A hidden link naming a record its submitter may not read is refused at the same cost, counted in database statements, as one naming a record that does not exist                                                                                                                                                                        | ✅     |
| APP-FORMS-INLINE-CREATE-026                          | A hidden link filled from the page address whose field lists an `optionsSource` stores any row that source offers, whoever submits, and answers a row the source leaves out exactly as a missing one, at the same cost                                                                                                                  | ✅     |
| APP-FORMS-INLINE-CREATE-027                          | A hidden link filled from an input of the reusable component its form is placed through stores the record each page gives that input, and answers a record no page would have put there for this submitter exactly as one that does not exist, storing nothing                                                                          | ✅     |

### The parent is revalidated as its submitter reads it (APP-FORMS-INLINE-CREATE-012 / -013)

The revalidation on submit reads the page record named by the submission's `Referer` through the
same gates the page applied when it drew that record for the same person: live rows only, the
table's read grant over her role, groups and assignment roles, and the table's row-level read
rule. The answer therefore never tells a submitter whether a row she cannot open exists, and a
parent in the trash is refused.

### The parent is revalidated as the whole of its submitter reads it (APP-FORMS-INLINE-CREATE-014 to -017)

The revalidation judges the page record against the whole of the submitter's session, as the page
that drew it does:

- the app's highest custom role, which reads every row, may file under any parent the page shows
  her (`-014`);
- under a rule comparing a field with `$currentUser.email`, her own parent is accepted and a parent
  whose field is empty is refused (`-015`);
- a role she holds only through an assignment opens nothing in a table that declares no row-level
  rule, as in the records API (`-016`);
- a fault reading her assignments refuses, and never answers `500` (`-017`).

The rule: the page, the hosted form and the records API judge one record with one reader — her id,
her role as the app ranks it, her email, her groups, and the roles her assignments give only on a
table with row-level rules — and a fault reading any part of it refuses rather than errors.

### A hidden link names a record its submitter may open (APP-FORMS-INLINE-CREATE-011)

`lockPrefill` hides a key on the page that embeds the form, but the same form is served on its own
at `/forms/:name`, where a field it does not hide is shown and its choices offered. Pinning a link
to the page's record is therefore declared on the form: a field `hidden: true` accepts only the key
of a record whose page the submitter may open, judged when the form is submitted — so a grant
withdrawn after the page was opened is honoured. Any other key is answered exactly as a record that
does not exist. Decision: DEC-240.

### A hidden link filled from a collection page (APP-FORMS-INLINE-CREATE-018 to -020)

A `collection` page — one page serving every record of a table at its own address — draws
`$parent` from the record its address names, so a form it embeds with
`inlinePrefill: { prefill: { post: $parent.id } }` renders that record's id into a hidden link,
exactly as a page bound to one record does.

A collection page shows a record only when the collection's own `filter` admits it and its
submitter may read it. The hidden link accepts exactly those records, judged when the form is
submitted: a record the `filter` leaves out (a draft, even on a table open to everyone), a record
the table's row rule keeps from the submitter, and a deleted record are each answered exactly as a
record that does not exist, and nothing is stored. The rule holds for a signed-out reader and a
signed-in one alike.

### A link filled from the page address (APP-FORMS-INLINE-CREATE-023)

A page address parameter is written by the visitor, as a query parameter is, so `$param.<name>` pins nothing. The hidden link accepts a record the form would offer its submitter, one she may read; a record that does not exist answers `400` naming the field, and a record she may not read answers exactly the same, so the answer never tells her it exists.

### A link filled from the query string (APP-FORMS-INLINE-CREATE-024)

The same contract holds for the query string. A hidden link filled from `$query.<name>`, whether the form's own `prefill` names it or the `inlinePrefill` of the page that places the form, accepts a record of the linked table its submitter may read. A record that does not exist answers `400` naming the field, and a record she may not read answers exactly the same, status and body, and nothing is stored.

### A refused hidden link costs the same (APP-FORMS-INLINE-CREATE-025)

A hidden link naming a record its submitter may not read and one naming a record that does not exist get the same status and body, and the same number of database statements. A submission's hidden links are judged before its visible links, so when both fail the refusal names the hidden one.

### A hidden link with its own option source (APP-FORMS-INLINE-CREATE-026)

When the field lists an `optionsSource`, the author offers its rows to everyone who may open the form, so a hidden link filled from the address accepts any row the source offers, even to a submitter who cannot read the linked table elsewhere. Nothing beyond it: a row the source's filter leaves out is answered as a missing one, status, body and statement count alike.

### A page record its submitter's list does not admit (APP-FORMS-INLINE-CREATE-022)

The page record a locked prefill names is revalidated as the records API reads it to its submitter, row admission included. On a table where a grant admits the rows she reads (a table listed in `auth.scopeTables` whose own field rules leave her role no field), a record no grant of hers names is, to her submission, a record that does not exist: the answer is exactly the missing record's `422`, status and body, and nothing is stored.

### A hidden link filled through a reusable component (APP-FORMS-INLINE-CREATE-027)

A form can sit in a component of the app's `components`, its prefill reading an input of that
component (`prefill: { project: $project }`), and each page that places it says what the input is
(`vars: { project: $parent.id }`).
What a submission accepts is what each placement renders, one placement at a
time, for this submitter: never more because the form is shared, and never an unknown input taken
as "any record".

### A hidden link filled from a page bound to one record by a filter (APP-FORMS-INLINE-CREATE-021)

A page bound to one record by `dataSource: { mode: single, filter }` shows only a record its
filter admits (`APP-PAGES-DATA-054` to `-056`, DEC-461), so the hidden link it renders names only
such a record, and the submission holds it to the same filter, exactly as a collection page's.
A submission posted
under a record the page never shows, an archived project for one, is refused.

### Competitive Precedent

- **Noloco** — "If you click the New button, you will be brought to the New
  Record Form for the Task table, but the Project field value will be
  prefilled. You can hide this field by opening the editor sidebar and
  hiding the field — the value will still be passed through."
- **Softr** — Form prefill via URL query params (`&prefill_tagname=value`).
  Documented limitation: doesn't work for linked records. Sovrium's
  `$parent.<field>` resolves linked records natively.
- **Airtable Interfaces** — Default values supported but require manual
  configuration; no first-class parent-context resolution.
- **Glide** — Form-Container components with default values. No
  declarative parent-context shorthand.

### Implementation References

- **Schema**: `src/domain/models/app/forms/prefill.ts` —
  `InlinePrefillSchema`, `PrefillSourceSchema` (extended with `$parent` regex)
- **Server resolution**: parent context comes from the page's
  single-record `dataSource`, or from the record a
  `collection` page serves, passed to the form rendering layer
- **Submission pin**: `src/application/use-cases/forms/submit-form-hidden-pins.ts`
  re-derives the values a page could have rendered into a hidden link
- **Validation**: existing form-submit validation pipeline; parent
  revalidation runs before the row insert

### The `$record.<field>` token

`inlinePrefill.prefill` accepts `$record.<field>` and
resolves it identically to `$parent.<field>` against the page's
`dataSource: { mode: 'single' }` record. `$record.id` resolves to the host
record's id; `$record.<non-id-field>` resolves that column's value. Under
`lockPrefill: true`, the resolved value is emitted as a hidden input.

**Implementation references:**

- **Schema**: `src/domain/models/app/forms/prefill.ts` —
  `PrefillSourceSchema`'s reference regex accepts `$record` as well as
  `$query` / `$user` / `$parent`
- **Server resolution**: `src/presentation/render/forms/form-ref-resolver.ts`
  `resolvePrefillValue` / `resolvePrefillMap` — read the `$record.` prefix the
  same as `$parent.` (resolve against `ctx.parentRecord`, the host page's
  `mode: 'single'` record from `page-parent-resolver.ts`)
- **E2E Specs**: `specs/forms/inline-relationship-create.spec.ts`
  (APP-FORMS-INLINE-CREATE-006 / 007 / RECORD-TOKEN-REGRESSION)
