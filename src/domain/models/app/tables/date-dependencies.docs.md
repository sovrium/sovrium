# Date Dependencies

> Move the records that follow a record whose end moved: a task that slips pushes the tasks waiting on it, in the same write.

Use when the person asks: "when a task slips, push the tasks after it", "a task can only start once the one before it is done", "keep my project plan in order when dates change", "move the whole schedule when one step is late".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: starts_on, type: date }
      - { id: 3, name: ends_on, type: date }
      - {
          id: 4,
          name: blocked_by,
          type: relationship,
          relatedTable: tasks,
          relationType: many-to-one,
        }
    dateDependencies:
      start: starts_on
      end: ends_on
      predecessors: blocked_by # many-to-one for one predecessor, many-to-many for several
      gap: 2 # days between the latest end and the next start
```

## Constraints on the moves

- A record may start once all its predecessors have ended. On `date` fields that is the day after the latest end, plus `gap` days: a task ending on the 10th lets the next start on the 11th, or the 13th with `gap: 2`. On `datetime` fields it is the latest end itself, plus `gap` days of 24 hours.
- A predecessor with no end does not count; a record with no start or end never moves.
- `push` (the default) moves a record only when it would start too early: it starts on its new bound and its end moves by the same amount. A record with slack stays, and nothing is pulled earlier.
- `keep-gap` moves a record by exactly as much as its bound moved, earlier or later.
- Only a write that changes a record's end moves anything; the written record itself never moves. Moves cascade down the plan, and the write and every move are saved together or not at all.
- A single update, a batch update, a form edit and an automation's record step move the followers. A create, an upsert, an import or a new link moves nothing until an end before it changes.
- The moves run with the app's authority, as a formula does, so they reach records the writer cannot read; her answer shows only her own record. Each move is an ordinary update: its rules, history, automations, webhooks and realtime notices apply.

## Constraints on refusals

- One write moves at most 1,000 records. Past that it is refused `422`: "This change would move more than 1000 dependent records; nothing was saved". Split the plan.
- A follower that refuses its move (a lock, a transition, a pending approval, a taken unique value) refuses the whole write `400`: "This change would move a dependent record that cannot be changed; nothing was saved". The message names neither the record nor the reason.
- Both refusals happen even for records the writer cannot read, so she learns a record follows hers. Keep a plan whose shape must stay hidden in a table those people do not write.
- Records that wait on each other in a loop stop where the loop began. A record naming itself as predecessor is ignored.
- Refused at load: `start` or `end` not a `date` or `datetime` field of the table, or one a `date` and the other a `datetime`; `predecessors` not a relationship from the table to itself; `gap` outside 0 to 365 days; `mode` not `push` or `keep-gap`.

## Prove it live

Move the `ends_on` of a task three days later with `PATCH /api/tables/tasks/records/<id>`: `GET /api/tables/tasks/records` then shows the task that names it in `blocked_by` starting and ending three days later too.

<!-- sovrium:options TableDateDependenciesSchema -->
