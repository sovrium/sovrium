# Kanban

Records as cards in columns, one column per value of a select field.

The `kanban` component type of the config.

## Do

- Use when the person asks: "show the tasks as a board by status", "let me drag a deal to the next stage", "put the assignee and the due date on each card", "open the ticket when I click its card".

## Don't

- Refused: a `by` that is not a choice detail; with no `by`, the first choice detail is used, and an entity without one is refused until a choice detail is added.

## Anatomy

- `kanban-column`
- `skeleton`
