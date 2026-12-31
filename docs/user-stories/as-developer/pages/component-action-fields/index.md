# Component Action `fields` Overrides — Coverage Reference

> **Feature Area**: Pages - Per-Field Label/Placeholder Overrides Across Every Component Action
> **Schema**: `src/domain/models/app/pages/components/action.ts` (`CrudActionSchema.fields`, `AuthActionSchema.fields`)
> **E2E Specs**: `specs/pages/crud-form-native-labels.spec.ts`, `specs/pages/auth-form-native-styling.spec.ts`

---

## Overview

Every component-action context in the page system shares the **same** action schema (`ActionSchema`
— the `crud` / `auth` union members carry an optional `fields[]`). The `fields[]` array provides
per-field `label` / `placeholder` overrides for the form a given action renders (targeting a field
by its `name`). Omitting it keeps the table-schema-derived (CRUD) or built-in (auth) labels.

This is documented narrowly for the embedded `form` component in
[CRUD Form Native Labels](../crud-form-native-labels.md) and
[Auth Form Native Styling](../auth-form-native-styling.md). Those same `fields[]`
overrides apply **uniformly** wherever an action is wired — regardless of the host
component type or the named property the action sits under. This reference enumerates
every such context as a single canonical, schema-validated example so the configuration
surface for `action.fields` is fully documented.

The action-bearing contexts covered below:

| Component type    | Action-bearing property           | Resulting `fields` path                   |
| ----------------- | --------------------------------- | ----------------------------------------- |
| `button` / `form` | `action`                          | `…action.fields`                          |
| `table`           | `columns[].actions[].action`      | `…columns.actions.action.fields`          |
| `table`           | `bulkActions[].action`            | `…bulkActions.action.fields`              |
| `calendar`        | `calendarEvent.onEventClick`      | `…calendarEvent.onEventClick.fields`      |
| `calendar`        | `calendarInteraction.onDateClick` | `…calendarInteraction.onDateClick.fields` |
| `dropdown-menu`   | `menuItems[].action`              | `…menuItems.action.fields`                |
| `menubar`         | `menus[].items[].action`          | `…menus.items.action.fields`              |
| `file-upload`     | `uploadAction`                    | `…uploadAction.fields`                    |

Five properties that look action-bearing are absent from that table. `table.onRowClick`, `kanban`
`card.onClick` and `gallery` `galleryCard.onClick` accept only a `navigate` or `openSheet` action,
`list.onRowClick` those two plus `fill`, and `reorderable-list.onReorder` accepts only a `toast` —
none reaches the `crud` / `auth` union that carries `fields[]`. There is no `command` component type
and no `commandGroups` property at all.

The two examples below are identical in shape — the first roots the components in the
app-level reusable `components` array (including the nested `children` mirror inside a
`container`), the second roots them inside a page's `components` array. Both validate
against `AppSchema` (`bun run src/cli/index.ts validate`).

---

## Reusable `components` array

Each reusable component template wires an action with a `fields[]` override, and the
final `container` template repeats the same wiring inside its `children` to document the
nested mirror.

```yaml
name: action-fields-coverage
tables:
  - name: contacts
    fields:
      - { name: name, type: single-line-text, required: true }
      - { name: email, type: single-line-text }
  - name: tasks
    fields:
      - { name: title, type: single-line-text, required: true }
      - { name: status, type: single-line-text }
  - name: products
    fields:
      - { name: title, type: single-line-text, required: true }
  - name: events
    fields:
      - { name: title, type: single-line-text, required: true }
      - { name: start, type: date }
components:
  - name: open-detail-button
    type: button
    content: Save
    action:
      type: crud
      operation: create
      table: contacts
      fields:
        - { name: name, label: Full name, placeholder: Acme }
        - { name: email, label: Email }
  - name: contacts-grid
    type: table
    dataSource:
      table: contacts
    columns:
      - field: name
        label: Name
      - type: actions
        actions:
          - label: Edit
            action:
              type: crud
              operation: update
              table: contacts
              fields:
                - { name: name, label: Full name }
    bulkActions:
      - label: Update selected
        action:
          type: crud
          operation: update
          table: contacts
          fields:
            - { name: name, label: Full name }
    autoSave:
      saveMode: onBlur
  - name: tasks-board
    type: kanban
    dataSource:
      table: tasks
    card:
      onClick: { type: navigate, path: /tasks/$record.id }
    drag:
      enabled: true
  - name: schedule-calendar
    type: event-calendar
    dataSource:
      table: events
    dateField: start
    labelField: title
    calendarEvent:
      onEventClick:
        type: crud
        operation: update
        table: events
        fields:
          - { name: title, label: Event title }
    calendarInteraction:
      onDateClick:
        type: crud
        operation: create
        table: events
        fields:
          - { name: title, label: Event title }
  - name: row-actions-menu
    type: dropdown-menu
    triggerLabel: Actions
    menuItems:
      - label: Edit
        action:
          type: crud
          operation: update
          table: contacts
          fields:
            - { name: name, label: Full name }
  - name: app-menubar
    type: menubar
    menus:
      - label: Record
        items:
          - label: Edit
            action:
              type: crud
              operation: update
              table: contacts
              fields:
                - { name: name, label: Full name }
  - name: attachment-upload
    type: file-upload
    accept: image/*
    uploadAction:
      type: crud
      operation: update
      table: contacts
      fields:
        - { name: name, label: Full name }
  - name: ranked-list
    type: reorderable-list
    reorderable: true
  - name: detail-dashboard
    type: container
    element: section
    children:
      - type: button
        content: Save
        action:
          type: crud
          operation: create
          table: contacts
          fields:
            - { name: name, label: Full name }
      - type: table
        dataSource:
          table: contacts
        columns:
          - field: name
            label: Name
          - type: actions
            actions:
              - label: Edit
                action:
                  type: crud
                  operation: update
                  table: contacts
                  fields:
                    - { name: name, label: Full name }
        bulkActions:
          - label: Update selected
            action:
              type: crud
              operation: update
              table: contacts
              fields:
                - { name: name, label: Full name }
        autoSave:
          saveMode: onBlur
      - type: kanban
        dataSource:
          table: tasks
        card:
          onClick: { type: navigate, path: /tasks/$record.id }
        drag:
          enabled: true
      - type: event-calendar
        dataSource:
          table: events
        dateField: start
        labelField: title
        calendarEvent:
          onEventClick:
            type: crud
            operation: update
            table: events
            fields:
              - { name: title, label: Event title }
        calendarInteraction:
          onDateClick:
            type: crud
            operation: create
            table: events
            fields:
              - { name: title, label: Event title }
      - type: dropdown-menu
        triggerLabel: Actions
        menuItems:
          - label: Edit
            action:
              type: crud
              operation: update
              table: contacts
              fields:
                - { name: name, label: Full name }
      - type: menubar
        menus:
          - label: Record
            items:
              - label: Edit
                action:
                  type: crud
                  operation: update
                  table: contacts
                  fields:
                    - { name: name, label: Full name }
      - type: file-upload
        accept: image/*
        uploadAction:
          type: crud
          operation: update
          table: contacts
          fields:
            - { name: name, label: Full name }
      - type: reorderable-list
        reorderable: true
```

---

## Page-scoped `pages[].components` array

The same action contexts wired inside a single page's `components` array. (The page
variant does not need the `container.children` mirror — the nested-child paths are already
documented by the reusable-components example above.)

```yaml
name: page-action-fields-coverage
tables:
  - name: contacts
    fields:
      - { name: name, type: single-line-text, required: true }
      - { name: email, type: single-line-text }
  - name: tasks
    fields:
      - { name: title, type: single-line-text, required: true }
      - { name: status, type: single-line-text }
  - name: products
    fields:
      - { name: title, type: single-line-text, required: true }
  - name: events
    fields:
      - { name: title, type: single-line-text, required: true }
      - { name: start, type: date }
pages:
  - name: record-workbench
    path: /workbench
    meta:
      title: Record workbench
      description: Inline editing across every data view
    components:
      - type: button
        content: Save
        action:
          type: crud
          operation: create
          table: contacts
          fields:
            - { name: name, label: Full name, placeholder: Acme }
            - { name: email, label: Email }
      - type: table
        dataSource:
          table: contacts
        columns:
          - field: name
            label: Name
          - type: actions
            actions:
              - label: Edit
                action:
                  type: crud
                  operation: update
                  table: contacts
                  fields:
                    - { name: name, label: Full name }
        bulkActions:
          - label: Update selected
            action:
              type: crud
              operation: update
              table: contacts
              fields:
                - { name: name, label: Full name }
        autoSave:
          saveMode: onBlur
      - type: kanban
        dataSource:
          table: tasks
        card:
          onClick: { type: navigate, path: /tasks/$record.id }
        drag:
          enabled: true
      - type: event-calendar
        dataSource:
          table: events
        dateField: start
        labelField: title
        calendarEvent:
          onEventClick:
            type: crud
            operation: update
            table: events
            fields:
              - { name: title, label: Event title }
        calendarInteraction:
          onDateClick:
            type: crud
            operation: create
            table: events
            fields:
              - { name: title, label: Event title }
      - type: dropdown-menu
        triggerLabel: Actions
        menuItems:
          - label: Edit
            action:
              type: crud
              operation: update
              table: contacts
              fields:
                - { name: name, label: Full name }
      - type: menubar
        menus:
          - label: Record
            items:
              - label: Edit
                action:
                  type: crud
                  operation: update
                  table: contacts
                  fields:
                    - { name: name, label: Full name }
      - type: file-upload
        accept: image/*
        uploadAction:
          type: crud
          operation: update
          table: contacts
          fields:
            - { name: name, label: Full name }
      - type: reorderable-list
        reorderable: true
```

---

## Related User Stories

- [CRUD Form Native Labels](../crud-form-native-labels.md) — `action.fields` for the embedded `form` component.
- [Auth Form Native Styling](../auth-form-native-styling.md) — `action.fields` for the embedded auth `form` component.
- [Page Components](../page-components.md) — the full component-type catalog these actions attach to.
