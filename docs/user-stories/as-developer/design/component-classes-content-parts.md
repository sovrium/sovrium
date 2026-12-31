# Component Classes — The Parts Inside a Component

> **Feature Area**: Design - Per-instance part styling
> **Schema**: `src/domain/models/app/component-style.ts` (`ComponentClassesSchema`) + `src/domain/models/app/pages/components/component-types/modules/core.ts` (`classes`)
> **E2E Specs**: `specs/design/component-classes-content-parts.spec.ts`

---

## Overview

`US-DESIGN-COMPONENT-CLASSES` gave every component a `classes` key and named the parts of a sidebar, a list row, a table's caption and chips, a KPI and a markdown text. This story names the parts of the remaining elements: the header and the fields of a form, the file bar of a code block, the cells of a written table, the link of a language switcher, the prose of a rich-text field, the shell of a list, the pieces of a gallery card and the cells of a calendar. A part is a name the component honours and documents, not a schema change: `classes.parts` is already an open key per type.

### Part vocabulary this story adds

| Type                                                   | Parts                                                                      |
| ------------------------------------------------------ | -------------------------------------------------------------------------- |
| `form` (a hosted `formRef` form and a page form alike) | `title`, `description`, `body`, `label`, `input`, `submit`, `error`        |
| `code`                                                 | `frame`, `caption`, `copy` (the copy button)                               |
| `table` written in the config                          | `header`, `row`, `cell`                                                    |
| `language-switcher`                                    | `link`                                                                     |
| prose (a markdown `text`, a rich-text `record-field`)  | the markdown prose names, plus `list` (`ul`, `ol`) and `table`             |
| `list`                                                 | `list` (the list holding the rows)                                         |
| `gallery`                                              | `grid`, `card`, `cover`, `body`; the featured card carries `data-featured` |
| `calendar`                                             | `event`, `day`, `dayNumber`, `columnHeader`, `toolbar`                     |

What is deliberately NOT a part: a gallery card's title, excerpt, meta and chip are `galleryCard.children` — the author's own components — and take their own `props.className`; a position in the author's content (the first detail of a list row, the first link of a paragraph) is never a part.

---

## US-DESIGN-COMPONENT-CLASSES-CONTENT-PARTS: Style the parts inside a component

**As a** developer,
**I want to** give classes to the header and fields of a form, the file bar of a code block, the cells of a written table and the inner pieces of a list, a gallery and a calendar by part name,
**so that** a template restyles what the engine draws inside a component without a descendant selector keyed on its markup.

### Configuration

```yaml
- type: form
  formRef: demo-request
  classes:
    parts:
      body: grid grid-cols-2 gap-x-4 gap-y-3.5
      label: text-[13px]
      input: h-10 w-full
      submit: col-span-full
- type: code
  filename: terminal
  content: sovrium start app.yaml
  classes:
    parts:
      frame: border-border
      caption: h-[34px] px-3 text-[12px]
      copy: rounded-full border
```

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                                                                                                                                     | Status |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-COMPONENT-CLASSES-008                      | A hosted form's `title` and `description` parts take their classes                                                                                                                                                                                                            | ✅     |
| APP-COMPONENT-CLASSES-009                      | A hosted form's `body`, `label`, `input`, `submit` and `error` parts take their classes                                                                                                                                                                                       | ✅     |
| APP-COMPONENT-CLASSES-010                      | A page form takes the same `label`, `input` and `submit` parts as a hosted form                                                                                                                                                                                               | ✅     |
| APP-COMPONENT-CLASSES-011                      | A code block's `frame` and `caption` parts take their classes                                                                                                                                                                                                                 | ✅     |
| APP-COMPONENT-CLASSES-012                      | A written table's `header`, `row` and `cell` parts take their classes                                                                                                                                                                                                         | ✅     |
| APP-COMPONENT-CLASSES-013                      | A language switcher's `link` part takes its classes                                                                                                                                                                                                                           | ✅     |
| APP-COMPONENT-CLASSES-014                      | A rich-text record field's prose parts take their classes                                                                                                                                                                                                                     | ✅     |
| APP-COMPONENT-CLASSES-015                      | A list's `list` part takes its classes                                                                                                                                                                                                                                        | ✅     |
| APP-COMPONENT-CLASSES-016                      | A gallery's `grid`, `card`, `cover` and `body` parts take their classes, and the featured card is marked `data-featured`                                                                                                                                                      | ✅     |
| APP-COMPONENT-CLASSES-017                      | A calendar's `event`, `day`, `dayNumber`, `columnHeader` and `toolbar` parts take their classes                                                                                                                                                                               | ✅     |
| APP-COMPONENT-CLASSES-PARTS-REGRESSION         | A form, a code block, a written table, a language switcher, a rich-text field, a list, a gallery and a calendar are styled inside by part name                                                                                                                                | ✅     |
| APP-COMPONENT-CLASSES-018                      | The `my-*` shorthand on a prose part paints its margin, on a markdown text and on a rich-text field, and `validate` says nothing about it                                                                                                                                     | ✅     |
| APP-COMPONENT-CLASSES-019                      | A list drawn from its own `children` takes its `list` part classes on the list holding the rows, as a list drawn from `listDisplay.itemTemplate` does, and the same list without the part renders unchanged                                                                   | ✅     |
| APP-COMPONENT-CLASSES-020                      | A code block's `copy` part takes its classes on its copy button, set once in `design.components.code` or on one block's `classes`; a block without the part keeps its default button                                                                                          | ✅     |
| APP-COMPONENT-CLASSES-021                      | A form's `root` part lands on the element that names the form (`data-component-type="form"`), for a form placed by reference and for a page form, from `design.components.form` and from the node's own classes; `body` stays on the `<form>`                                 | ✅     |
| APP-COMPONENT-CLASSES-022                      | A navigation menu's `content` part reaches its open panel and its `item` part each link row in it, though the panel is drawn outside the menu; `root` classes stay on the menu's root                                                                                         | ✅     |
| APP-COMPONENT-CLASSES-023                      | A dropdown menu's `content` part reaches its open panel and its `item` part each entry in it, from `design.components` and from the node's own classes                                                                                                                        | ✅     |
| APP-COMPONENT-CLASSES-024                      | A form's `summary` part styles the error banner of an `onError: message` form placed by reference, from `design.components.form` and from the node's own classes                                                                                                              | ✅     |
| APP-COMPONENT-CLASSES-025                      | A success page draws its `actions` as the app's `button` component, the first in the default variant and the others in the `outline` variant, and each keeps its behaviour                                                                                                    | ✅     |
| APP-COMPONENT-CLASSES-026                      | A form's `summary` part styles a sign-in form's error summary, as it styles a form's error banner                                                                                                                                                                             | ✅     |
| APP-COMPONENT-CLASSES-027                      | A calendar's `event` part replaces only what its classes name: a border class draws its border while each event keeps its option fill and ink                                                                                                                                 | ✅     |
| APP-COMPONENT-CLASSES-028                      | A page form bound to a record and the record sheet's form, to create and to edit, take the form's `input` part on their inputs, as a form placed by reference does                                                                                                            | ✅     |
| APP-COMPONENT-CLASSES-029                      | Every control of a page form bound to a record and of the record sheet's form takes the form's `input` part: a long text, a number, a choice and a link to another record, as on a form placed by reference                                                                   | ✅     |
| APP-COMPONENT-CLASSES-030                      | A page form bound to a record takes the form's `body`, `label`, `submit`, `error` and `summary` parts, as a form placed by reference does, whose parts do not change                                                                                                          | ✅     |
| APP-COMPONENT-CLASSES-031                      | The record sheet's form, to create and to edit, takes the form's `body`, `label` and `submit` parts; a refused create shows its reason once, on the line beside the field, in the `error` part, and a refused edit once, in the banner over the fields, in the `summary` part | ✅     |
| APP-COMPONENT-CLASSES-032                      | Each of the form's part classes is written once per form in what the page hands its scripts, on a page form bound to a record and on the record sheet, however many fields it holds                                                                                           | ✅     |
| APP-COMPONENT-CLASSES-PROSE-SPACING-REGRESSION | An author spaces a prose part with `my-*` and is not told to rewrite it                                                                                                                                                                                                       | [ ]    |

### Implementation Notes

- Each renderer resolves its new parts through `src/presentation/design/resolve-component-classes.ts`, as the sidebar and list parts do; the form's parts are shared by the hosted-form renderer (`src/presentation/render/forms/form-body.tsx`) and the page-form renderers, so one name means one element on both surfaces.
- The prose part table (`src/presentation/render/markdown/prose-part-classes.ts`) gains `list` (`ul`, `ol`) and `table`; a rich-text `record-field` runs its sanitised HTML through `applyProsePartClasses`.
- The gallery marks its featured card `data-featured`, so a card child can follow it with `group-data-featured:`.
- `-030` to `-032`: the record-bound page form and the record sheet take every part a form placed by reference takes, not only `input`. The sheet's `submit` is its Save and its `body` the element holding its fields. The sheet states each refusal once, never twice: a refused create puts the reason on the line beside the field it names (the `error` part), a refused edit in the banner over the fields (the `summary` part). The sheet does not gain a line beside the field for a refused edit, which would repeat the banner's message. The class of a part is sent once per form, not repeated on each field. Out of scope: whether a page's own `input` entry should reach form inputs; the operator console's own forms.

### Implementation References

- **Schema**: `src/domain/models/app/component-style.ts` (`ComponentClassesSchema`) — no new key: the parts are names
- **Fragments**: `form.docs.md`, `content-components.docs.md`, `table.docs.md`, `specialty-components.docs.md`, `display.docs.md`, `list.docs.md`, `gallery.docs.md`, `calendar.docs.md`
