# Component Classes — Styling One Component by Part

> **Feature Area**: Design - Per-instance part styling
> **Schema**: `src/domain/models/app/component-style.ts` (`ComponentClassesSchema`, the `current` state) + `src/domain/models/app/pages/components/component-types/modules/core.ts` (`classes`)
> **E2E Specs**: `specs/design/component-classes.spec.ts`

---

## Overview

`props.className` reaches a component's root and nothing else. Restyling an inner element of ONE instance — the links of a sidebar, the title of each list row, the chips of a table column, the paragraphs of a markdown text — could only be written as an arbitrary descendant selector on the root: `[&_a[aria-current=page]]:bg-primary-subtle`. Those selectors are keyed on markup the engine is free to change, and the first one to break does so silently.

`classes` names the part instead of the markup. It is the per-instance layer of `design.components.<type>` and takes the same shape — `parts`, `variants`, `states`, `replace` — keyed by the same part names, layered `recipe < design.components < classes < props.className < floor`. The state vocabulary gains `current`, the entry the engine marks `aria-current="page"`.

### Part vocabulary this story fixes

| Type                                                  | Parts                                                                                                                                                            |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sidebar`                                             | `nav`, `link`, `groupLabel`, `badge` (`states.current` on `link`)                                                                                                |
| `list`                                                | `item`, `title`, `subtitle`, `meta`                                                                                                                              |
| `table`                                               | `caption`, `chip` (plus the shell parts `design.components.table` already names)                                                                                 |
| `kpi`                                                 | `value`                                                                                                                                                          |
| `calendar`                                            | `event`, `day`, `dayNumber`, `columnHeader`, `toolbar`                                                                                                           |
| `gallery`                                             | `card`, `title`, `excerpt`, `meta`, `chip`                                                                                                                       |
| `form`                                                | `title`, `description`                                                                                                                                           |
| prose (a markdown `text`, a rich-text `record-field`) | `heading1`, `heading2`, `heading3`, `lead`, `paragraph`, `listItem`, `link`, `inlineCode`, `codeFrame`, `codeCaption`, `codeBlock`, `codeCopy`, `quote`, `image` |

### Competitive context

Slot-keyed class maps are the established answer to the same problem in component libraries: MUI's `classes` and `slotProps`, Mantine's `classNames`, HeroUI's `classNames`, and Tailwind Typography's element modifiers (`prose-a:`, `prose-h2:`) for rendered prose. All of them name the part rather than the selector, for the reason given above.

---

## US-DESIGN-COMPONENT-CLASSES: Style one component by part

**As a** developer,
**I want to** give classes to the named parts of one component — and to its current entry — without writing a descendant selector,
**so that** my restyle survives a change to the markup Sovrium draws and reads as what it means.

### Configuration

```yaml
- type: sidebar
  classes:
    parts:
      link: h-8 rounded-md px-2.5 text-muted-foreground
      groupLabel: font-mono uppercase tracking-wider
    states:
      current: { link: bg-primary-subtle font-medium text-primary-subtle-foreground }
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                            | Status |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-COMPONENT-CLASSES-001        | A sidebar's `link` part takes its classes on every entry, and `states.current` styles only the entry pointing at the page being read | ✅     |
| APP-COMPONENT-CLASSES-002        | A sidebar's `groupLabel` and `badge` parts take their classes                                                                        | ✅     |
| APP-COMPONENT-CLASSES-003        | An instance's `classes` win over `design.components` for its type, and other instances of the type keep the app-wide look            | ✅     |
| APP-COMPONENT-CLASSES-004        | A list's `item`, `title`, `subtitle` and `meta` parts take their classes                                                             | ✅     |
| APP-COMPONENT-CLASSES-005        | A table's `caption` and `chip` parts and a KPI's `value` part take their classes                                                     | ✅     |
| APP-COMPONENT-CLASSES-006        | A markdown text's prose parts (`paragraph`, `inlineCode`, `link`) take their classes                                                 | ✅     |
| APP-COMPONENT-CLASSES-007        | A state class list that repeats its own prefix is refused at boot, and the message names the class                                   | ✅     |
| APP-COMPONENT-CLASSES-REGRESSION | One sidebar, list, table, KPI and markdown text are restyled by part, and a doubled state prefix is refused                          | ✅     |

### Implementation Notes

- The classes must reach the stylesheet: the CSS candidate harvest reads `className` keys only, so `classes` (on every component node and on `markdown.classes`) goes through the same harvest `design.components` has, `current` entries prefixed with its variant.
- The parts inside a form, a code block, a written table, a language switcher, a rich-text field, a list shell, a gallery and a calendar are specified in `US-DESIGN-COMPONENT-CLASSES-CONTENT-PARTS` ([component-classes-content-parts.md](component-classes-content-parts.md), DEC-306). See DEC-290 for the decision this story rests on.

### Template example

```yaml
components:
  - name: workspace-nav
    type: sidebar
    classes:
      parts:
        link: h-8 rounded-md px-2.5 text-muted-foreground
      states:
        current: { link: bg-primary-subtle font-medium }
    groups:
      - label: Workspace
        items: [{ label: Pipeline, href: / }]
```

### Implementation References

- **Schema**: `src/domain/models/app/component-style.ts` (`ComponentClassesSchema`, `COMPONENT_STATE_VARIANTS.current`), `src/domain/models/app/pages/components/component-types/modules/core.ts` (`classes`), `src/domain/models/app/components/classes.ts` (templates)
- **Resolver**: `src/presentation/design/resolve-component-classes.ts` takes the instance layer as `author` per part; each renderer listed in the part table resolves its parts through it
- **CSS harvest**: `designComponentClassCandidates` in `src/domain/models/app/design/components.ts`
