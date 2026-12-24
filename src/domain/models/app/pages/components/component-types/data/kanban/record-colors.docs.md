# Colouring Records by a Field

> How a `kanban` card, an `event-calendar` event and a `timeline` item take the colour of an option of a choice field.

Use when the person asks: "make urgent tasks red on the board", "colour the bookings by type", "each priority in its own colour".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: status, type: single-select, options: [todo, done] }
      - id: 3
        name: priority
        type: single-select
        options:
          - { value: urgent, color: '#DC2626' }
          - { value: normal, color: '#2563EB' }
pages:
  - name: board
    path: /board
    components:
      - type: kanban
        dataSource: { table: tasks }
        kanbanGroupBy: { field: status }
        card:
          colorField: priority # on a board, the key lives under card
          children: [{ type: text, content: '$record.title' }]
```

## Constraints

- The key is `card.colorField` on a kanban, `colorField` on an event calendar and `props.colorField` on a timeline.
- Only `single-select`, `multi-select` and `status` fields carry option colours.
- A top-level `colorField` on a kanban is accepted and ignored. Write `card.colorField`.
- Text on a coloured card stays readable: black or white is picked to contrast with the fill.
- A value with no declared colour leaves a kanban card plain. A calendar or a timeline gives it a fixed palette hue per value.
- A `multi-select` record holding two or more options takes no colour.
- `colorField` is not validated on a kanban or a timeline: a misspelled field silently draws no colour. Check the name if colours do not appear.

## Prove it live

Open `/board`: an urgent task's card is filled red, a normal one blue, and both titles stay readable.
