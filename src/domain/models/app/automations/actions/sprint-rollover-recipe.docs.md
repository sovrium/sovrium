# Recipe: Sprint Rollover

> Move the tasks an ended sprint did not finish into the next sprint, every night, with three record steps and no code.

A team plans in sprints: a `sprints` table with dates, and `tasks` that each belong to a sprint. Every night, this moves the unfinished tasks of each ended sprint into the next one.

```yaml
tables:
  - id: 1
    name: sprints
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: starts_on, type: date, required: true }
      - { id: 3, name: ends_on, type: date, required: true }
    permissions: { read: authenticated, create: [admin], update: [admin], delete: [admin] }
  - id: 2
    name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: status, type: single-select, options: [To do, Doing, Done], default: To do }
      - { id: 3, name: sprint, type: relationship, relatedTable: sprints }
    permissions: { read: authenticated, create: authenticated, update: authenticated }
automations:
  - name: roll-over-sprints
    trigger: { type: cron, expression: 'every day at 00:05', timezone: Europe/Paris }
    actions:
      - name: endedSprints
        type: record
        operator: list
        props:
          table: sprints
          filter: { conditions: [{ field: ends_on, operator: lessThan, value: '{{today}}' }] }
          sort: [{ field: ends_on }]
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
            - name: intoNextSprint
              type: loop
              operator: each
              props:
                items: '{{nextSprint.records}}'
                actions:
                  - name: moveUnfinished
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

A sprint has ended once its end date is before `{{today}}`, read in the operator time zone. The next sprint is the earliest starting after it and not ended itself. With no next sprint, nothing moves until one is planned, and running twice is safe.

Try it now as an admin with `POST /api/automations/roll-over-sprints/trigger`.

:::details What the recipe leaves alone

- `status` has a `default` because `notEquals` keeps no row with an empty value.
- Finished tasks stay in the sprint they were finished in, and a move changes only the sprint.
- A schedule runs as the system, so it can move tasks even when a field rule keeps members from setting a task's sprint. A member's write to that field, or a member's "run now", is answered `404`.

:::
