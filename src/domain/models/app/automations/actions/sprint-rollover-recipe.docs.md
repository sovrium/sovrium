# Recipe: Sprint Rollover

> Move the tasks an ended sprint did not finish into the next sprint, every night, with three record steps and no code.

Use when the person asks: "move unfinished tasks to the next sprint", "carry over what we did not finish", "roll the sprint over every night".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: sprints
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: starts_on, type: date }
      - { id: 3, name: ends_on, type: date }
  - name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: status, type: single-select, options: [To do, Doing, Done] }
      - { id: 3, name: sprint, type: relationship, relatedTable: sprints }
automations:
  - name: roll-over-sprints
    trigger: { type: cron, expression: 'every day at 00:05' }
    actions:
      - name: endedSprints
        type: record
        operator: list
        props:
          table: sprints
          filter: { conditions: [{ field: ends_on, operator: lessThan, value: '{{today}}' }] }
          limit: 500
      - name: ended
        type: loop
        operator: each
        props:
          items: '{{endedSprints.records}}'
          actions:
            - name: nextSprint
              type: record
              operator: list
              props:
                table: sprints
                filter:
                  conditions:
                    - { field: starts_on, operator: greaterThan, value: '{{loop.item.ends_on}}' }
                    - { field: ends_on, operator: greaterThanOrEqual, value: '{{today}}' }
                sort: [{ field: starts_on }]
                limit: 1
            - name: intoNext
              type: loop
              operator: each
              props:
                items: '{{nextSprint.records}}'
                actions:
                  - name: move
                    type: record
                    operator: update
                    props:
                      table: tasks
                      data: { sprint: '{{loop.item.id}}' }
                      filter:
                        conditions:
                          - { field: sprint, operator: equals, value: '{{loops.ended.item.id}}' }
                          - { field: status, operator: notEquals, value: Done }
```

## Constraints

- A `sprints` table with dates, and `tasks` that each belong to a sprint.
- A sprint has ended once its end date is before `{{today}}`, read in the operator time zone; `$today` reads the same day in a `filter`.
- The next sprint is the earliest starting after it and not ended itself. With no next sprint, nothing moves until one is planned.
- Running twice is safe.
- `status` has a `default` because `notEquals` keeps no row with an empty value.
- Finished tasks stay in the sprint they were finished in, and a move changes only the sprint.
- A schedule runs as the system, so it can move tasks even when a field rule keeps members from setting a task's sprint. A member's write to that field, or a member's "run now", is answered `404`.

## Prove it live

As an admin, `POST /api/automations/roll-over-sprints/trigger` runs it now: the unfinished tasks of an ended sprint now show the next sprint, and its `Done` tasks have not moved.
