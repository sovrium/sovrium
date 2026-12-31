# Form Question Types

> **Feature Area**: Forms — Question shapes beyond a single input
> **Schema**: `src/domain/models/app/forms/fields/standalone.ts` (`inputType: scale | matrix | ranking`, `FormScaleSchema`, `FormMatrixSchema`) and `src/domain/models/app/forms/fields/table-bound.ts` (`scale`, `matrix`, `ranking` on a table field)

## US-FORMS-QUESTION-TYPES: Scales, Matrices and Rankings as Form Questions

**As a** developer,
**I want to** ask a choice drawn as pictures, a numbered scale with words under its two ends (an NPS question among them), a grid of statements answered on one shared scale, and a ranking that puts a list of options in order,
**so that** a survey built with Sovrium asks the questions a Typeform, Google Forms, Tally, Fillout or Microsoft Forms survey asks, and stores each answer in a shape a table and an automation can read.

### Overview

Three question shapes join the field kinds of a hosted form. Each is a `standalone` field with its own `inputType`, and each can instead be bound to a table column of the type that holds its answer, so the answer lands in the bound record as well as in the submission ledger.

| Question | Standalone                          | Table field                                  | Answer stored                                                        |
| -------- | ----------------------------------- | -------------------------------------------- | -------------------------------------------------------------------- |
| Scale    | `inputType: scale` with `scale`     | an `integer` column with `scale`             | a number: `9`                                                        |
| Matrix   | `inputType: matrix` with `matrix`   | a `json` column with `matrix`                | an object keyed by row: `{ "speed": "good", "staff": "fair" }`       |
| Ranking  | `inputType: ranking` with `options` | a `multi-select` column with `ranking: true` | every option, in the order given: `["price", "quality", "delivery"]` |

**Scale.** One button per whole number from `scale.min` (0 or 1, by default 1) to `scale.max` (2 to 10, by default 5), drawn as a radio group named by the field's label, with `minLabel` printed under the first number and `maxLabel` under the last ("Very difficult" … "Very easy"). `preset: nps` is the Net Promoter Score question: 0 to 10, its ends labelled "Not at all likely" and "Extremely likely" in the page language (« Pas du tout probable » and « Très probable » in French). `minLabel` and `maxLabel` may reword the ends of the preset; `min` and `max` may not be set beside it. A submitted number outside the scale, or one that is not whole, is refused, naming the field; an answer sent as text counts as a number only when it is written in plain digits, as the page posts it, so `"1e1"` or `" 5"` is refused too. A scale filled from the link (`defaultValue: $query.score`) and sent untouched stores the number. A table field draws its `integer` column the same way when it carries `scale`; `scale` on any other column type is refused when the config is read.

**Matrix.** A grid: `matrix.rows` are the statements, `matrix.columns` the answers every row offers. Each row is its own radio group, named by the row's label, so a keyboard user moves through one row's answers with the arrow keys and a screen reader announces the statement with each answer. With `multiple: true` each row takes several answers, drawn as checkboxes and stored as a list. A row left unanswered is left out of the answer, and a required matrix needs every row answered, in the page and on the server. A submitted answer naming a row or a column the matrix does not list is refused. On a table field the matrix draws a `json` column and writes the answer object into it; on any other column type it is refused, as is a matrix listing one row or one column value twice.

**Ranking.** The options, listed in order, each with a "Move up" and a "Move down" button named after the option ("Move Quality up"), so the order is set with a pointer, a keyboard or a screen reader alike; the first option cannot move up and the last cannot move down, and the focus follows the option that moved: it stays on the button just used, or goes to the option's other button when the one used can no longer move it. The list starts in the written order, or shuffled when the field is named in `display.shuffle.options` ([display.md](./display.md)). After a move the question says the option's new place in a polite status region ("Quality, position 1 of 4"), so a screen reader user hears where it landed. The answer is every option, in the order the respondent left them, once the respondent has set it: moving an option, or ticking the "Keep this order" box drawn under the list (a move ticks it). A ranking neither moved nor confirmed is unanswered, so a shuffled list never stores a random order from a respondent who skipped it, and a required one is refused until it is set ([DEC-1376](../../decisions.md)). A submitted ranking that leaves an option out, repeats one or names one the field does not list is refused. A client posting JSON sets the order by sending it: a list it sends is an answer. A table field bound to a `multi-select` column with `ranking: true` ranks the column's options (or the subset its `options` lists) and writes them, in order, into the column; `ranking` on any other column type is refused.

**Picture choice.** A choice question whose options each carry an `image` is drawn as pictures: every option a card with its picture above its label, in a radio group for a `radio` question (one answer) and a group of checkboxes for a `multi-select` (several), named by the question's label. The option's label is each card's accessible name; the picture only illustrates it and is read as nothing (`alt=""`), so a screen reader says the label once. The pictures sit in a frame of one shape, four wide for three tall, cropped to fill it, so the cards line up and nothing moves as they load, and they are loaded only as the respondent scrolls to them. Arrow keys move between the cards of a single choice. The answer is the chosen option's value, or the list of them, exactly as without pictures, so a recall prints the label and a shuffle moves the cards with their pictures. A table field draws its `single-select` or `multi-select` column as pictures the same way when the `options` it lists carry them. An `image` is read by the rules of the form's cover (a path on this site or an `https://` address, anything else refused, quoting it); it is refused on a `select` drawn as a list, on a ranking, and on some options of a question but not all, naming the form and the field ([DEC-1385](../../decisions.md)).

**Answers drawn again.** A matrix and a ranking are drawn with the answer they already hold wherever a form is drawn again: on the edit page of a submission, on a resumed draft, and on the page placing the form that a submission posted without JavaScript is refused onto, where the order of a shuffled ranking is the order the respondent saw, not a new one. A refused matrix or ranking names its reason on its group or list, so a screen reader reads it with the question, and the focus goes to the first statement left unanswered or to the list's first button that can be pressed.

### Configuration

```yaml
tables:
  - id: 1
    name: survey_responses
    fields:
      - { id: 1, name: email, type: email, required: true }
      - { id: 2, name: ease, type: integer }
      - { id: 3, name: visit_ratings, type: json }
      - {
          id: 4,
          name: priorities,
          type: multi-select,
          options: [Price, Quality, Delivery, Support],
        }
forms:
  - id: 1
    name: customer-pulse
    title: How did we do?
    submitTo: { table: survey_responses }
    fields:
      - { kind: table-field, column: email, required: true }
      - kind: standalone
        name: recommend
        inputType: scale
        label: How likely are you to recommend us to a friend?
        scale: { preset: nps }
      - kind: table-field
        column: ease
        label: How easy was it to order?
        scale: { min: 1, max: 5, minLabel: Very difficult, maxLabel: Very easy }
      - kind: table-field
        column: visit_ratings
        label: Rate your last visit
        required: true
        matrix:
          rows:
            - { value: speed, label: Speed of service }
            - { value: staff, label: Friendliness of staff }
          columns:
            - { value: poor, label: Poor }
            - { value: fair, label: Fair }
            - { value: good, label: Good }
      - { kind: table-field, column: priorities, label: What matters most to you?, ranking: true }
```

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                                                                                                                                                                | Status |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-432        | A `scale` question draws one radio button per number from `min` to `max` in a group named by its label, with `minLabel` and `maxLabel` under its ends, and the number chosen is stored as a number                                                                                                       | ✅     |
| APP-FORMS-433        | `scale.preset: nps` draws 0 to 10 with its ends labelled "Not at all likely" and "Extremely likely" on an English page and « Pas du tout probable » and « Très probable » on a French one                                                                                                                | ✅     |
| APP-FORMS-434        | `minLabel` and `maxLabel` reword the ends of the nps preset, through `$t:` keys read in the page language                                                                                                                                                                                                | ✅     |
| APP-FORMS-435        | A submitted scale answer outside the scale, or not a whole number, is refused with 400 naming the field, and nothing is stored                                                                                                                                                                           | ✅     |
| APP-FORMS-436        | A table field bound to an `integer` column with `scale` draws the scale and writes the number chosen into the column                                                                                                                                                                                     | ✅     |
| APP-FORMS-437        | `scale` on a table field bound to a column that is not `integer`, or `min` or `max` set beside the nps preset, is refused when the config is read, naming the field                                                                                                                                      | ✅     |
| APP-FORMS-438        | A `matrix` question draws one radio group per row, named by the row's label, each offering every column, and the answers are stored as one object keyed by row value                                                                                                                                     | ✅     |
| APP-FORMS-439        | With `matrix.multiple`, each row offers checkboxes and takes several answers, stored as a list per row, and a row left unanswered is left out of the answer                                                                                                                                              | ✅     |
| APP-FORMS-440        | A required matrix with a row left unanswered is not sent from the page, the field showing its error, and the same submission posted to the server is refused with 400 naming the field                                                                                                                   | ✅     |
| APP-FORMS-441        | A submitted matrix answer naming a row or a column the matrix does not list is refused with 400 naming the field, and nothing is stored                                                                                                                                                                  | ✅     |
| APP-FORMS-442        | A table field bound to a `json` column with `matrix` draws the grid and writes the answer object into the column                                                                                                                                                                                         | ✅     |
| APP-FORMS-443        | `matrix` on a table field bound to a column that is not `json`, or a matrix listing one row or one column value twice, is refused when the config is read, naming the field                                                                                                                              | ✅     |
| APP-FORMS-444        | A `ranking` question lists its options in order with a "Move up" and a "Move down" button per option, the buttons reorder the list, and the order left is stored as a list of every option's value                                                                                                       | ✅     |
| APP-FORMS-445        | The first option's "Move up" and the last option's "Move down" are disabled, and after a move the focus stays on the moved option's button, or goes to its other button when the one used is now disabled                                                                                                | ✅     |
| APP-FORMS-446        | A submitted ranking that leaves an option out, repeats one or names one the field does not list is refused with 400 naming the field, and nothing is stored                                                                                                                                              | ✅     |
| APP-FORMS-447        | A table field bound to a `multi-select` column with `ranking: true` ranks the column's options and writes them into the column in the order left                                                                                                                                                         | ✅     |
| APP-FORMS-448        | `ranking: true` on a table field bound to a column that is not `multi-select`, or a standalone ranking with fewer than two options, is refused when the config is read, naming the field                                                                                                                 | ✅     |
| APP-FORMS-478        | An edit link drawn for a submission holding a matrix and a ranking reopens the form with each statement's stored answer checked and the options in the stored order, and saving it unchanged keeps both answers                                                                                          | ✅     |
| APP-FORMS-479        | A draft saved from the page of a form asking a scale, a matrix and a ranking resumes with the number chosen, each statement's answer and the order left in place, and submitting it stores the three answers as saved                                                                                    | ✅     |
| APP-FORMS-480        | With JavaScript off, a submission refused on its matrix draws the page placing the form again with the scale and every statement answered as posted, and the matrix's reason shown under it                                                                                                              | ✅     |
| APP-FORMS-481        | A refused matrix or ranking names its reason in the description of its group or list, not of one hidden or first control, and the focus moves to the first statement left unanswered or to the list's first button that can be pressed                                                                   | ✅     |
| APP-FORMS-482        | After an option of a ranking moves, a polite status region of the question says its new place, "Quality, position 1 of 4" on an English page and « Quality, position 1 sur 4 » on a French one, and says nothing before a move                                                                           | ✅     |
| APP-FORMS-573        | A ranking move keeps the focus on a button of the moved option the whole time, never dropping it to the page, and writes the new place into the status region once, after the focus has settled, so a screen reader announcing the focus still reads it                                                  | ✅     |
| APP-FORMS-483        | A scale whose `defaultValue` is `$query.score`, opened with `?score=9` and sent untouched, stores the number 9                                                                                                                                                                                           | ✅     |
| APP-FORMS-484        | A scale answer posted as text that is not written in plain digits, such as `"1e1"` or `" 5"`, is refused with 400 naming the field, while `"5"` is stored as the number 5                                                                                                                                | ✅     |
| APP-FORMS-485        | A ranking the respondent neither moved nor confirmed with its "Keep this order" box is stored as unanswered, a required one is refused with its reason, ticking the box stores the order shown, and moving an option ticks it                                                                            | ✅     |
| APP-FORMS-486        | With JavaScript off, a refused submission draws the page placing the form again with a shuffled ranking in the order it was posted, its "Keep this order" box as posted, and the corrected submission lands back on the page and stores that order                                                       | ✅     |
| APP-FORMS-502        | A matrix and a ranking that `visibleWhen` hides when the page is served are shown with every control enabled when their condition turns true, withdrawn with every control disabled when it turns false, and their answers are stored                                                                    | ✅     |
| APP-FORMS-503        | With JavaScript off, the corrected post of a refused form returns the respondent to the page the form was on, and a return target that is not a path on this site (an address on another host, written in full or protocol-relative) sends them to the home page instead                                 | ✅     |
| APP-FORMS-534        | A radio question whose options carry an `image` draws a radio group of cards, each its picture in a 4:3 frame, loaded lazily, above its label, the label being its accessible name and the picture read as nothing, arrow keys moving between cards, and stores the value chosen                         | ✅     |
| APP-FORMS-535        | A multi-select question with pictures draws a group of checkbox cards taking several answers, stored as the list of values, and a table field bound to a `multi-select` column draws the pictures its `options` give and writes the column                                                               | ✅     |
| APP-FORMS-536        | Picture cards keep the answer wherever the form is drawn again (an edit link, a resumed draft, a refused post without JavaScript), move on with the choice on a one-question form, and are shuffled with their pictures by `display.shuffle.options`                                                     | ✅     |
| APP-FORMS-537        | An option `image` outside this site and https is refused quoting it, and an `image` on a `select` list, on a ranking or on only some options of a question is refused when the config is read, naming the form and the field                                                                             | ✅     |
| APP-FORMS-539        | A required ranking left as it is is refused before anything is sent, with one alert; the list carries `aria-invalid` and is described by its reason, in the page language and without JavaScript too                                                                                                     | ✅     |
| APP-FORMS-540        | Each statement of a required grid carries `aria-required`; a grid sent with statements unanswered marks each of them `aria-invalid` and is described by « Answer every row. » (« Répondez à chaque ligne. »), said once                                                                                  | ✅     |
| APP-FORMS-541        | At 375 and 320 pixels: no horizontal scroll, a 0 to 10 scale on one row of equal 24 pixel targets with its end words under 0 and 10, and a five-answer grid stacked by statement                                                                                                                         | ✅     |
| APP-FORMS-OTHER-001  | A radio question with `other` draws an Other choice last, with a text box named « Other, your answer »; typing in the box picks Other, and the typed text is stored as the answer, and as one more item of a multi-select's list, after the options chosen                                               | ✅     |
| APP-FORMS-OTHER-002  | Other picked with its box empty, or a typed text longer than `maxLength`, is refused under the field in the page language, in the page and on the server; a typed text equal to an option's value or label is stored as that option's value; without `other` an answer no option offers is still refused | ✅     |
| APP-FORMS-OTHER-003  | The Other choice stays last when `display.shuffle.options` shuffles the question, is offered whatever the options' conditions, and reads « Autre » on a French page or the `label` written, a `$t:` key resolved                                                                                         | ✅     |
| APP-FORMS-OTHER-004  | A typed answer is drawn again in its box with Other picked: from a link prefilling an answer no option offers, on the edit page, and on the page a post refused without JavaScript is answered with; posted without JavaScript it is stored as with it                                                   | ✅     |
| APP-FORMS-OTHER-005  | `other` on a `select` list, a ranking, a matrix, a question with option pictures or with `optionsSource`, or a `maxLength` outside 1 to 500, is refused when the config is read, naming the form and the field; a table field takes no `other` key                                                       | ✅     |
| APP-FORMS-OTHER-006  | A typed answer recalled in a later label, or reaching the review page, is shown as text: markup typed in the box creates no element                                                                                                                                                                      | ✅     |
| APP-FORMS-OTHER-007  | A multi-select answer from a client carrying two values no option offers is refused on that question, while one typed value beside the offered ones is stored, last                                                                                                                                      | ✅     |
| APP-FORMS-OTHER-008  | `other` on a question that `submitTo.mapping` writes into a `single-select` or `multi-select` column is refused when the config is read, naming the form, the question and the column                                                                                                                    | ✅     |
| APP-FORMS-OTHER-009  | An edit refused for its typed answer is refused in the language the form was served in, with the words a new submission is refused with                                                                                                                                                                  | ✅     |
| APP-FORMS-RATING-001 | A standalone rating is drawn as marks, five stars without `rating`; with `rating: { max: 7, style: hearts }` it draws seven radios, each a heart, and the mark chosen is stored as a whole number                                                                                                        | ✅     |
| APP-FORMS-RATING-002 | `style: thumbs` draws each mark as a thumbs-up, on a standalone rating and on a table field bound to a `rating` column whose `style` is `thumbs`                                                                                                                                                         | ✅     |
| APP-FORMS-RATING-003 | Each mark is named in the page language (« 3 sur 7 ») with targets of at least 24 pixels at 320 pixels wide, and the server refuses a mark of 0, above `max` or not whole, naming the field by its label in the served language                                                                          | ✅     |
| APP-FORMS-RATING-004 | `rating` with fewer than 3 or more than 10 marks, or on a question whose `inputType` is not `rating`, is refused when the config is read, naming the form and the field; a style other than stars, hearts and thumbs does not decode                                                                     | ✅     |
| APP-FORMS-624        | A number question answered with text is refused to the person who sent it, naming the question, and nothing is stored or run                                                                                                                                                                             | ✅     |

### An Other choice with a typed answer (OTHER-001 to OTHER-006)

A survey asks which workshop a visitor wants and cannot list them all. `other: {}` on a `radio` or `multi-select` question adds one more choice, drawn last, with a text box beside it. A multi-select with `other` is drawn as a group of checkboxes (a box cannot sit inside a list that opens and closes), the Other box under its checkbox:

```yaml
forms:
  - id: 12
    name: workshop-signup
    title: Join a workshop
    submitTo: { table: signups }
    fields:
      - kind: standalone
        name: workshop
        inputType: radio
        label: Which workshop would you join?
        options:
          - { value: pottery, label: Pottery }
          - { value: weaving, label: Weaving }
        other: { label: Something else, maxLength: 120 }
      - kind: standalone
        name: meal_rating
        inputType: rating
        label: How was the lunch?
        rating: { max: 7, style: hearts }
```

- **The answer is the text typed**: `"Bookbinding"` for a single choice, and the list of choices with the typed text last for a multi-select (`["pottery", "Bookbinding"]`). A typed text equal to an option's value or label, letter case aside, is stored as that option's value, so `"weaving"` typed in the box counts as Weaving.
- **Typing picks Other.** Picking Other with the box empty, or typing past `maxLength` (200 characters by default, at most 500), is refused under the field in the page language, in the page and on the server.
- **Always last, always offered**: a shuffle moves the options and leaves Other last; an option's condition never hides it.
- **Where it is refused**: on a `select` list, a ranking, a matrix and a table field (a column's choices are its own), beside option pictures and beside `optionsSource`.
- **A client posting JSON** sends the typed text as the answer; a value no option offers is accepted only when the question declares `other`. A page posted without JavaScript sends the Other choice and the box's text, and is stored the same way.
- **Drawn again**: a prefill link naming an answer no option offers, an edit link, a resumed draft and a refused post without JavaScript draw the box with the text in it and Other picked.

#### One typed answer (OTHER-007 to OTHER-009)

[DEC-1469](../../decisions.md) points 20 and 21.

- **One typed answer per question**: a client posting a multi-select answer with two values no option offers is refused on that question, since the page sends only one (OTHER-007).
- **Not onto a select column**: a standalone answer reaches the table only through `submitTo.mapping`; `other` on a question mapped onto a `single-select` or `multi-select` column is refused when the config is read, since the column would refuse the typed text (OTHER-008).
- **An edit speaks the page's language**: an edit refused for its typed answer is refused in the language the form was served in (OTHER-009).

### Rating marks: stars, hearts or thumbs-up (RATING-001 to RATING-004)

A standalone `rating` question is drawn as marks, as a table-bound one is, and takes `rating: { max, style }`: from 3 to 10 marks (5 by default), drawn as `stars` (the default), `hearts` or `thumbs`. A table field draws a `rating` column with the column's own `max` and `style`, which also takes `thumbs`. Each mark is a radio named in the page language (« 3 of 7 », « 3 sur 7 »), and the answer is the whole number of the mark chosen; the server refuses 0, a mark above `max` and a number that is not whole, naming the field by its label in the served language.

### Implementation References

- **Schema**: `src/domain/models/app/forms/fields/standalone.ts` — the `scale`, `matrix` and `ranking` input types, `FormScaleSchema`, `FormMatrixSchema`
- **Schema**: `src/domain/models/app/forms/fields/table-bound.ts` — `scale`, `matrix` and `ranking` on a table field
- **Load-time rules**: `src/domain/models/app/forms/forms-validation.ts` — where a field's column type is checked against the keys it carries, beside `form-option-subset-validation.ts`
- **Renderer**: `src/presentation/render/forms/form-standalone-field.ts` and `form-table-field.ts` (field resolution), `form-field-elements-typed.tsx` (where the rating's radio group is drawn)
- **Submission**: `src/domain/models/app/forms/form-submission-answers-service.ts` — the shape of each answer checked and stored
- **Schema**: `src/domain/models/app/forms/fields/standalone.ts` — `FormOtherChoiceSchema` (`other`) and `FormRatingSchema` (`rating`) on a standalone question
- **Decisions**: [DEC-1461](../../decisions.md) (the Other choice), [DEC-1462](../../decisions.md) (rating marks)
- **E2E spec**: `specs/forms/question-types.spec.ts`
- **Related**: [display.md](./display.md) — `display.shuffle.options` shuffles a ranking's starting order
- **Related**: [fields.md](./fields.md) — the field kinds these questions join
