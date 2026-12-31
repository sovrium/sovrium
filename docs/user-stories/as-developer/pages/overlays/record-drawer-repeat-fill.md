# Record Drawer — What a Repeat Copy Fills Outside Its Text

> **Feature Area**: Pages - Overlay Components (the record drawer's `children` slot, `container.repeat`)
> **Schema**: `src/domain/models/app/pages/components/component-types/overlays/drawer.ts`
> **E2E Specs**: `specs/pages/overlays/record-drawer-repeat-fill.spec.ts`

---

## Overview

A `repeat` container in a sheet's children draws its children once per element of an array the opened record carries. Each copy is built in the browser, once the record arrives, and a `$record.<key>` in a copy reads that element. In text and in a `data-*` attribute the value is written as a value (US-PAGES-OVERLAYS-009, `APP-PAGES-RECORD-DRAWER-REPEAT-007`). Two kinds of attribute a copy carries are more than a value, and this story holds each to what it is:

- a **click destination** (`interactions.click.navigate`, `interactions.click.openUrl`) is an address, so a value filled into it follows the rule every address a record value opens follows;
- an **island's props** are a structured value, so each prop is filled on its own and a value never becomes part of another prop, or markup.

---

## US-PAGES-OVERLAYS-RECORD-DRAWER-REPEAT-FILL: A repeat copy fills an address as an address and an island prop as a value

**As a** developer,
**I want to** put a button with a click destination, or an island such as a tooltip, inside a `repeat` copy and fill it from the element,
**so that** each step of a run can link to its own page and show its own hint, whatever the element holds.

### Configuration

```yaml
pages:
  - name: board
    path: /board
    components:
      - type: sheet
        id: run-detail
        dataSource: { table: runs }
        canEdit: false
        children:
          - type: container
            element: section
            props: { aria-label: Steps }
            repeat: { record: steps }
            children:
              - { type: text, element: h3, content: $record.name }
              - type: button
                interactions: { click: { navigate: $record.link } }
                children: ['Open $record.name']
              - type: tooltip
                props: { tooltipContent: $record.hint }
                children: [{ type: text, element: span, content: 'Note $record.label' }]
```

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                                                                                                                                          | Status |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-RECORD-DRAWER-REPEAT-013             | Inside a copy, a click destination (`click.navigate`, `click.openUrl`) filled from the element is written only when the address rule accepts it (a page of this app, a stored file, a web address); any other value (`about:blank#step`) leaves it empty, and a press goes nowhere | ✅     |
| APP-PAGES-RECORD-DRAWER-REPEAT-014             | Inside a copy, an island prop is filled as a value: a value holding double quotes stays one string and adds no other prop, and a value filled into a prop the island draws as markup (a tooltip's authored trigger) is shown as text, never as markup                              | ✅     |
| APP-PAGES-RECORD-DRAWER-REPEAT-FILL-REGRESSION | A reader opens a run whose steps hold a page address, an address on no web scheme, quoted texts and a markup-like label, and each lands as what it is                                                                                                                              | ✅     |

### Implementation Notes

- **One address rule.** A value that holds a whole click destination (`navigate: $record.link`) is judged as every record value that holds an address is judged: a page of this app is followed in place, a stored file is followed, a web address on another site opens apart from the app, and anything else is no destination. A value inside an address the config writes (`navigate: /steps/$record.slug`) is one value. A refused destination is written empty, so a press does nothing.
- **Every address attribute, not two.** The attributes a page script follows as an address are named in one place; a copy fills each of them through the rule above, and every other `data-*` attribute as a plain value.
- **Props per value.** An island's props are read, each string filled on its own, and written back, so a quote or a brace in a value stays inside that value.
- **Markup props.** A prop the island draws as markup (`childrenHtml`, `triggerHtml`, `footerHtml`: author markup the server drew) takes a filled value as text inside that markup: the author wrote the markup, the element supplies words.
- **The click handler holds the destination too.** Whatever filled it, the page's click handler follows only a path on this site, a reference within the page, a web address, or a `mailto:` or `tel:` address the config writes (US-PAGES-INTERACTIVITY-INTERACTIONS-001, `APP-PAGES-INTERACTION-CLICK-018`).

### Implementation References

- **Decision**: DEC-1660 (eighth review) and DEC-148 (amendment) in `docs/user-stories/decisions.md`; the address rule is DEC-1682
- **Copy builder**: `src/presentation/islands/overlays/record-drawer-repeat.ts`
- **Address rule**: `src/domain/kernel/url/record-destination.ts`
- **Click handler**: `src/presentation/render/page/page-body-scripts.tsx`
