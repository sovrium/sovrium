# Repeating Groups and Limited Options

> **Feature Area**: Forms — Several rows of answers in one submission, and options that run out
> **Schema**: `src/domain/models/app/forms/fields/standalone.ts` (`FormFieldOptionSchema`: `limit` and `showRemaining`) and `src/domain/models/app/forms/fields/repeat.ts` (the `repeat` field kind)
> **E2E Specs**: `specs/forms/repeating-groups.spec.ts`
> **Status**: `[x]` Complete

## US-FORMS-REPEATING-GROUPS: Collect Several Rows of Answers in One Submission, and Offer Options That Run Out

**As a** developer who builds a registration, an order or an inventory form,
**I want to** let a respondent add as many rows of the same questions as she needs, each row written as a record of a child table linked to her submission, and to give an option a number of places that runs out as submissions take them,
**so that** a team registration lists its members, an order lists its lines and a workshop stops taking bookings when its seats are gone, the way a Fillout subform, a Jotform configurable list or a Jotform inventory widget does, without an automation splitting a text answer into records.

### Overview

Two capabilities, one decision ([DEC-1478](../../decisions.md)).

**A repeating group** is a field of kind `repeat`: a `label`, a child `table`, the child's relationship column `link` that points at the form's `submitTo.table`, and 1 to 20 `fields`, each a `table-field` over a column of the child table. The respondent starts with `minRows` rows (none, or one when `required`) and adds rows with the group's « Add a row » button (`addLabel` rewords it) up to `maxRows` (10 by default, 50 at most). Each row is a group named by `rowLabel` and its place (« Attendee 2 »; « Row 2 », « Ligne 2 » in French, without `rowLabel`) and has a remove button named after it (« Remove Attendee 2 », « Retirer : Ligne 2 »); the focus moves to the first question of a row just added, and every button is at least 24 pixels square.

- **One submission, all or nothing.** The server writes the form's record, then one child record per row with `link` set to it, in one transaction: if any row is refused, by a rule of the form or by the database, nothing is written and the respondent keeps every row she typed. The submission ledger stores the rows as an array under the group's `name`. The child records carry the respondent as their creator, so her data export and erasure reach them.
- **Every road applies the rows' rules.** The page, a JSON client (an array of objects under the group's name), each step of a multi-step form, drafts and autosave, and a resumed draft. The server checks the row count and every row's answers, whatever the browser did.
- **Refusals name the group and the row**: « Attendees, row 2: Email must be a valid email address », the row's question named by its label, keyed and worded in English and French; a JSON client gets `fieldErrors` named `attendees.1.email`. A row count under `minRows` is refused with « Attendees needs at least 1 row » and one over `maxRows` with « Attendees accepts at most 5 rows ».
- **Without JavaScript** the page draws `minRows` rows (at least one) and the « Add a row » button posts the page back, which is drawn again with the answers kept and one more row.
- **Escaped** wherever answers are shown: the review step, the answer copy, the submissions export (a cell starting with `=`, `+`, `-` or `@` written with a leading quote) and the console's existing submission view.
- **Not supported**, each refused when the config is read: a group beside `editAfterSubmit`, a group in a `results` summary, a `quiz`, a calculation, a recall or another field's `visibleWhen`, a `visibleWhen` or calculation inside a row, a group inside another group, a `limit` on an option inside a row, and a group on a form without `submitTo.table`.

**A limited option** carries `limit`: how many accepted submissions may choose it (1 to 100,000). `showRemaining: true` prints « 3 left » beside it. Once none is left it is drawn as sold out (« Sold out », disabled, its label kept) and a submission naming it is refused with the same sentence as an option the question never offered. A unit is taken by the ledger row the accepting transaction reserves, as `availability.maxSubmissions` counts its cap, so two respondents racing for the last place cannot both have it, and a form with a `limit` stores its ledger row on every surface. A deleted or erased submission gives its unit back, and an edit through the edit link that changes the choice moves the unit. The counts are computed once per unchanged set of answers and reused, so serving the form again costs one stamp read. A `limit` is refused when the config is read on a ranking, on a matrix, on an option of a question whose choices come from a table (`optionsSource`), and `showRemaining` without `limit`.

### Configuration

An option that runs out:

```yaml
forms:
  - id: 3
    name: workshop-booking
    title: Book a workshop
    submitTo: { table: bookings }
    fields:
      - { kind: table-field, column: full_name }
      - kind: table-field
        column: workshop
        options:
          - { value: saturday-pottery, label: Saturday pottery, limit: 12, showRemaining: true }
          - { value: sunday-weaving, label: Sunday weaving, limit: 8, showRemaining: true }
```

A repeating group:

```yaml
tables:
  - id: 1
    name: registrations
    fields:
      - { id: 1, name: team_name, type: single-line-text, required: true }
  - id: 2
    name: attendees
    fields:
      - { id: 1, name: full_name, type: single-line-text, required: true }
      - { id: 2, name: email, type: email, required: true }
      - { id: 3, name: registration, type: relationship, relatedTable: registrations }
forms:
  - id: 4
    name: team-registration
    title: Register your team
    submitTo: { table: registrations }
    fields:
      - { kind: table-field, column: team_name }
      - kind: repeat
        name: attendees
        label: Attendees
        rowLabel: Attendee
        table: attendees
        link: registration
        required: true
        maxRows: 5
        addLabel: Add an attendee
        fields:
          - { kind: table-field, column: full_name }
          - { kind: table-field, column: email }
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                                                                                                   | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-REPEAT-001                  | A respondent adds a second row with « Add an attendee », fills both rows in a browser and sends the form; the form's record and two child records linked to it are stored                                                                                                                   | ✅     |
| APP-FORMS-REPEAT-002                  | Removing a row with its « Remove Attendee 2 » button sends only the rows left; the add button is no longer offered at `maxRows`, and a JSON client sending one row more than `maxRows` or none on a required group is refused with the group's sentence                                     | ✅     |
| APP-FORMS-REPEAT-003                  | A row breaking a column's rule is refused with « Attendees, row 2: Email must be a valid email address », a JSON client gets a field error named `attendees.1.email`, and neither the form's record nor any child record is stored                                                          | ✅     |
| APP-FORMS-REPEAT-004                  | A row the database refuses (a unique column already holding the value) leaves no record of the submission and no child record, and the page keeps every row the respondent typed                                                                                                            | ✅     |
| APP-FORMS-REPEAT-005                  | Without JavaScript, « Add an attendee » posts the page back and it is drawn again with the typed answers kept and one more row; sending it stores every row                                                                                                                                 | ✅     |
| APP-FORMS-REPEAT-006                  | A draft saved with two rows is resumed with both rows filled, and a multi-step form checks a group's rows on the step that holds it                                                                                                                                                         | ✅     |
| APP-FORMS-REPEAT-007                  | Each row is a group named « Attendee 1 » (« Row 1 » without `rowLabel`), the focus moves to the first question of a row just added, the buttons are named in French on a French page (« Ajouter une ligne », « Retirer : Ligne 2 »), and each is at least 24 pixels square                  | ✅     |
| APP-FORMS-REPEAT-008                  | A row answer holding markup is written as text when the page is drawn again after a refusal, and no element of it is created                                                                                                                                                                | ✅     |
| APP-FORMS-REPEAT-009                  | A signed-in respondent's child records name her as their creator, and her data export lists them                                                                                                                                                                                            | ✅     |
| APP-FORMS-REPEAT-010                  | A group naming an unknown table, a `link` that is not a relationship to the form's table, a column the child table lacks, or a group beside `editAfterSubmit`, in a `results` summary or in another field's `visibleWhen` is refused when the config is read, naming the form and the group | ✅     |
| APP-FORMS-INVENTORY-001               | An option with `limit: 2` and `showRemaining` says « 2 left », then « 1 left » after one accepted submission, then is drawn disabled as « Sold out » after the second                                                                                                                       | ✅     |
| APP-FORMS-INVENTORY-002               | A submission naming a sold-out option is refused with the same sentence and status as a submission naming an option the question never offered                                                                                                                                              | ✅     |
| APP-FORMS-INVENTORY-003               | Five submissions sent at once for the last place store exactly one, and the four others are refused as sold out                                                                                                                                                                             | ✅     |
| APP-FORMS-INVENTORY-004               | Deleting an accepted submission gives its place back, and an edit through the edit link that changes the choice frees the old option's place and takes the new one's                                                                                                                        | ✅     |
| APP-FORMS-INVENTORY-005               | A `limit` on a ranking or matrix option, on an option of a question whose choices come from a table, or `showRemaining` without `limit`, is refused when the config is read, naming the form and the option                                                                                 | ✅     |
| APP-FORMS-REPEAT-011                  | On a form with two groups and a submission cap, a row of the second group the database refuses leaves no form record, no child record of either group and no stored submission, delivers no create to the table's webhook, and the cap's place stays free for the next team                 | ✅     |
| APP-FORMS-REPEAT-012                  | Two rows of one group giving the same address to a column that must be unique are refused naming the second row, and nothing of the submission is stored                                                                                                                                    | ✅     |
| APP-FORMS-REPEAT-013                  | Erasing a respondent's account removes the child records her rows wrote and the record of her submission; in an app with `auth`, a group whose child table has no `created-by` field is refused when the config is read                                                                     | ✅     |
| APP-FORMS-REPEAT-014                  | The submissions CSV export gives each group one column headed by its label, one line per row reading « Full name: value; Email: value », and a row value starting with `=` takes a leading quote                                                                                            | ✅     |
| APP-FORMS-REPEAT-015                  | A row naming, in a link column of the child table, a record the respondent may not read is refused exactly as a row naming a record that does not exist, before anything is stored, while a record the column offers her is stored                                                          | ✅     |
| APP-FORMS-REPEAT-016                  | On the second step of a form, Add adds and announces a row and the step stays where it is, with no step request sent                                                                                                                                                                        | ✅     |
| APP-FORMS-REPEAT-017                  | After a keystroke in a row, on a step followed by a step shown on a condition, Add stays in its group and adds a row with the focus in it, Remove still removes a row, and the form then sends                                                                                              | ✅     |
| APP-FORMS-REPEAT-018                  | The same holds on a step that branches to another step on a condition                                                                                                                                                                                                                       | ✅     |
| APP-FORMS-REPEAT-019                  | On a form ending on a review, with the group on its last step, the review offers the form's own send button under its label, never Add or Remove, and files the answers                                                                                                                     | ✅     |
| APP-FORMS-REPEAT-020                  | A timed form sending at zero marks its own send button as pending, never Add or Remove, and files the answers                                                                                                                                                                               | ✅     |
| APP-FORMS-INVENTORY-006               | On a form writing to a table, an edit through the edit link that moves a booking to another limited option writes the new option into the record, and the stored submission names that record                                                                                               | ✅     |
| APP-FORMS-INVENTORY-007               | A submission choosing a limited option that the table refuses (a unique column already holding the value) takes no place: the option still shows the same count left and nothing of the refused answers is stored                                                                           | ✅     |
| APP-FORMS-INVENTORY-008               | Several edits sent at once moving bookings to an option with one place left store exactly one move, and the others are refused as sold out                                                                                                                                                  | ✅     |
| APP-FORMS-INVENTORY-009               | A `limit` on an option of a question written to a write-only column is refused when the config is read, naming the form and the option                                                                                                                                                      | ✅     |
| APP-FORMS-REPEATING-GROUPS-REGRESSION | A team registers three attendees for a limited workshop, and the workshop sells out                                                                                                                                                                                                         | ✅     |

**Unit contracts** (no E2E road reaches them):

- the server's check of a group of 50 rows of 20 questions takes under 20 milliseconds;
- serving a form whose options carry limits reads only the limited questions' answers of the form's counted submissions, through the index on form and status;
- the review step and the mailed copy of answers list a group under its label, one line per row reading « Label: value; Label: value » in the row's question order, as text (`form-answer-copy-service.ts` and the review-step builder are pure, so their unit tests hold it);
- the submission write path runs the ledger row, the form's record and every group's rows on one transaction handle, and starts no record automation, webhook delivery or realtime change before that transaction commits (a unit test with a failing second group asserts no dispatch was called);
- an edit that moves to a limited option takes its unit through the same guarded, locked count as a first submission (the repository's reservation, not a read then an update);
- the walking unit test of the form keys covers `sovrium.form.repeatRowNamed`, `repeatTooFewNamed`, `repeatTooManyNamed`, `repeatAdd`, `repeatRemove`, `repeatRowName`, `optionRemaining` and `optionSoldOut`, each in English and French.

### Implementation References

- **Schema**: `src/domain/models/app/forms/fields/standalone.ts` (the limit and the count shown on each option); the `repeat` kind, `repeat.ts` under `forms/fields`, joins `FormFieldSchema`'s union with the readers that switch on a field's kind
- **Load-time rules**: a `form-repeat-validation.ts` and the option rules in `form-choice-extras-validation.ts`
- **Submission**: the acceptance writes the parent and child records in one transaction; the option counts are read from the ledger, the accepting transaction reserving its row as the submission cap does
- **Migrations**: none
- **Words**: `interpreter-ui-strings-form-questions.ts`
- **E2E spec**: `specs/forms/repeating-groups.spec.ts`
- **Related**: [fields.md](./fields.md), [question-types.md](./question-types.md), [save-and-resume.md](./save-and-resume.md)
