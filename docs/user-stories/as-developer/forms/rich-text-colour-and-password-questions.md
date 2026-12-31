# Rich Text, Colour and Password Questions

> **Feature Area**: Forms - Question Types
> **Schema**: `src/domain/models/app/forms/fields/standalone.ts` (`StandaloneInputTypeSchema`: `color`, `password`)
> **Decision**: DEC-1546 points 10 to 15, DEC-1556 points 1 to 14 and Amendment A1

---

## US-FORMS-RICH-TEXT-COLOUR-AND-PASSWORD-QUESTIONS: A Form Asks a Colour, a Password It Never Reads Back, and Rich Text It Stores Clean

**As a** developer,
**I want to** ask a colour with the browser's colour picker, ask a password the app keeps only as a one-way hash, and take formatted answers, written in an editor and cleaned of anything that runs,
**so that** a sign-up, a branding brief or an application takes these answers the way Fillout's colour picker, password and rich text questions do, without a password ever being readable again and without an answer carrying a script into a page that draws it.

### Behaviour

```yaml
tables:
  - id: 1
    name: members
    fields:
      - { id: 1, name: email, type: email, required: true }
      - { id: 2, name: favourite_colour, type: color }
      - { id: 3, name: accent, type: single-line-text }
      - { id: 4, name: cover_letter, type: rich-text }
      - { id: 5, name: portal_pin, type: single-line-text, writeOnly: true }
forms:
  - id: 1
    name: join-the-club
    title: Join the bakery club
    submitTo: { table: members }
    fields:
      - { kind: table-field, column: email, label: Email, required: true }
      - { kind: table-field, column: favourite_colour, label: Favourite colour }
      - { kind: standalone, name: accent, inputType: color, label: Badge colour }
      - { kind: table-field, column: cover_letter, label: Why do you want to join? }
      - { kind: standalone, name: portal_pin, inputType: password, label: Choose a portal password }
```

- **Colour.** `inputType: color`, and a table field bound to a `color` column, is a text box named by its label holding `#rrggbb`, with the browser's colour picker beside it named « {label}, colour picker » (`form.colourPicker`, English, French « {label}, sélecteur de couleur »); the picker fills the box, and the box works without JavaScript. An optional colour left empty stores nothing, and a required one left empty stops the form under its field, as any required question does. The answer is stored as `#rrggbb` in lower case, standalone into its column or bound into the `color` column. On every road (the page, a JSON client, a post without JavaScript, a resumed draft, an edit) anything else but an empty answer (a colour name, a three-digit hex, an `rgb()` call) is refused with 400 and « {label}: choose a colour » (`form.colourInvalid`, English and French), nothing stored. The records API stores a colour as it is sent; only a form writes it in lower case.
- **Password: hidden, never read back.** `inputType: password` is a box hiding what is typed, asking the browser for a new password (`autocomplete="new-password"`). Its answer is stored ONCE, as an Argon2id hash, in the form's table, in the column it maps to, which must be a single-line text column declared `writeOnly: true`. An answer longer than 128 characters is refused with 400 and « {label} must be at most 128 characters long ». Every other place an answer goes holds `***` in its place: the submission ledger (a submission held as spam included), the automation trigger (`{{trigger.data.<name>}}`), the run history, the activity log, the answer copy, the console's revealed submission and the exports. The records API, the console's grid, the record history and the MCP tools hold nothing, the column being write-only; a reader of the record may still see that the column holds a value, as for any write-only column. No road reads the hash either: a `revealWriteOnly` entry naming the column is refused. Nothing in the app checks an answer against the hash.
- **Password: not redrawn.** A post refused for another answer draws the form again with every answer kept but the password, which the respondent types again; a draft saved halfway and an edit link keep no password (an edit that leaves it empty keeps the stored hash).
- **Password on a form in steps.** The server's step draft never holds a password. A password typed on an earlier step is kept by the form's own script in the page and sent with the final submission; a step reopened from the review draws the box empty, and leaving it empty keeps what she typed. The review lists no row for a password question. A caller walking the steps without the form's script sends the password with the final submission. A password question cannot be recalled with `{{name}}` anywhere a recall is read.
- **Rich text, cleaned when stored.** A `rich-text` answer is cleaned by the one canonical sanitizer (`sanitizeRichTextHTML`) before it is stored, in the record and on the submission ledger alike, a submission held as spam included: scripts, event attributes and `javascript:` links are removed, bold text, lists and links' words are kept.
- **Rich text, cleaned when drawn.** A rich-text answer is cleaned again by the same sanitizer each time the server draws it back into a page (the edit link, a refused post drawn again, a recalled answer), so markup that runs is never drawn.
- **Rich text, asked with the editor.** A table field bound to a `rich-text` column, and `inputType: rich-text`, are drawn as a text area named by the question's label, over which the page mounts the record form's editor once the form is drawn: a multi-line text box named by the label, with a toolbar named « Formatting » (« Mise en forme » in French). The toolbar holds the column's own `toolbar` actions less `image` and `table`, or, when the column names none, Bold, Italic, Link, Bullet list and Ordered list, each named in the page's language and reachable with Tab; Control (or Command) with B and I bold and italicise, and Tab leaves the editor. A form never offers an image or a table in an answer, and keeps no image a client sends: an image is removed from a rich-text answer when it is stored and when it is drawn again, so an answer loads nothing from another host.
- **Rich text, loaded only where it is asked.** The editor's script is fetched only by a page whose form asks rich text; a form without a rich-text question downloads no part of it.
- **Rich text, without JavaScript.** The question is a text area that posts. A post refused for another answer draws every answer back, a plain answer exactly as she typed it. On every form road a rich-text answer holding no HTML tag is plain text: its `&`, `<` and `>` are escaped, each run of text between blank lines is stored as a paragraph and a single line break inside one as a line break. An answer holding a tag is cleaned as HTML.
- **Rich text, empty and bounded.** An answer holding no text once its tags are removed is no answer: an optional question stores nothing, a required one stops the form under its field with « This field is required ». An answer is at most the column's `maxLength` characters, or 100,000 for a column with none and for a standalone question writing no bounded column, counted on its cleaned HTML, and the editor counts it the same way and says so under the field as soon as the answer passes it, without stopping her typing; over it the server refuses with 400 « {label} must be at most {max} characters long », nothing stored. At 375 pixels the editor and its toolbar stay inside the screen.
- **Rich text, read elsewhere.** The CSV export writes a rich-text answer as its text, a line per paragraph or list item; the answer copy and the console's submission view write its text too; the JSON export, the revealed submission and an automation's trigger keep the cleaned HTML. A standalone rich-text question on a form writing no table keeps its answer on the submission ledger.

**Refused when the config is read** (`sovrium validate` and `start` alike):

- « Form '{form}': password question '{name}' needs submitTo.table; a password is kept only as a hash in a write-only column »
- « Form '{form}': password question '{name}' writes column '{column}', which must be a single-line text column declared writeOnly: true »
- « Form '{form}': password question '{name}' cannot be prefilled or given a default value; a password is typed by the respondent »
- « Form '{form}': password question '{name}' cannot be recalled in {place}; a password is never read back », where {place} is « a message », « an ending », « a label », « a help text », « a step's title » or « a step's description »
- « Form '{form}': password question '{name}' cannot be listed in a results summary; a password is never read back »
- « Form '{form}': password question '{name}' cannot be read by {reader}; a password is never read back », where {reader} is « the quiz », « a visibleWhen condition », « a requiredWhen condition », « an enabledWhen condition », « an ending's when » or « a calculation »
- « Form '{form}': password question '{name}' writes column '{column}', which automation '{automation}' names in revealWriteOnly; a password is never read back », and from the automation's side « Automation '{automation}': revealWriteOnly names '{table}.{column}', which password question '{name}' of form '{form}' writes; a password is never read back »
- « Form '{form}': colour question '{name}' cannot be graded by the quiz; a quiz grades a choice, a short text or a number »
- « Form '{form}': rich-text question '{name}' writes column '{column}', which must be a rich-text column »

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                                                            | Status |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-RICH-COLOUR-PASSWORD-001        | A colour question, standalone or bound to a `color` column, is a text box named by its label holding `#rrggbb` with a colour picker beside it named « {label}, colour picker » that fills the box, and the colour picked is stored as `#rrggbb` in lower case, from the page and from a JSON client writing capitals | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-002        | A colour that is not `#rrggbb` (a name, a short hex, an `rgb()` call) is refused with 400 « Badge colour: choose a colour » naming the question, and nothing is stored                                                                                                                                               | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-003        | A password question hides what is typed, asks the browser for a new password, and its write-only column holds an Argon2id hash that verifies against the answer, never the answer                                                                                                                                    | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-004        | A password answer is read back by no road: the records API, the console's revealed submission, the CSV export and an automation the form starts hold `***` or nothing, and no stored row of any table, the ledger and the run history included, holds it                                                             | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-005        | A password question on a form writing no table, writing a column that is not write-only or not a single-line text column, prefilled, recalled in a message, or whose column a `revealWriteOnly` entry names is refused when the config is read, naming the form and the question                                     | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-006        | Without JavaScript a password is posted and stored as its hash, and a post refused for another answer draws the form again with every answer kept but the password                                                                                                                                                   | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-007        | A rich-text answer is stored cleaned by the one sanitizer, in its record and on the submission ledger alike: its script, its event attributes and its `javascript:` link are removed, its bold text and list kept                                                                                                    | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-008        | A stored rich-text answer is cleaned by the one sanitizer again before it is drawn, so a letter the ledger kept with markup that runs opens in the edit link without that markup and with its bold text                                                                                                              | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-009        | An optional colour question left alone stores nothing, bound to a `color` column or standalone, and a required one left empty stops the form under its field                                                                                                                                                         | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-010        | On a multi-step form a password typed on its first step is listed by no row of the review and written nowhere in the page, and still reaches her row as its hash when she sends from the review                                                                                                                      | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-011        | A multi-step form's step draft keeps no password: a caller walking the steps without the form's script, who sends the password on the first step only, files a row holding no hash, while the email of that step still reaches the row                                                                               | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-012        | A password question recalled with `{{name}}` in another question's label, in a help text or in a step's title is refused when the config is read, naming the form and the question                                                                                                                                   | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-013        | A password question given a default value is refused when the config is read, and an answer longer than 128 characters is refused with 400 naming the question while one of 128 is kept                                                                                                                              | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-014        | A rich-text answer is cleaned in the form drawn again after a refused post without JavaScript, and in the ledger row of a submission held as spam, which keeps `***` for the password                                                                                                                                | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-015        | A rich-text question bound to a column is a multi-line text box named by its label with a toolbar named « Formatting » holding Bold, Italic, Link, Bullet list and Ordered list and no Image, and a word made bold with the toolbar is stored as `<strong>`                                                          | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-016        | A column naming its own toolbar is asked with those actions less `image` and `table`, in the engine's order, and the editor's slash menu offers no image and no table                                                                                                                                                | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-017        | With the keyboard alone a respondent reaches the editor with Tab, makes a word bold with Control+B, sees Bold pressed, leaves the editor with Tab and sends the form, and her bold word is stored                                                                                                                    | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-018        | Without JavaScript a rich-text question is a text area named by its label, and a plain answer of two paragraphs, a line break, an ampersand and a less-than sign is stored as two escaped paragraphs with a line break                                                                                               | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-019        | A form without a rich-text question downloads no script carrying the editor, while a form asking one downloads it once the page is drawn                                                                                                                                                                             | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-020        | At 375 pixels wide the editor, its toolbar and every one of its buttons stay inside the screen and the page does not scroll sideways                                                                                                                                                                                 | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-021        | On the French page the toolbar is named « Mise en forme » and its buttons « Gras », « Italique », « Lien », « Liste à puces » and « Liste numérotée »                                                                                                                                                                | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-022        | An answer longer than its column's `maxLength`, counted on its cleaned HTML, is refused with 400 « Why do you want to join? must be at most 2000 characters long » and nothing is stored, while one of exactly 2000 characters, or longer only by markup the sanitizer removes, is kept                              | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-023        | A rich-text answer to a column with no `maxLength` is kept at 100,000 characters and refused with 400 naming the question at 100,001                                                                                                                                                                                 | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-024        | An editor left empty stores nothing for an optional question, and for a required one stops the form under its field with « This field is required », the error joined to the editor, the server refusing an empty `<p></p>` with 400                                                                                 | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-025        | A standalone rich-text question on a form writing no table is asked with the editor and keeps its answer cleaned on the submission ledger                                                                                                                                                                            | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-026        | A standalone rich-text question whose column is not a rich-text column, or graded by the quiz, is refused when the config is read, naming the form and the question                                                                                                                                                  | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-027        | The CSV export writes a rich-text answer as its text, one line per paragraph and list item, with no tag, while the revealed submission keeps the cleaned HTML                                                                                                                                                        | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-028        | A hosted form drops every image from a rich-text answer, whatever its address, in the record, on the ledger and when the answer is drawn again, so an answer loads nothing from another host                                                                                                                         | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-029        | Without JavaScript a post refused for another answer draws a plain rich-text answer back exactly as she typed it, an ampersand and a less-than sign included                                                                                                                                                         | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-030        | A standalone rich-text question writing a column bounded at 2,000 characters takes that bound in the editor, not the form ceiling of 100,000: a paragraph of 1,993 characters draws no line under the field, and one of 2,001 characters draws it                                                                    | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-031        | The editor counts the bound as the server does, on the HTML it sends: a paragraph of 1,993 characters, 2,000 once written as HTML, draws no line under a field bounded at 2,000, and one more character draws it                                                                                                     | ✅     |
| APP-FORMS-RICH-COLOUR-PASSWORD-REGRESSION | The bakery club takes a colour, a cleaned cover letter and a portal password it never reads back                                                                                                                                                                                                                     | ✅     |

### Inspiration

Fillout's colour picker, password and rich text questions, and the rich text editors of form tools generally (bold, italic, links and lists, with Control+B and Control+I). A password question there masks what is typed; Sovrium goes further and keeps no readable copy at all, since a form is the wrong place to keep a secret anyone can read later. A rich text answer is cleaned on the way in and on the way out by the same sanitizer the records use.

### Out of Scope

- Checking a password against a stored hash later (a sign-in, or an automation condition): accounts are the app's `auth`, never a form.
- A strength meter, a « show password » button and a second « confirm password » box.
- A colour picker offering a palette of the app's own colours; the browser's picker is used.
- Rich text holding images or tables in a form answer.

### Implementation References

- **Schema**: `src/domain/models/app/forms/fields/standalone.ts`
- **Renderer**: `src/presentation/render/forms/form-standalone-field.ts`, `form-table-field.ts` (a `color` column drawn as the picker)
- **Acceptance**: the submission and edit acceptance (colour shape, hashing with `Bun.password.hash` at Argon2id, the ledger's `***`), and the native post's redraw
- **Sanitizer**: `sanitizeRichTextHTML` (`src/domain/kernel/sanitize/html-sanitization.ts`), on the ledger write and on every server draw of a rich-text answer
- **Validation**: `src/domain/models/app/forms/forms-validation.ts`, `src/domain/models/app/automations/trigger/trigger-reveal-validation.ts`
- **Words**: `form.colourInvalid` and `form.colourPicker` in English and French; the editor reuses `richText.*`, `form.required` and `form.maxLength`
- **Editor**: the `rich-text-editor` island (`src/presentation/islands/form-controls/rich-text-editor-island.tsx`) over the form's text area; its classes ride the `form:rich-text` stylesheet part (`src/infrastructure/css/form-css-parts.ts`)
- **Export**: `src/application/use-cases/admin/form-submissions-csv.ts` (a rich-text cell written with `htmlToTextLines`)
- **Decision**: DEC-1546 points 10 to 15, DEC-1556 points 1 to 14
- **E2E Spec**: `specs/forms/rich-text-colour-and-password-questions.spec.ts`

- **Related**: [question-types.md](./question-types.md), [address-and-location-questions.md](./address-and-location-questions.md)

---

## Coverage Summary

| User Story                                       | Title                                                                               | Spec Count | Status   |
| ------------------------------------------------ | ----------------------------------------------------------------------------------- | ---------- | -------- |
| US-FORMS-RICH-TEXT-COLOUR-AND-PASSWORD-QUESTIONS | A Form Asks a Colour, a Password It Never Reads Back, and Rich Text It Stores Clean | 32         | Complete |
| **Total**                                        |                                                                                     | **32**     |          |
