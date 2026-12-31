# Design System — `preview`

> **Feature Area**: Design System — the console's option-illustration primitive
> **Schema**: `src/domain/models/app/pages/components/component-types/specialty/preview.ts`
> **E2E Spec**: `specs/design-system/component-types/specialty/preview.spec.ts`
> **Decision**: [DEC-129](../../../../decisions.md) — drawing an option's
> value rather than naming it

---

## Overview

`preview` is the option-illustration primitive:
one component type, drawn with ONE option set to ONE value.

The design console's Configuration section lists every option a type accepts,
straight from the schema — a table of paths, kinds and defaults, which
`GET /api/admin/schema/component-types/:type/options` serves. A reader learns
from the picture beside it: beside `pagination.position: both`, a grid with
pagers top and bottom. `preview` is that picture.

The category's v1 token STYLING contract stays in
[`../specialty.md`](../specialty.md). This file carries `preview`'s own
behavioural claims.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-SPECIALTY-PREVIEW: one option, at one value, as a drawing

**As a** schema author documenting a design system in config,
**I want to** name a type, one of its options and a value, and get the engine's
own specimen drawn with that option applied,
**so that** a Configuration row shows what a value DOES instead of naming it,
and one declaration draws every row of the table.

### Why it is not `specimen`

`specimen` names a subject along the axes a TYPE PAGE is organised by — variant,
size, state — which are the axes the catalogue publishes per type. An option
path is none of those: `columns[].format` is not a variant of `table`, and there
are two hundred of them on the largest type. Folding an arbitrary option path
into `SpecimenSubject` would turn its four axis fields into "four axes and also
anything", which is the shape that stops a reader being able to tell what a
subject means.

They do share the drawing: `preview` resolves through the same catalogue
specimen path, so a type that draws in the kit draws here, and one that refuses
(a `record-field` with no bound record) refuses here with the same sentence
rather than a second one written for this type.

All three parts of `subject` are required, which is where it also differs from
`specimen`: a `specimen`'s axis fields are genuinely optional because a type has
a default variant, a default size and a resting state, while no option has a
"default option". A preview missing any of the three has nothing to draw and
nothing to say.

### Every criterion compares two values of the same option

"The option was applied" is not observable on one drawing. A renderer that
ignored `subject.value` entirely would draw the catalogue specimen, which looks
like a perfectly good preview. So each criterion draws the SAME type and the
SAME option at two different values and asserts they differ in the way that
option means — the only shape that can fail against a renderer which resolves
the type and drops the rest.

`value` takes three scalar shapes, because that is what an option's own kind can
be: an enum member, a count, a flag. A string is coerced against the option's
kind at render, so a row template carrying `$record.value` (always a string off
the wire) draws the same thing a literal `2` would. A structured value is
deliberately out — an option whose value is an object is not one a reader learns
from a single picture, and admitting one would make the caption unwritable. The
empty string is deliberately IN, where `type` and `option` refuse it: a real
option's interesting value is sometimes `''` (an empty `placeholder`, an empty
`emptyText`), and an empty `type` or `option` names nothing at all.

### All three parts are deferrable, because the console is one page

A Configuration section is a row template over the option envelope, so `type`
comes from the route (`$param.type`) and `option` / `value` come from the row
(`$record.path`, `$record.value`). One declaration draws every row — the same
trade `specimen.subject.type` makes, and the reason that field takes the
deferred forms too. A literal in all three is equally legal, and is what an
ordinary app documenting its own kit would write.

`caption` is authored rather than generated: a schema `description` says what
the option IS, and what a reader needs beside the picture is what this VALUE
does to it. `showValue` prints `option: value` above the drawing and is on by
default, which is right for an app drawing a single preview on its own page and
wrong in the console, where the row already names the path in its left column.

### The write-path refusal is inherited, not restated

A preview is a preview frame, so ADR-022 A3 clause 2 applies: a `form` may not
be drawn inside one — static or table-bound, the submit control is emitted
either way — and neither may `specimen` or `preview` itself. That test lives in `design-console-component-validation.ts`, which
already runs the identical one for `specimen.subject.type`, rather than in a
second copy here that could go quiet on its own. `-005` is that spec — a shared
rule with coverage on only one of its two callers goes quiet on the other
without anything turning red.

### Naming the option is the author's job, and it is easy to get wrong

`preview` names an option by its SCHEMA PATH, not by the word a designer would
use for it. `badge` carries both `badgeVariant` (the visual style — `default`,
`secondary`, `destructive`, `outline`) and `variant` (the body discriminator —
`status`, `contrast`), and a preview over the wrong one of those is not an
error: the value is simply not a member, the option falls through to the
default, and the drawing is a perfectly ordinary badge. Nothing turns red.

This is why `-001` compares TWO values of one option rather than checking that a
single drawing appeared. A preview naming the wrong option paints the same thing
twice, and only a comparison can see it. It is also why the type page's
Configuration section is built from `/options` — the paths there are the
schema's own, so a console row cannot name an option that does not exist.

### Configuration

```yaml
components:
  # One option at two values, which is the only shape that shows what it does
  - type: preview
    subject: { type: badge, option: badgeVariant, value: outline }
    caption: The outline variant, for a badge on a coloured ground.
  - type: preview
    subject: { type: badge, option: badgeVariant, value: destructive }

  # The console's own shape: one declaration, every row of the table
  - type: preview
    subject:
      type: $param.type
      option: $record.path
      value: $record.value
    caption: $record.caption
    showValue: false
```

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                                                    | Status |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-001          | Draws the named type with the named option set to the named value: a destructive badge inks its text in the destructive colour and an outline badge does not | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-002          | Applies a boolean and a numeric option value                                                                                                                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-003          | Prints the option and its value unless told not to                                                                                                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-004          | Draws an authored caption under the drawing                                                                                                                  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-005          | Refuses at boot a subject that carries a write path                                                                                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-006          | Resolves a subject deferred to the route                                                                                                                     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-007          | Refuses at boot an option path the subject type does not publish                                                                                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-008          | Refuses at boot a value outside a closed option’s own set                                                                                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-009          | Draws nothing when a routed option aims at the key the renderer dispatches on                                                                                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-REGRESSION   | Rollup consolidating the six criteria into one workflow: a Configuration section draws one option at several values                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-REGRESSION-2 | Rollup for the criterion added after the first six went green: an unpublished option path is refused at boot                                                 | ⏳     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/specialty/preview.ts`
  — including `PreviewSubjectSchema`, whose three parts are all required
- **Write-path refusal**: `src/domain/models/app/design/design-console-component-validation.ts`
  — the same rule that guards `specimen.subject.type` (ADR-022 A3 clause 2)
- **Option path grammar**: `GET /api/admin/schema/component-types/:type/options`
  — the dotted, `[]`-bearing paths `subject.option` is written in
- **Catalogue specimens**: `src/domain/models/app/design/catalog-specimens/`
  — the drawing `preview` and `specimen` share
- **Renderer**: parts `data-design-specimen`, `data-design-preview-value`,
  `data-design-preview-caption`
- **Related**: [`specimen`](../specialty.md) (the sibling it is deliberately not),
  [`field-specimen`](../../../pages/design-console/field-specimen.md)
