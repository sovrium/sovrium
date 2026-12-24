# Deals board by stage

> Show records as cards in columns, one column per stage, and move a card by dragging it.

Use when the person asks: "show my deals as a board by stage", "a kanban of my tasks", "drag a job from one stage to the next".

## What it means

A board is a `kanban` component. Its columns are the `options` of a select field (`stage`); dragging a card to another column saves the new stage on the record.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
tables:
  - name: deals
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: amount, type: currency, currency: EUR }
      - {
          id: 3,
          name: stage,
          type: single-select,
          options: [Lead, Proposal, Won, Lost],
          default: Lead,
        }
      - { id: 4, name: close_on, type: date }
    permissions:
      { read: authenticated, create: authenticated, update: authenticated, delete: [admin] }
pages:
  - name: deals-board
    path: /deals/board
    access: { require: authenticated, redirectTo: /login }
    components:
      - type: kanban
        dataSource: { table: deals }
        kanbanGroupBy: { field: stage }
        drag: { enabled: true }
        card:
          children: [{ type: text, content: '$record.name' }]
          footer: [{ field: amount, format: currency }, { field: close_on, format: short-date }]
```

## Engine features

- **Selection Fields**: the `options` that become the columns.
- **Kanban Boards**: `kanbanGroupBy`, `drag` and the card.

## Prove it live

`sovrium validate` passes. Signed in, `/deals/board` shows four columns; dragging a card from Lead to Proposal and reloading keeps it in Proposal.

## When they say it's wrong

- "Fold away Won and Lost": `kanbanGroupBy: { field: stage, collapsed: [Won, Lost] }`.
- "Show it to visitors": `access: all` and `read: all`; that publishes every deal.
- "Show the owner on each card": a `user` field `owner`, then `{ field: owner, format: avatar }` in `footer`.
