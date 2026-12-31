# CRUD Components

> **Feature Area**: Pages - CRUD Operations
> **E2E Specs**: `specs/pages/crud-components/`

---

## Overview

Sovrium pages can include CRUD components that generate forms and actions based on table schema definitions. These components are configured declaratively using `action.type: 'crud'`. On a page `form`, the operation is `update`: the form edits the record a page shows; a `delete` runs from a confirmation. Forms are auto-generated from table field definitions and respect table-level permissions for authorization.

> **Adding a record is not a page form's job ([DEC-264](../../decisions.md)).** A form that creates a row is a top-level `forms[]` entry placed on the page with `formRef` ([forms/README.md](../forms/README.md)); a `crud` create action on a page `form` is refused when the config is read. That behaviour is specified once under [forms/](../forms/README.md). `create` stays a valid `crud` operation on other components (a button, a calendar's date click).

---

## US-PAGES-CRUD-COMPONENTS-002: Update Record Form

**As a** developer,
**I want to** add an update form to a page that pre-fills with existing record data,
**so that** users can edit existing records with a familiar form experience.

### Configuration

```yaml
pages:
  - name: edit-post
    path: /posts/:id/edit
    meta:
      lang: en-US
      title: Edit Post
      description: Edit an existing post
    components:
      - type: form
        props:
          id: edit-post-form
        dataSource:
          table: posts
          mode: single
          param: id
        action:
          type: crud
          operation: update
          table: posts
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                         | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CRUD-006                       | `operation update` renders form pre-filled with existing data                                                                                                                                                                                     | ✅     |
| APP-PAGES-CRUD-007                       | Form fields reflect current record values from data source                                                                                                                                                                                        | ✅     |
| APP-PAGES-CRUD-008                       | Modified fields validated before submission                                                                                                                                                                                                       | ✅     |
| APP-PAGES-CRUD-009                       | Update operation requires update permission                                                                                                                                                                                                       | ✅     |
| APP-PAGES-CRUD-035                       | `update: 'authenticated'` renders the form for every signed-in role, hidden for anonymous                                                                                                                                                         | ✅     |
| APP-PAGES-CRUD-018                       | Successful update persists changes to database                                                                                                                                                                                                    | ✅     |
| APP-PAGES-CRUD-019                       | Successful update triggers `onSuccess` redirect                                                                                                                                                                                                   | ✅     |
| APP-PAGES-CRUD-038                       | An object-valued `json` field shows as JSON text in the update form, both server-rendered and after hydration, never as `[object Object]`                                                                                                         | ✅     |
| APP-PAGES-CRUD-039                       | A form nested on a page bound to one record, naming only that page's table, opens with the record's values                                                                                                                                        | ✅     |
| APP-PAGES-CRUD-040                       | Saving that form updates the page's record: no second record is created                                                                                                                                                                           | ✅     |
| APP-PAGES-CRUD-041                       | A form on the same page bound to a different table opens empty                                                                                                                                                                                    | ✅     |
| APP-PAGES-CRUD-UPDATE-REGRESSION         | User can complete full update record workflow                                                                                                                                                                                                     | ✅     |
| APP-PAGES-CRUD-PREFILL-REGRESSION        | An editor edits a post from a page bound to it, and only the matching form inherits the record                                                                                                                                                    | [ ]    |
| APP-PAGES-CRUD-043                       | A single-record form never puts a field the visitor may not read in the page, and prefills the readable ones                                                                                                                                      | ✅     |
| APP-PAGES-CRUD-044                       | The same single-record form opens with the restricted fields filled in for an admin                                                                                                                                                               | ✅     |
| APP-PAGES-CRUD-045                       | A visitor the table read permission refuses gets the page without the record                                                                                                                                                                      | ✅     |
| APP-PAGES-CRUD-046                       | A single-record form does not put a column it does not list in the page                                                                                                                                                                           | ✅     |
| APP-PAGES-CRUD-047                       | Saving a single-record form leaves the fields the visitor may not read unchanged                                                                                                                                                                  | ✅     |
| APP-PAGES-CRUD-048                       | A single-record form bound to a record the row-level rule hides puts none of it in the page                                                                                                                                                       | ✅     |
| APP-PAGES-CRUD-PRUNING-REGRESSION        | A manager reviews a report through a single-record form that carries only what they may read                                                                                                                                                      | [ ]    |
| APP-PAGES-CRUD-049                       | Saving a single-record form that leaves an optional date empty saves the fields that changed                                                                                                                                                      | ✅     |
| APP-PAGES-CRUD-050                       | Saving a single-record form without choosing a new file keeps the record attachment                                                                                                                                                               | ✅     |
| APP-PAGES-CRUD-051                       | A single-record form saves the record chosen in its many-to-one field                                                                                                                                                                             | ✅     |
| APP-PAGES-CRUD-052                       | A single-record form with an untouched many-to-many field saves and keeps the links                                                                                                                                                               | ✅     |
| APP-PAGES-CRUD-053                       | Saving an edit form without scripts (the form posted natively) fires the record automations an edit through the records API fires                                                                                                                 | ✅     |
| APP-PAGES-CRUD-054                       | Saving an edit form without scripts is refused on a record a lock rule of its table has locked, with the rule's message, and the record keeps its values                                                                                          | ✅     |
| APP-PAGES-CRUD-112                       | An edit form draws a field a lock rule keeps from changing on the record as disabled, with the rule's message beside it, and a save a table rule refuses shows the rule's message beside the field it names while the record keeps its values     | ✅     |
| APP-PAGES-CRUD-113                       | An edit form offers, for a field a transition rule moves, only the values the record may move to                                                                                                                                                  | ✅     |
| APP-PAGES-CRUD-DESK-REGRESSION           | An editor saves a post from its edit page with its date, cover, author and tags intact                                                                                                                                                            | [ ]    |
| APP-PAGES-CRUD-NATIVE-SAVE-REGRESSION    | An edit form saved without scripts runs the records API write                                                                                                                                                                                     | [ ]    |
| APP-PAGES-CRUD-NATIVE-SAVE-REGRESSION-2  | A member cannot carry a shared document out of reach through a field she may not write                                                                                                                                                            | [ ]    |
| APP-PAGES-CRUD-055                       | A single-record form opens with the links its many-to-many field already holds, counted against the field's ceiling and shown by name, and saving it untouched keeps them                                                                         | ✅     |
| APP-PAGES-CRUD-056                       | A single-record form opens with its many-to-one field showing the linked record by name                                                                                                                                                           | ✅     |
| APP-PAGES-CRUD-DESK-REGRESSION-2         | An editor opens a post with its author and tags shown, and saves it with the tags intact                                                                                                                                                          | [ ]    |
| APP-PAGES-CRUD-057                       | Clearing an optional date on an edit form with its Clear control and saving stores it empty                                                                                                                                                       | ✅     |
| APP-PAGES-CRUD-058                       | Clearing an optional number on an edit form and saving stores it empty                                                                                                                                                                            | ✅     |
| APP-PAGES-CRUD-059                       | Clearing an optional choice on an edit form and saving stores it empty                                                                                                                                                                            | ✅     |
| APP-PAGES-CRUD-060                       | Clearing a many-to-one field on an edit form and saving unlinks the record                                                                                                                                                                        | ✅     |
| APP-PAGES-CRUD-061                       | Clearing a many-to-many field on an edit form and saving removes every link                                                                                                                                                                       | ✅     |
| APP-PAGES-CRUD-062                       | On a form that saves as it is edited, clearing a date, a number, a choice and both kinds of link sends `null` for each, and each is stored empty                                                                                                  | ✅     |
| APP-PAGES-CRUD-063                       | Clearing one field leaves every field the reader did not clear as it was; a required field, and a field holding nothing, offer no Clear control                                                                                                   | ✅     |
| APP-PAGES-CRUD-064                       | The records API clears a field sent as `null` or posted with its `_clear:<field>` mark, and keeps a field posted empty without the mark                                                                                                           | ✅     |
| APP-PAGES-CRUD-DESK-REGRESSION-3         | An editor clears a post's date, reading time, section, author and tags on purpose, and nothing else moves                                                                                                                                         | [ ]    |
| APP-PAGES-CRUD-065                       | An edit form opens with only the linked records its reader may read (counted, shown and carried by the page), and saving it untouched keeps the links it hides                                                                                    | ✅     |
| APP-PAGES-CRUD-066                       | Saving an edit form without scripts is checked against the row it will write: a field the role may not write is refused as the records API refuses it, never dropped after the check. So the save cannot carry a record out of its editor's reach | ✅     |
| APP-PAGES-CRUD-067                       | An edit form never names a many-to-one link its reader may not read, and saving it untouched keeps the link                                                                                                                                       | ✅     |
| APP-PAGES-CRUD-093                       | An edit form carries no value for a link to many records into a table its reader may not read (not its ids, and not an empty list), and saving the form writes nothing to that link                                                               | ✅     |
| APP-PAGES-CRUD-LINK-SCOPE-REGRESSION     | A member edits a project whose form shows only the labels she may read, and the hidden label survives her save                                                                                                                                    | [ ]    |
| APP-PAGES-CRUD-LINK-SCOPE-REGRESSION-2   | A member edits a project filed under a label she may not read, never sees its name, and keeps it filed there                                                                                                                                      | ✅     |
| APP-PAGES-CRUD-069                       | Saving an edit form without scripts that links a row its author may not read answers as a link to a missing row and keeps the stored link                                                                                                         | ✅     |
| APP-PAGES-CRUD-LINK-SCOPE-REGRESSION-3   | A member cannot file a project under a label she may not read by saving the form without scripts                                                                                                                                                  | ✅     |
| APP-PAGES-CRUD-072                       | An update form offers a control only for a field its reader may write and names no field she may not read: its name, label and options stay out of the page                                                                                       | ✅     |
| APP-PAGES-CRUD-FIELD-STAMP-REGRESSION    | A member edits a ticket through a form that offers only what she may write and names nothing she may not read                                                                                                                                     | [ ]    |
| APP-PAGES-CRUD-073                       | An edit form bound to one record by a `filter` opens with the record its filter matches and saves over it, never over another record of the table                                                                                                 | ✅     |
| APP-PAGES-CRUD-FILTER-BINDING-REGRESSION | A visitor edits a project's budget from the project page, and the other project's budget stays as it was                                                                                                                                          | [ ]    |

The update render gate reaches the same verdict as the write path: the form is drawn for a caller the table's `update` permission admits and left out for one it refuses. `APP-PAGES-CRUD-035` is the `'authenticated'` rung of that ladder, and it carries its own control: an anonymous visitor must still be refused, so the open verdict cannot be explained by the gate having stopped gating.

### A form inherits the record of the page it sits on

A page may be bound to one post — `dataSource: { table: posts, mode: single, param: id }` at page level — and nest its form inside layout containers, naming only `dataSource: { table: posts }`.

The rule: a `form` nested anywhere on a page bound to one record inherits that record when all three hold —

1. its `dataSource.table` is the page's table,
2. its `dataSource` declares no `mode` of its own, and
3. its `crud` action is an update — the only `crud` operation a page `form` takes.

The clause has its own control on the same page: `APP-PAGES-CRUD-041` is a form bound to `authors`, a table sharing the `slug` column with `posts`, so a record shown in the wrong form would be visible.

### A single-record form carries only what the visitor may read

A form that inherits its page's record and an update form bound by its own `dataSource: { table, mode: single, param }` follow the same rule. The record a single-record form receives is the one the records API would return to the same visitor, narrowed to what the form needs:

1. a visitor the table's `read` permission refuses gets the form without any record, and the page still answers;
2. a record the table's `rowLevelPermissions.read` hides from the visitor is not given to the form either;
3. a field the visitor may not read is left out — the same projection the records API applies, including the built-in default field rules, so a form is never narrower than what the API would show the same visitor;
4. of what remains, the form carries only the fields it lists (all of them when it lists none), plus the record's `id` and its save token.

Saving must not undo the rule. A field whose value the form never received renders empty, and the table may still let the visitor write it — an omitted field-level `write` audience inherits from the table's `update`, and the records API accepts the write. `APP-PAGES-CRUD-047` pins the outcome: after a manager saves the form, the columns they may not read hold exactly what they held before. It holds because the form renders no input for a field its visitor may not read, so nothing is submitted for it.

`APP-PAGES-CRUD-044` (an admin still sees every value) and `APP-PAGES-CRUD-045` (the table-read refusal) are the controls of `APP-PAGES-CRUD-043`, `-046` and `-048`. A record the row-level rule hides answers the page's 404, exactly as a record that does not exist.

The controls follow the same reader as the values. An update form draws its controls from the per-reader field list: a control only for a field its reader may write, and nothing — no name, no label, no option — of a field she may not read, on the page the server draws before any script runs as much as on the live one (`APP-PAGES-CRUD-072`). A field she may read but not write is offered no input. An admin's form is unchanged.

An edit form bound by a `filter` edits the record its filter matches (`APP-PAGES-CRUD-073`). A project page's budget form, `dataSource: { table: budgets, mode: single, filter: [project eq $param.id] }`, edits that project's budget. The binding rule is the data-binding story's (`APP-PAGES-DATA-054` to `-056`, DEC-461). A save posted straight to the records API stays governed by the table's own `update` permission: a page's filter selects a record, it is not an access rule.

### A single-record form saves with its button (`-049` … `-052`)

Pressing the form's submit saves what the editor changed, leaves an empty optional date empty, keeps an attachment no new file replaces, links a relationship by the record it names, and keeps a to-many list the editor did not touch — and a refused save is refused whole, never half-written.

### A single-record form opens with its links (`-055`, `-056`)

A single-record form opens with every link its many-to-many field already holds — counted against the field's `maxLinked` ceiling ("3 of 5 linked") and shown by the linked records' names, each removable — and saving the form without touching that field keeps exactly those links. `-056` pins the many-to-one half: the Author picker opens reading the author's name, never the bare key.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action.ts` → `CrudActionSchema`
- **Render gate**: `src/presentation/render/page/page-crud-gating.tsx` → `isCrudUpdateAllowed`
- **Write-path evaluator**: `src/domain/models/app/auth/permission-evaluator-service.ts` → `hasUpdatePermission`
- **Single-record form resolution**: `src/presentation/render/resolve/data-source-modes.ts` → `resolveSingleMode`, and the read-plan projection in `src/domain/models/app/tables/read-access-plan-service.ts` → `stripRestrictedColumns`
- **Record inheritance**: `src/presentation/render/resolve/page-collection-resolver.ts` → `shouldInjectCollectionRecord`, and the page-level binding in `src/presentation/render/resolve/page-system-record-binding.ts` → `applyPageLevelRecordBinding`

---

## US-PAGES-CRUD-COMPONENTS-006: An Edit Form While It Saves

**As a** developer,
**I want to** have an edit form show that its save is on its way, from the press until the page moves on or the answer comes back,
**so that** an editor on a slow connection neither saves twice nor loses their place when the save is refused.

The convention is the one every control that sends a request follows ([interactive-patterns.md](./interactivity/interactive-patterns.md#in-flight-state)): disabled, marked busy, a spinner and "Saving…" in the page language. These criteria sit in their own story because `US-PAGES-CRUD-COMPONENTS-002` holds the 50 criteria a story may carry.

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                            | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-CRUD-076                       | While an edit form's save is on its way, its submit is disabled, marked busy, draws a spinner and reads "Saving…", written with the single ellipsis character, never three dots; a second press sends exactly one save               | ✅     |
| APP-PAGES-CRUD-077                       | An edit form whose `onSuccess` is a toast alone saves through the page script and stays on the page, its submit in flight until the answer, so a second press sends exactly one save                                                 | ✅     |
| APP-PAGES-CRUD-078                       | An edit form whose save is followed by a move to another page keeps its submit in flight from the saved answer until the page moves on                                                                                               | ✅     |
| APP-PAGES-CRUD-UPDATE-PENDING-REGRESSION | An editor saves a post on a slow connection and presses twice, on a form that moves on and on one that only shows a toast                                                                                                            | ✅     |
| APP-PAGES-CRUD-079                       | When an edit form's save is refused, the submit is given back with the focus on it, and the error follows                                                                                                                            | ✅     |
| APP-PAGES-CRUD-082                       | When an edit form's save is refused, its `onError.toast` shows after the inline error, with the focus already back on the submit                                                                                                     | ✅     |
| APP-PAGES-CRUD-083                       | An edit form in a dialog whose `onSuccess` sets `close: false` keeps the dialog open on the saved values, while the same form without it closes the dialog                                                                           | ✅     |
| APP-PAGES-CRUD-OUTCOME-REGRESSION        | An editor is told twice when a save is refused, and keeps a quick-edit dialog open across saves                                                                                                                                      | [ ]    |
| APP-PAGES-CRUD-084                       | An edit form in a dialog whose `onSuccess` sets `close: true` saves through the page script, shows its toast and closes the dialog without reloading the page                                                                        | ✅     |
| APP-PAGES-CRUD-CLOSE-REGRESSION          | An editor retitles a post from its dialog and keeps reading the page as the dialog closes                                                                                                                                            | [ ]    |
| APP-PAGES-CRUD-087                       | An edit form whose `onSuccess` moves to an address relative to the page (`preview`) after a toast keeps its submit in flight from the saved answer until the page leaves, and lands on that address resolved against the edit page   | ✅     |
| APP-PAGES-CRUD-088                       | An edit form whose `onSuccess.navigate` alone is a relative address (`?saved=1`) lands on that address resolved against the edit page once the record is saved                                                                       | ✅     |
| APP-PAGES-CRUD-089                       | An edit form in a dialog whose save goes through the page script — a toast beside a move that stays on the page — closes the dialog once the record is saved, as a save by a plain page post does, when `onSuccess.close` is not set | ✅     |
| APP-PAGES-CRUD-SAVE-SAME-PAGE-001        | An edit form in a dialog whose toast sits beside a `navigate` to the page it is on shows that toast once on the reloaded page, which reads the new value                                                                             | ✅     |
| APP-PAGES-CRUD-MOVE-REGRESSION           | An editor saves and moves on to addresses written relative to the edit page, and retitles a post from a dialog that closes                                                                                                           | [ ]    |

### Once it has answered (`-082`, `-083`)

A refused save shows the inline error, gives the submit back with the focus on it, and only then
raises `onError.toast` (the order every action follows). In a dialog, a saved write closes the
dialog by default; `onSuccess.close: false` keeps it open, for a quick editor saved several times in
a row. The vocabulary is the one every page action shares (DEC-508).

### A save that closes its dialog without leaving the page (`-084`)

`onSuccess.close: true` asks for the dialog to close once the write lands, so the save goes through
the page script: the record is written, the toast shows, the dialog closes, and no document is
requested. A page `form` never creates a row on its own (that is a `forms[]` entry placed with
`formRef`), so the criterion is stated on an edit form.

### Where a save moves the reader on (`-087`, `-088`)

An edit form's move after a save takes an address starting with `/` or a relative one (`preview`,
`?saved=1`), resolved against the edit page whether the save goes by a page post or through the
script, and the submit stays in flight until the page leaves. An address on another site is refused
when the config is read (DEC-531).

### The dialog closes whichever road the save takes (`-089`)

The default does not depend on the road the save takes: a saved write closes the dialog the edit
form sits in, unless `onSuccess.close` is `false` (DEC-532).

### A toast survives a move to the page it was shown on (`-SAVE-SAME-PAGE-001`)

A save in a dialog may confirm with a toast and move to the page's own address, the way to show the page's record text with its new values. The landing page shows the toast once, whether or not it is the page the save started from.

### Implementation References

- **Island**: `src/presentation/islands/crud-form-island/submit-pipeline.ts` (save, its delayed move, and its error), `src/presentation/islands/parts/crud-form/layout.tsx` (the submit)
- **E2E spec**: `specs/pages/crud-components/update-record-form.spec.ts`

---

## US-PAGES-CRUD-COMPONENTS-007: Many-to-Many Links on an Edit Form

**As a** developer,
**I want to** have an edit form draw a many-to-many field as the picker for several links, whether or not its column writes `allowMultiple`,
**so that** an editor can see, add and remove a record's links from the form, as from the grid.

These criteria sit in their own story because `US-PAGES-CRUD-COMPONENTS-002` holds the 50 criteria a story may carry.

### Acceptance Criteria

| Spec ID            | Criterion                                                                                                                                                                                                                  | Status |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CRUD-094 | An edit form draws a many-to-many field without `allowMultiple` as the multi-value picker — each link by name, removable, counted against `maxLinked` — never as a text box holding the stored links                       | ✅     |
| APP-PAGES-CRUD-095 | Removing one link from that picker and saving keeps only the links that remain                                                                                                                                             | ✅     |
| APP-PAGES-CRUD-096 | Adding a link in that picker and saving keeps the links it held and gains the new one                                                                                                                                      | ✅     |
| APP-PAGES-CRUD-097 | On a table that records who changed a record, removing a link in a quick-edit sheet and saving answers no conflict and keeps the links that remain                                                                         | ✅     |
| APP-PAGES-CRUD-098 | A save the server refuses after a link was removed in the form leaves the record with every link it had                                                                                                                    | ✅     |
| APP-PAGES-CRUD-099 | An edit form that saves through the script leaves a link list the editor did not touch out of the save, so a link made to the record meanwhile survives it                                                                 | ✅     |
| APP-PAGES-CRUD-100 | A link list the editor did change is still sent as the whole set kept, so the link taken off is removed, while a link made meanwhile on a list the editor did not touch survives                                           | ✅     |
| APP-PAGES-CRUD-101 | The plain edit form, with no notice and no move on success, leaves a link list the editor did not touch as it is, so a link made to the record meanwhile survives the save, and a link the editor removes is still removed | ✅     |
| APP-PAGES-CRUD-102 | An edit form that saves as it is edited leaves a link list the editor did not touch out of each save, so a link made meanwhile survives, and a link list the editor changes is still saved                                 | ✅     |
| APP-PAGES-CRUD-129 | An edit form neither draws nor counts a link to a record in the trash; a save that leaves that link list untouched keeps the link, so restoring the record brings it back to the post                                      | ✅     |
| APP-PAGES-CRUD-130 | Without JavaScript, an edit form leaves a link list the editor did not touch as it is, so a link made to the record meanwhile survives the save                                                                            | ⏳     |

### How it works

The schema defaults `allowMultiple` to true for a many-to-many relationship, and the edit form reads that default: a column that does not write the flag is drawn as the multi-value picker too.

A save sends one update carrying `linkLists: "replace"` (DEC-840), the same rule the form saved without scripts follows, so a save the server refuses leaves every link in place (`-098`) and a form filled from a version-carrying record never conflicts with its own write (`-097`).

Replacing is right for a list the editor changed and wrong for one they did not: a link another editor made meanwhile must survive a save that never touched the list. A save sends a link list only when it differs from what the editor loaded (`-099`); a list they changed still replaces (`-100`). The form that posts without scripts carries the list it loaded beside the one it holds, and the server leaves a list unchanged from it as it is (DEC-851). Since the plain edit form saves by script with JavaScript on, `-101` covers that form's script save, and the post without scripts is the path of a reader without JavaScript only. On that path the post replaces the record's links with the ids the page was drawn with (`-130`). A form that saves as it is edited leaves out a list still holding what it last read, as an explicit save does (`-102`). When two editors change the SAME list at once, the last save's set wins.

### Implementation References

- **Field resolver**: `src/presentation/render/elements/crud-form/crud-form-field-resolver.ts`
- **Island**: `src/presentation/islands/parts/crud-form/use-record-picker.ts`
- **E2E spec**: `specs/pages/crud-components/many-to-many-links-on-an-edit-form.spec.ts`

---

## US-PAGES-CRUD-COMPONENTS-008: Clear Marks No Column Can Spell

**As a** developer,
**I want to** have the edit form mark a cleared field in a way no column can be named,
**so that** every column of my table can be saved from a form, and clearing one field never touches another.

These criteria sit in their own story because `US-PAGES-CRUD-COMPONENTS-002` holds the 50 criteria a story may carry; the clearing criteria themselves (`APP-PAGES-CRUD-057` … `-064`) stay there.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                | Status |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CRUD-103                   | A column whose name ends in `__clear` is saved by an edit form like any other, and the field its name starts with is left as it was                                                                      | ✅     |
| APP-PAGES-CRUD-104                   | Clearing a field on an edit form sends it empty and stores it empty, leaving a column named `<field>__clear` as it was                                                                                   | ✅     |
| APP-PAGES-CRUD-105                   | A form posting the old `<field>__clear` mark still clears its field when no column holds that name, and a column holding that name is saved as a value instead                                           | ✅     |
| APP-PAGES-CRUD-106                   | A `_clear:<field>` mark posted for a field the writer may not write clears nothing, while one for a field she may write clears it                                                                        | ✅     |
| APP-PAGES-CRUD-111                   | An edit form posting a value or a `_clear:<field>` mark for a `formula`, `rollup` or `autonumber` field answers 400 `VALIDATION_ERROR` naming it, never its redirect, and saves nothing the post carries | ✅     |
| APP-PAGES-CRUD-CLEAR-MARK-REGRESSION | A dispatcher saves a column named like a clear mark, clears the date beside it, an old tab still clears, and a member cannot clear what she may not write                                                | ✅     |

### How it works

A field name matches `^[a-z][a-z0-9_]*$`, so `review_on__clear` is a valid column, saved like any other (`-103`). The mark of a cleared field is the prefix `_clear:<field>`, which no field name can spell, since a name starts with a letter and holds no colon; it follows the `_loaded:<field>` mark of `-101` (`-104`, DEC-849).

A page drawn by an earlier version, in a tab left open or a cached copy, posts the suffix `<field>__clear`. The route honours it only when the table has no column of that exact name; a real column always wins and is saved as a value (`-105`). A clear mark is a request like any other field, so the field-level `write` rule still decides: a mark posted for a field the writer may not write clears nothing (`-106`).

A computed field — `formula`, `rollup`, `count`, `lookup`, `autonumber` — is not a column a form can save at all. A value or a clear mark posted for one is refused as the records API refuses it: `400`, naming the field, with no redirect, and nothing else the post carried is saved (`-111`, DEC-852).

### Implementation References

- **Native form route**: `src/presentation/api/tables/form-update-fields.ts` → `normalizeFormUpdateFields`
- **Island**: `src/presentation/islands/parts/crud-form/wire-values.ts` → `clearMarkOf`, `isMarkedCleared`, `toWireFields`
- **E2E spec**: `specs/pages/crud-components/clear-marks-no-column-can-spell.spec.ts`

---

## US-PAGES-CRUD-COMPONENTS-009: Date Fields Open Prefilled for Editing

**As a** developer,
**I want to** have an edit form open a `date` field holding the day its record stores, on either database engine,
**so that** an editor sees the date they are changing, can clear it, and never saves a form whose date looked empty.

These criteria sit in their own story because `US-PAGES-CRUD-COMPONENTS-002` holds the 50 criteria a story may carry.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                               | Status |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CRUD-107                     | An edit form opens a `date` field holding the day the record stores, drawn as the day in the page format and held as `YYYY-MM-DD`                                                       | ✅     |
| APP-PAGES-CRUD-108                     | A prefilled `date` field offers its Clear control, and saving the form without touching it keeps the day                                                                                | ✅     |
| APP-PAGES-CRUD-109                     | On SQLite, which stores a `date` as its day, an edit form opens the field prefilled with its Clear control as well                                                                      | ✅     |
| APP-PAGES-CRUD-110                     | Beside a prefilled `date`, a `datetime` field still opens holding its instant in its time zone, with its Clear control                                                                  | ✅     |
| APP-PAGES-CRUD-116                     | On PostgreSQL in an app that declares translations, an edit form receives a `date` field as its `YYYY-MM-DD` day and the record’s `updated_at` as its instant, never as an empty object | ✅     |
| APP-PAGES-CRUD-117                     | On PostgreSQL in an app that declares translations, saving an edit form untouched is accepted and keeps the record’s date and every multi-select choice                                 | ✅     |
| APP-PAGES-CRUD-118                     | On PostgreSQL without translations, an edit form receives a `date` field as its `YYYY-MM-DD` day, and saving it untouched keeps the date and every multi-select choice                  | ✅     |
| APP-PAGES-CRUD-119                     | On SQLite, saving an edit form holding a `date` and a multi-select untouched is accepted and keeps both                                                                                 | ✅     |
| APP-PAGES-CRUD-DATE-PREFILL-REGRESSION | An inspector opens an inspection whose date and next visit are prefilled, saves it untouched, and finds the same on SQLite                                                              | ✅     |

### How it works

An edit form holds a `date` as the day its record stores, on PostgreSQL and SQLite alike, and a `datetime` as its instant.

The same holds in an app that declares translations: the record a form receives carries a `date` as its `YYYY-MM-DD` day and `updated_at` as its instant (`-116`, `-118`). Saving such a form untouched keeps its multi-select field (`-117`, `-119`; the multi-select half is `US-PAGES-CRUD-COMPONENTS-011`).

### Implementation References

- **Form skeleton**: `src/presentation/render/elements/crud-form/crud-form-skeleton.tsx` → `renderUpdateSkeletonField`; `src/presentation/design/field-type-behavior.ts` → `skeletonValueText`
- **Island**: `src/presentation/islands/crud-form-island/state.ts` → `buildInitialValues`; `src/presentation/islands/parts/date-text-box.tsx`
- **Record props**: `src/presentation/render/resolve/form-bound-record.ts`; the translation pass in `src/domain/models/app/languages/translation-resolver.ts` over `src/domain/kernel/config-parsing/map-strings-deep.ts`
- **E2E spec**: `specs/pages/crud-components/date-fields-open-prefilled-for-editing.spec.ts`

---

## US-PAGES-CRUD-COMPONENTS-010: Edit Forms on Locked Records

**As a** developer,
**I want to** have an edit form show a record a lock rule holds as one legible state — a single notice, controls that cannot be used, and a submit that is off,
**so that** an editor sees at once why the record cannot change, a screen reader says why each held field is off, and nobody presses a save the server can only refuse.

These criteria sit in their own story because `US-PAGES-CRUD-COMPONENTS-002` holds the 50 criteria a story may carry; they continue its `APP-PAGES-CRUD-112` (a field a lock holds is drawn disabled with the rule's message).

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                   | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CRUD-114                      | An edit form on a record a lock rule closes as a whole says so once, in one notice above its fields, and draws every control and its submit as disabled                                     | ✅     |
| APP-PAGES-CRUD-115                      | An edit form ties each control a lock rule holds to the message saying why through `aria-describedby`, and marks the field holding it `data-disabled` so its label dims                     | ✅     |
| APP-PAGES-CRUD-127                      | An edit form that lists its fields draws each listed field a lock rule holds as disabled, tied to the rule's message, before any save, by the verdict the records API gives the same reader | ✅     |
| APP-PAGES-CRUD-128                      | An edit form that lists its fields offers, for a field a transition rule moves, only the value it holds and the moves the record may make                                                   | ✅     |
| APP-PAGES-CRUD-LOCKED-RECORD-REGRESSION | An admin opens a cancelled order that can no longer change and a fulfilled one whose customer and amount are held, and is told why on each                                                  | ✅     |

### How it works

When the record's `_locks` names every field (`*`), the form shows one lock notice above its fields — the same `[data-lock-notice]` anatomy as the record drawer's, each distinct message once — draws every control disabled, and draws its submit **disabled, not hidden**, so the state stays legible and matches the record drawer, whose Save stays drawn and off while nothing in it can change. A lock naming fields keeps its message beside each held field, tied to the control by `aria-describedby`, with `data-disabled="true"` on the field box.

A form that names its fields in a `fields:` list reads the record's `_locks` the same way: each listed field a lock holds is drawn disabled, and a transition field offers only the moves the record may make, before any save.

### Implementation References

- **Lock verdict**: `src/presentation/design/locks-verdict.ts` → `lockedOnRecord`
- **Island**: `src/presentation/islands/parts/crud-form/field-help-text.tsx` → `LockReason`; the drawer's notice in `src/presentation/islands/overlays/record-drawer-lock-notice.tsx` → `DrawerLockNotice`
- **E2E spec**: `specs/pages/crud-components/edit-forms-on-locked-records.spec.ts`

---

## US-PAGES-CRUD-COMPONENTS-011: Every Multi-Select Choice Survives a Native Save

**As a** developer,
**I want to** have an edit form bound to one record save every choice its multi-select holds, whether the browser runs its script or not,
**so that** an editor never has a save refused, or a choice silently dropped, because a field holds several values.

These criteria sit in their own story because `US-PAGES-CRUD-COMPONENTS-002` holds the 50 criteria a story may carry.

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                             | Status |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CRUD-120                            | With JavaScript unavailable, saving an edit form keeps every choice its multi-select held                             | ✅     |
| APP-PAGES-CRUD-121                            | An edit form post naming a multi-select field once per choice stores every choice, not only the last                  | ✅     |
| APP-PAGES-CRUD-NATIVE-MULTI-SELECT-REGRESSION | A sales rep without JavaScript saves a tagged prospect and keeps its tags, and a post naming each tag stores them all | ✅     |

### How it works

An edit form bound to one record posts natively to the record's form route, `/api/tables/<table>/records/<id>/update`, when no script runs. Whatever the form posts for a multi-select round-trips to the same set of choices, and a repeated field name is read as the list of its values.

### Implementation References

- **Form route**: `src/presentation/api/tables/record-write-handlers.ts` → `handleFormUpdateRecord`
- **Form skeleton**: `src/presentation/render/elements/crud-form/crud-form-skeleton.tsx`
- **E2E spec**: `specs/pages/crud-components/every-multi-select-choice-survives-a-native.spec.ts`

---

## US-PAGES-CRUD-COMPONENTS-012: Line Breaks Survive an Edit Form

**As a** developer,
**I want to** have an edit form bound to one record open a multi-line value with every line it stores, and save it back unchanged, whether the browser runs its script or not,
**so that** an editor sees the text as it was written, and never loses its line breaks by saving another field.

These criteria sit in their own story because `US-PAGES-CRUD-COMPONENTS-002` holds the 50 criteria a story may carry.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                     | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CRUD-122                    | On PostgreSQL, an edit form opens a `long-text` field and a `control: textarea` field holding every line break the records API returns                        | ✅     |
| APP-PAGES-CRUD-123                    | On PostgreSQL, saving an edit form after changing only another field leaves its multi-line values byte-identical                                              | ✅     |
| APP-PAGES-CRUD-124                    | On PostgreSQL with JavaScript unavailable, an edit form draws its multi-line values with every line and its native save keeps them byte-identical             | ✅     |
| APP-PAGES-CRUD-125                    | On PostgreSQL without translations, an edit form opens its multi-line values with every line, and a save with or without JavaScript keeps them byte-identical | ✅     |
| APP-PAGES-CRUD-126                    | On SQLite, an edit form opens its multi-line values with every line, and a save with or without JavaScript keeps them byte-identical                          | ✅     |
| APP-PAGES-CRUD-LINE-BREAKS-REGRESSION | A surveyor edits a multi-line visit report with and without JavaScript and keeps every line, on both engines                                                  | ✅     |

### How it works

The multi-line value an edit form opens with is the one the records API returns, line for line, before and after its script runs; and a save that leaves the field alone stores it byte-identical, whichever way the form posts. A browser posts a textarea's line breaks as `CRLF`, so a value stored with `LF` reads back with `LF`.

### Implementation References

- **Form skeleton**: `src/presentation/render/elements/crud-form/crud-form-skeleton.tsx` → `SKELETON_RENDERERS`, `renderUpdateSkeletonField`, `renderUpdateInputSkeleton`
- **Island**: `src/presentation/islands/runtime/pre-mount-input.ts` → `extractFormValues`; `src/presentation/islands/crud-form-island/state.ts` → `buildInitialValues`
- **Form route**: `src/presentation/api/tables/record-write-handlers.ts` → `handleFormUpdateRecord`
- **E2E spec**: `specs/pages/crud-components/line-breaks-survive-an-edit-form.spec.ts`

---

## US-PAGES-CRUD-COMPONENTS-013: A Checkbox Unticks on an Edit Form

**As a** developer,
**I want to** have an edit form bound to one record save a checkbox the editor unticks as false, and one she ticks as true, whether the browser runs its script or not,
**so that** a yes-or-no answer can be taken back from the form, and a ticked box is stored as a yes on every engine.

These criteria sit in their own story because `US-PAGES-CRUD-COMPONENTS-002` holds the 50 criteria a story may carry.

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                              | Status |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CRUD-131                        | Without JavaScript, unticking a checkbox on an edit form and saving stores false, and a checkbox column the form does not show keeps its value, on both engines                        | ✅     |
| APP-PAGES-CRUD-132                        | Without JavaScript, ticking a checkbox on an edit form stores a boolean true the records API reads as true, and the record's form route reads a posted `on` as true, on both engines   | ✅     |
| APP-PAGES-CRUD-133                        | A checkbox column declared `control: switch` on an edit form is drawn as a switch named by its label, before and after the page scripts run, and saves false when off and true when on | ✅     |
| APP-PAGES-CRUD-134                        | A checkbox the edit form declares `readOnly` shows its stored state and cannot be changed, before and after the page scripts run, and a save keeps the stored value                    | ✅     |
| APP-PAGES-CRUD-CHECKBOX-UNTICK-REGRESSION | A technician takes a bench drill out of service and off loan, then back, without JavaScript and with it, on both engines                                                               | ✅     |

### How it works

An edit form bound to one record posts natively to the record's form route, `/api/tables/<table>/records/<id>/update`, until its script takes it over. HTML leaves a box that is not ticked out of the body, and posts `on` for a ticked box with no value of its own.

The form a browser without script receives draws each checkbox column it lists as a checkbox, and its post says false for a box left unticked, so the route stores false. Only a box the form draws is read as false when unticked: a post that does not name a checkbox column leaves it as stored, as a records API update does. The route reads `on`, `true` and `1` as true for a checkbox column, on both engines. `control: switch` draws a switch (`role="switch"`) that saves true or false and is never left out.

A checkbox the form declares `readOnly` is shown with its stored state and cannot be ticked or unticked, with or without a script, and a save keeps its stored value, as `readOnly` means on every other control (`-134`). It is a display rule: which roles may write the column is still decided by its field permissions.

### Implementation References

- **Form route**: `src/presentation/api/tables/record-write-handlers.ts` → `handleFormUpdateRecord`; `src/presentation/api/tables/form-update-fields.ts` → `normalizeFormUpdateFields`
- **Form skeleton**: `src/presentation/render/elements/crud-form/crud-form-skeleton.tsx` → `SKELETON_RENDERERS.checkbox`
- **E2E spec**: `specs/pages/crud-components/a-checkbox-unticks-on-an-edit.spec.ts`

---

## US-PAGES-CRUD-COMPONENTS-003: Delete with Confirmation

**As a** developer,
**I want to** add a delete button with optional confirmation dialog,
**so that** users can safely delete records with protection against accidental deletion.

### Configuration

```yaml
pages:
  - name: post-detail
    path: /posts/:id
    meta:
      lang: en-US
      title: Post Detail
      description: View post details
    components:
      - type: button
        props:
          id: delete-post-btn
        content: Delete Post
        action:
          type: crud
          operation: delete
          table: posts
          confirm: true
          confirmMessage: Are you sure you want to delete this post?
          onSuccess:
            redirect: /posts
```

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                                                       | Status |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CRUD-010                          | `operation delete` triggers delete action                                                                                                                                                                       | ✅     |
| APP-PAGES-CRUD-011                          | `confirm: true` displays confirmation dialog before delete                                                                                                                                                      | ✅     |
| APP-PAGES-CRUD-012                          | Delete uses soft-delete by default (verified by `deleted_at` timestamp in database)                                                                                                                             | ✅     |
| APP-PAGES-CRUD-013                          | Successful deletion triggers `onSuccess` handler (with database confirmation of soft-delete)                                                                                                                    | ✅     |
| APP-PAGES-CRUD-014                          | Delete operation requires delete permission                                                                                                                                                                     | ✅     |
| APP-PAGES-CRUD-DELETE-REGRESSION            | User can complete full delete workflow                                                                                                                                                                          | ✅     |
| APP-PAGES-CRUD-074                          | While a delete is on its way, the delete button is disabled, marked busy, draws a spinner and reads "Deleting…" (« Suppression… » on a French page), and a second press sends nothing more                      | ✅     |
| APP-PAGES-CRUD-075                          | A `crud` action's `pendingLabel` replaces the in-flight word, through a `$t:` key in the page language                                                                                                          | ✅     |
| APP-PAGES-CRUD-DELETE-PENDING-REGRESSION    | An editor deletes a post from a slow page in French and English                                                                                                                                                 | [ ]    |
| APP-PAGES-CRUD-080                          | When a delete is refused, the delete button is given back with the focus on it, and the error shows                                                                                                             | ✅     |
| APP-PAGES-CRUD-081                          | A delete button keeps its height while in flight: the spinner and the word sit on one line inside it                                                                                                            | ✅     |
| APP-PAGES-CRUD-085                          | A delete button on a table whose `permissions.delete` lets the signed-in reader's role delete is offered to that reader and deletes the record, while a reader whose role the rule leaves out is not offered it | ✅     |
| APP-PAGES-CRUD-086                          | A delete button that declares no text reads « Supprimer » on a French page and "Delete" on an English one                                                                                                       | ✅     |
| APP-PAGES-CRUD-DELETE-GATE-REGRESSION       | A viewer and a member open the same recipe; only the member is offered the delete, and it deletes                                                                                                               | [ ]    |
| APP-PAGES-CRUD-090                          | A delete button whose delete is refused because the writes were too many keeps the reader on the page with a toast saying how many seconds to wait, and the record stays                                        | ✅     |
| APP-PAGES-CRUD-091                          | On a French page, that toast is in French                                                                                                                                                                       | ✅     |
| APP-PAGES-CRUD-092                          | A delete button whose delete fails for another reason says so once, in a toast in the page language, and never sends the delete a second time                                                                   | ✅     |
| APP-PAGES-CRUD-DELETE-CONFIRM-001           | A delete button carrying its own `confirm` on the page of the record it deletes reads its `label`, asks first, keeps the record when the reader cancels, and deletes then moves on only on its confirm          | ✅     |
| APP-PAGES-CRUD-DELETE-CONFIRM-002           | An alert dialog whose `action` deletes the record of the page it sits on moves the reader to its `onSuccess.navigate` once the delete is confirmed                                                              | ✅     |
| APP-PAGES-CRUD-DELETE-RATE-LIMIT-REGRESSION | A pantry keeper past her write budget is told to wait, in her language, and loses nothing (090, 091; folds in when green)                                                                                       | [ ]    |

### A delete refused because the writes were too many (`-090`, `-091`)

The button deletes through the page script, like a delete without `navigate` already does, and moves on only once the delete is done (DEC-588). A refusal for rate limit leaves the reader on the page, gives the button back, and shows a toast saying the requests were too many and in how many seconds to retry — the seconds read from `Retry-After`, the words in the page's language. The native form stays as the road for a browser without scripts, where the server sends the browser back to a page that says the same (`API-TABLES-RATE-011`).

### A delete confirmed on the record's own page (`-DELETE-CONFIRM-001`, `-002`)

A `button` carrying its own `confirm` (the object form, with `title`, `message`, `confirmLabel` and `cancelLabel`) and an `alert-dialog` whose `action` is the delete behave alike. The confirmation is drawn and the delete runs only on its confirm; once it succeeds, the move in `onSuccess` is followed, whichever of the two carries it.

### Offered to whoever may delete (`-085`, `-086`)

A delete button is offered to a signed-in reader the table's `permissions.delete` rule admits — by
role, by group, or as an admin — and absent for anyone else, as the create and update forms of the
same page are. A button declaring no text reads the page language's word for delete rather than a
fixed English one (DEC-533).

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action.ts` → `CrudActionSchema`

---

## US-PAGES-CRUD-COMPONENTS-005: CRUD with Attachment Fields

**As a** developer,
**I want to** update records that include attachment fields,
**so that** users can replace and add files on an existing record from a page form.

Uploading files into a new record is a `forms[]` entry placed with `formRef` ([forms/file-uploads.md](../forms/file-uploads.md)).

### Configuration

```yaml
tables:
  - name: products
    fields:
      - name: name
        type: single-line-text
        required: true
      - name: photo
        type: single-attachment
        allowedFileTypes: ['image/jpeg', 'image/png', 'image/webp']
        maxFileSize: 5242880
      - name: gallery
        type: multiple-attachments
        allowedFileTypes: ['image/jpeg', 'image/png']
        maxFileSize: 5242880
        maxFiles: 8

pages:
  - name: edit-product
    path: /products/:id/edit
    components:
      - type: form
        props:
          id: edit-product-form
        dataSource:
          table: products
          mode: single
          param: id
        action:
          type: crud
          operation: update
          table: products
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                     | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CRUD-022                   | Update form pre-fills attachment field with existing file (shows filename/thumbnail)                          | ✅     |
| APP-PAGES-CRUD-023                   | Update form allows replacing an existing single attachment with a new file                                    | ✅     |
| APP-PAGES-CRUD-024                   | Update form allows removing an existing attachment (sets field to null)                                       | ✅     |
| APP-PAGES-CRUD-025                   | Update form allows adding/removing individual files in a multiple-attachments field                           | ✅     |
| APP-PAGES-CRUD-026                   | Delete record with attachments cleans up stored files from storage backend                                    | ✅     |
| APP-PAGES-CRUD-135                   | An edit form saves a change of another field on a record that already holds several files, and the files stay | ✅     |
| APP-PAGES-CRUD-136                   | A save pressed while a chosen file is still being sent waits for it, and the record holds the file            | ✅     |
| APP-PAGES-CRUD-137                   | A file that could not be sent is said so, and a save pressed while it was on its way writes nothing           | ✅     |
| APP-PAGES-CRUD-ATTACHMENT-REGRESSION | User can complete full CRUD with attachments workflow                                                         | ✅     |

### Files the record already holds (`-135`)

Files left untouched stay as they are, in their order; files added or removed in the form go with the same save.

### A file still on its way (`-136`, `-137`)

A chosen file is sent to its bucket before the form is saved, and only the key that comes back is the field's value. Until every chosen file has arrived, the form writes nothing: its Save is held, as the Save of a record sheet is, and it can be pressed again once the file is listed under the field.

When a file cannot be sent, the form says so beside the field, keeps what was typed and frees its Save. The press made during the wait is not carried out on its own: the person has just learnt that the file is missing, and decides whether to try it again or to save without it.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action.ts` -> `CrudActionSchema`
- **Field Schemas**: `src/domain/models/app/tables/fields/field-types/media/single-attachment-field.ts`, `multiple-attachments-field.ts`

---

## Coverage Summary

| User Story        | Title                              | Spec Count | Status |
| ----------------- | ---------------------------------- | ---------- | ------ |
| US-PAGES-CRUD-002 | Update Record Form                 | 42         | ✅     |
| US-PAGES-CRUD-003 | Delete with Confirmation           | 16         | ✅     |
| US-PAGES-CRUD-005 | CRUD with Attachments              | 9          | ✅     |
| US-PAGES-CRUD-006 | An Edit Form While It Saves        | 11         | ✅     |
| US-PAGES-CRUD-007 | Many-to-Many Links on an Edit Form | 11         | ⏳     |
| US-PAGES-CRUD-008 | Clear Marks No Column Can Spell    | 5          | ✅     |
| US-PAGES-CRUD-009 | Date Fields Open Prefilled         | 8          | ✅     |
| US-PAGES-CRUD-010 | Edit Forms on Locked Records       | 4          | ✅     |
| **Total**         |                                    | **106**    |        |
