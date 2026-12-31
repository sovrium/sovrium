# Styling One Form

> **Feature Area**: Forms - Display
> **Schema**: `src/domain/models/app/forms/classes.ts` (`FORM_PARTS`, `FormClassesSchema`, `FormClassNameSchema`, `validateFormClassList`, `formQuestionClassName`), `src/domain/models/app/forms/display.ts` (`FormDesignSchema`), `src/domain/models/app/forms/form.ts` (`classes`, `className`, `design`), `src/domain/models/app/forms/fields/` (`className` on a standalone, table, signature and repeat question)
> **Decision**: DEC-1344 (no free stylesheet), DEC-1543.

---

## US-FORMS-FORM-STYLING: A Form Is Restyled Part by Part, and Carries a Design of Its Own

**As a** developer,
**I want to** put classes on every part of one form (its title, its questions, its options, its buttons, its steps, its ending), per state, with arbitrary values, and give that form colours and corners of its own,
**so that** a form looks the way its brand asks, as a Tally, Jotform or Fillout form restyled with custom CSS does, without a stylesheet of mine that the next version of the renderer could break.

### Behaviour

```yaml
forms:
  - id: 1
    name: studio-intake
    title: Start a project with us
    submitTo: { table: leads }
    className: "bg-[url('/brand/paper.avif')] bg-cover"
    classes:
      parts:
        root: max-w-xl
        title: font-serif text-3xl tracking-tight
        field: rounded-xl border p-4
        option: rounded-full px-3
        submit: rounded-full px-8
      states:
        invalid: { input: bg-destructive/5 }
        hover: { submit: bg-primary/90 }
    design:
      colors: { primary: '#0f766e', background: '#f8fafc' }
      radius: { base: '0.75rem' }
    fields:
      - { kind: table-field, column: email, label: Email, required: true }
      - kind: standalone
        name: budget
        inputType: radio
        label: Budget
        className: bg-muted/40
        options: [{ value: small }, { value: large }]
```

Every state takes the same parts, each list written without its prefix:

```yaml
forms:
  - name: studio-intake
    classes:
      states:
        hover: { submit: bg-primary/90, option: bg-muted }
        focus: { input: border-primary }
        focusVisible: { option: ring-2 }
        active: { submit: scale-95 }
        disabled: { submit: opacity-40 }
        open: { input: border-primary }
        selected: { option: bg-primary/10 }
        checked: { option: font-medium }
        invalid: { input: bg-destructive/5 }
        current: { step: font-semibold }
```

- **`classes.parts`** names the parts of a hosted form: `root` (its outermost element: its own page's main area, or the box a page places it in), `cover`, `logo`, `welcome`, `title`, `description`, `progress`, `body` (the `<form>`), `step`, `section`, `field` (each question), `label`, `help`, `input` (each text box, number box, list and date control), `option` (each choice of a radio, checkbox or picture question), `error` (the reason under a refused question), `summary` (the banner above the questions), `navigation` (the Back and Next row of a step), `submit` and `ending` (the page or message shown once the form is sent). Each takes Tailwind utilities, arbitrary values included, so any property a stylesheet sets can be set on any part. A part the form does not draw takes nothing; a part name not in the list is refused when the config is read, the list of accepted names printed.
- **`classes.states`** adds classes to a part only in one state (`hover`, `focus`, `focusVisible`, `active`, `disabled`, `open`, `selected`, `checked`, `invalid`, `current`), written without the state prefix, which the engine adds; a class written with it is refused.
- **`className`** on the form lands on its root, after `classes.parts.root`. **`className`** on a question (a standalone, table, signature or repeat question) lands on that question's wrapper alone, after `classes.parts.field`.
- **Layers**, from first to last: Sovrium's own classes, the app's `design.components.form`, the form's `classes`, the form's and the question's `className`, then, for a form placed in a page, the placing node's `classes`; the accessibility floor (the focus ring, the target sizes) is applied after all of them and cannot be removed.
- **Images**: an arbitrary value may load an image with `url()` only from a path on this site, starting with a single `/`, such as a file of the app's public folder. Anything else (another host, an address starting with `//`, a `data:` address, a relative path) is refused when the config is read, quoting the class: « A class on a form may use url() only with a path on this site, starting with a single /; got "bg-[url(https://cdn.example.com/paper.png)]" ». The other constructs a class list may never carry stay refused.
- **`design`** gives the form colours (`colors`, `darkColors`, keyed as the app's) and corner radii (`radius`) of its own, over the app's. They apply inside the form only, on its own page and where a page places it; another form, the page around a placed form and every other page keep the app's values. A colour is exactly one colour, as in the app's design; a radius is `0` or a length.
- **No stylesheet**: a form takes no CSS of its own, no `<style>` and no selector. Utility classes reach every part the form draws, and nothing in the config is keyed on the markup.

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                                                                                                          | Status |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-STYLE-001        | On a hosted single-page form, an arbitrary background written for each of the root, cover, logo, title, description, body, section, field, label, help, input, option and submit parts is drawn on that part, and a `className` on the form is drawn on its root                                   | ✅     |
| APP-FORMS-STYLE-002        | On a multi-step form with a welcome screen and a progress bar, the welcome, progress, step, navigation and submit parts draw their own backgrounds, and once the form is sent the ending does                                                                                                      | ✅     |
| APP-FORMS-STYLE-003        | After a refused submission the reason under the question draws the `error` classes and the banner the `summary` ones; `states.invalid.input` colours the refused box and not the accepted one; `states.hover.submit` colours the button under the pointer; the submit button keeps its focus ring  | ✅     |
| APP-FORMS-STYLE-004        | A `className` on a question is drawn on that question's wrapper alone, after the form's `field` classes, on a single-page form and inside a step                                                                                                                                                   | ✅     |
| APP-FORMS-STYLE-005        | A class loading an image from a path on this site is accepted and the form draws it; one loading it from another host or from an address starting with // is refused by `sovrium validate` with its sentence quoting the class, and a part name the form does not draw is refused naming the parts | ✅     |
| APP-FORMS-STYLE-006        | A form's own `design` colours its submit button and rounds its boxes, while another form of the same app and a page of the app keep the app's primary colour and corners                                                                                                                           | ✅     |
| APP-FORMS-STYLE-007        | A form placed in a page draws its own classes and design inside the box the page places it in, the page's own button beside it keeps the app's colour, and the placing node's classes are drawn after the form's                                                                                   | ✅     |
| APP-FORMS-STYLE-008        | The app's `design.components.form` root classes are drawn once: on the main area of a hosted form's page, and on the box a page places a form in, the placed form's own root classes drawn inside that box                                                                                         | ✅     |
| APP-FORMS-STYLE-009        | A text box reached with the keyboard keeps a visible focus ring when the form's `input` classes remove rings and outlines, and a choice keeps its own when the `option` classes do                                                                                                                 | ✅     |
| APP-FORMS-STYLE-REGRESSION | A studio restyles its intake form part by part and gives it its own colours                                                                                                                                                                                                                        | ✅     |
| APP-FORMS-623              | A form on its own page follows the visitor's dark or light scheme, as the app's pages do                                                                                                                                                                                                           | ✅     |

### Inspiration

Tally's and Jotform's custom CSS, Fillout's custom CSS, Baserow's application CSS and Retool's app themes and CSS. Each lets a builder restyle what the theme cannot reach; each does it with a stylesheet keyed on the product's markup, which breaks when the markup changes. Sovrium names the parts instead and takes utility classes on them, on shadcn/ui's anatomy (ADR-045).

### Out of Scope

- A stylesheet, a `<style>` block, a selector or custom JavaScript on a form (DEC-1344).
- An HTML block among the questions (fillout FRM-38 names one; it stays at risk).
- Classes per option of one question, and per step of one form (`classes.parts.option` and `step` reach every one).
- Fonts, spacing and density in a form's own `design`; arbitrary values reach them through classes.

### Implementation References

- **Schema**: `src/domain/models/app/forms/classes.ts`, `src/domain/models/app/forms/display.ts`, `src/domain/models/app/forms/form.ts`, `src/domain/models/app/forms/fields/standalone.ts`, `table-bound.ts`, `signature.ts`, `repeat.ts`
- **Renderer**: `src/presentation/render/forms/form-part-classes.ts` (the parts a placing node's `classes` reach, applied to the form's markup), `form-renderer.tsx`, `form-renderer-multi-step.tsx`, `form-welcome.tsx`, `form-native-success-page.tsx`, `form-brand-images.tsx`; the runtime writes the `error` and `summary` classes it carries on the `<form>`
- **Design scoping**: the form's `design` is written as custom properties on the form's root, so it reaches nothing outside it; `src/presentation/design/resolve-component-classes.ts` resolves the layers
- **Stylesheet**: the form's classes are compiled with the app's, a `url()` from a path on this site included
- **Decision**: [DEC-1543](../../decisions.md) point 1, under DEC-1344
- **E2E Spec**: `specs/forms/form-styling.spec.ts`

- **Related**: [display.md](./display.md), the form's other display options

---

## Coverage Summary

| User Story            | Title                                                            | Spec Count | Status   |
| --------------------- | ---------------------------------------------------------------- | ---------- | -------- |
| US-FORMS-FORM-STYLING | A Form Is Restyled Part by Part, and Carries a Design of Its Own | 10         | Complete |
| **Total**             |                                                                  | **10**     |          |
