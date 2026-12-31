# The `design` Key — Every Control Follows the Scale

> **Feature Area**: Design — the density ladder sizing the controls (`density.controls: scaled`)
> **Schema**: `src/domain/models/app/design/density.ts` (`DensitySchema`, `controls`) — no new key: these criteria widen what an existing setting reaches
> **E2E Specs**: `specs/design/design-key-control-reach.spec.ts`
> **Decision**: [DEC-1310](../../decisions.md), [DEC-1325](../../decisions.md), [DEC-1327](../../decisions.md), [DEC-1689](../../decisions.md)
> **Status**: `[x]` Complete

---

## Overview

`US-DESIGN-DESIGN-KEY` (APP-DESIGN-036 … -046) lets an app opt its controls into its density ladder: under `density.controls: scaled`, every control drawn with a button, field or menu recipe takes the step's `controlH` or `buttonH`, and its label the type scale's `body` or `bodySmall` step. Some controls are drawn with no button or field recipe, or with a recipe whose label size is written as a literal; this story makes the ladder reach them too.

This story is a sub-story of `US-DESIGN-DESIGN-KEY`, which holds fifty criteria; it adds none of its own options. Under `fixed` (the default) nothing here changes a pixel.

### The rule applied

A control drawn with a recipe follows the scale at the size it is drawn at; a control drawn with no recipe is given a minimum hit area of `buttonH`, where that changes nothing under `fixed`. A hit area may come from a larger box or from a larger target around an unchanged look; the criteria measure the target, so either satisfies them.

| Control                                                                   | Built-in size        | Under `scaled`                                                  |
| ------------------------------------------------------------------------- | -------------------- | --------------------------------------------------------------- |
| A folding sidebar's fold control (`sidebar-trigger`)                      | 28px square          | a small icon button: at least a `buttonH` square                |
| An entry's unfold chevron (`sidebar-menu-action`)                         | 24px square          | at least a `buttonH` square hit area                            |
| A sign-in form's email and password fields                                | 32px, 12px text      | `controlH`, text at `body`, as its Sign in button already is    |
| A data grid's sort buttons, select-all and row checkboxes, links in cells | 16 to 24px           | at least `buttonH` high; checkboxes at least a `buttonH` square |
| A breadcrumb's links                                                      | about 18px           | at least `buttonH` high                                         |
| A switch                                                                  | 18px track           | at least `buttonH` high                                         |
| An assistant composer's small buttons (Send, Attach, Voice)               | label 12.8px         | label at `bodySmall`, as every small button's is                |
| A record sheet's header, tabs, footer, menu items and delete question     | 28 to 44px           | at least `buttonH` high                                         |
| A record sheet's close button and a grid's row-actions button             | an icon alone        | the icon and its word                                           |
| An item of a grid read as items                                           | as tall as its lines | at least `buttonH` high                                         |

Two controls the engine draws as an icon alone also show their word under `scaled`: a record sheet's close button and a grid's row-actions button (DEC-1327). An app that asks for large controls asks for controls a first-time reader can name without hovering; the word is the one each is already announced by, so nothing new is translated, and under `fixed` both stay the icons shadcn draws.

What stays out: the extra-small button and an input group's controls keep the proportions DEC-1310 gave them (six sevenths of `buttonH`, seven eighths of `controlH`); the platform sets no 44px floor of its own (DEC-1310 decision 6, restated in DEC-1325).

---

## US-DESIGN-DESIGN-KEY-CONTROL-REACH: Every control a page draws follows the scale

**As a** developer whose app sizes its controls with its density ladder,
**I want to** have every control a page draws follow that ladder, including the ones the engine draws without a button or field recipe,
**so that** a page scaled for large controls has no control left at its small built-in size.

### Configuration

```yaml
design:
  typeScale:
    steps:
      body: { size: 17px, lineHeight: 1.53 }
      bodySmall: { size: 15px, lineHeight: 1.47 }
  density:
    controls: scaled
    default: cozy
    steps:
      cozy: { rowY: 12px, controlH: 48px, buttonH: 44px, gap: 8px, text: 15px }
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                                                                                                                                         | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-047                      | Under `density.controls: scaled`, a folding sidebar's fold control and the chevron that unfolds an entry can each be hit over at least a `buttonH` square; under `fixed` they keep their built-in 28px and 24px                                                                                                                                                                                   | ✅     |
| APP-DESIGN-048                      | Under `density.controls: scaled`, a sign-in form's email and password fields are `controlH` high with their text at the `body` step, like the form's Sign in button; under `fixed` they keep their built-in 32px                                                                                                                                                                                  | ✅     |
| APP-DESIGN-049                      | Under `density.controls: scaled`, a data grid's sort buttons, its select-all and row checkboxes and the links in its cells can each be hit over at least `buttonH` of height, a checkbox over a `buttonH` square, its rows growing to at least `buttonH` to hold them, and pressing the larger target still selects the row; under `fixed` they keep their built-in size in the grid's own row    | ✅     |
| APP-DESIGN-050                      | Under `density.controls: scaled`, a breadcrumb's links can be hit over at least `buttonH` of height; under `fixed` they keep their built-in size                                                                                                                                                                                                                                                  | ✅     |
| APP-DESIGN-051                      | Under `density.controls: scaled`, a switch can be hit over at least `buttonH` of height and a press still turns it on; under `fixed` it keeps its built-in size                                                                                                                                                                                                                                   | ✅     |
| APP-DESIGN-052                      | Under `density.controls: scaled`, the small buttons an assistant's composer draws, Send among them, draw their label at the `bodySmall` step, as every small button's label is; under `fixed` they keep their built-in 12.8px                                                                                                                                                                     | ✅     |
| APP-DESIGN-053                      | Under `density.controls: scaled`, a search box's wrapper is as tall as the field it holds, even when an author class gave it a height, so the next item of a wrapping row never covers the field; under `fixed` it stays as drawn                                                                                                                                                                 | ✅     |
| APP-DESIGN-054                      | Under `density.controls: scaled`, a record sheet's header controls (Previous, Next, More actions, Close), its tabs, its footer's Save and the Discard changes it offers once a field is edited can each be hit over at least `buttonH` of height, the larger Next still steps to the next record and the larger Discard changes still drops the edit; under `fixed` they keep their built-in size | ✅     |
| APP-DESIGN-055                      | Under `density.controls: scaled`, a record sheet's close button shows the word it is named by, « Close », beside its icon, and still closes the sheet; under `fixed` it stays an icon                                                                                                                                                                                                             | ✅     |
| APP-DESIGN-056                      | Under `density.controls: scaled`, the items of a record sheet's More actions menu (Copy link, Export as CSV, Delete), and the Cancel and Delete of the question a delete asks first, can each be hit over at least `buttonH` of height, and the larger Cancel still dismisses the question; under `fixed` they keep their built-in size                                                           | ✅     |
| APP-DESIGN-057                      | Under `density.controls: scaled`, a grid's row-actions button (`rowActions.display: menu`) shows its column's word, « Actions » by default, beside its icon, its accessible name still naming the row it acts on (« Actions for … »), and it still opens the row's menu; under `fixed` it stays an icon                                                                                           | ✅     |
| APP-DESIGN-058                      | Under `density.controls: scaled`, each item of a grid read as items (`phoneLayout: rows` on a phone, `rows-always` everywhere) can be hit over at least `buttonH` of height, a one-line item included, and pressing it still opens its record; under `fixed` it keeps its built-in height                                                                                                         | ✅     |
| APP-DESIGN-059                      | Under `density.controls: scaled`, a record sheet's number field is drawn at `controlH`, as tall as the text field above it; under `fixed` both keep their built-in height                                                                                                                                                                                                                         | ✅     |
| APP-DESIGN-061                      | Under `density.controls: scaled`, a grid's View trigger in its toolbar (`viewOptions: toolbar`) is `controlH` high, level with a search box beside it, its label at the `bodySmall` step; under `fixed` it is a 32px toolbar control, as tall as the search box                                                                                                                                   | ✅     |
| APP-DESIGN-CONTROL-REACH-REGRESSION | One page holding all of the above, read with its controls fixed, then scaled                                                                                                                                                                                                                                                                                                                      | ✅     |

### Implementation Notes

- Each criterion reads the same page twice, `fixed` then `scaled`, and the `fixed` reading is asserted under 44px (or under 15px for a label): a reading at or above the target can then only come from the ladder.
- The hit area is read with `document.elementFromPoint` around the control's centre, so a target enlarged by a pseudo-element counts as much as a larger box, and a control covered by something else does not count.

### Implementation References

- **Schema**: `src/domain/models/app/design/density.ts` (`controls`) — no new key
- **Fragment**: the density section of the design manual
