# View Filters

> The conditions a view keeps rows by: `and` / `or` groups, a "Mine" view that gives each reader her own rows, relative dates, and how each operator reads values.

Use when the person asks: "a view of my own tasks", "show only what is due this week", "high or urgent priority only", "tasks with no owner yet".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: priority, type: single-select, options: [low, high, urgent] }
      - { id: 3, name: owner, type: user }
      - { id: 4, name: due_on, type: date }
    views:
      - id: mine_due_soon
        name: Mine, due this week
        filters:
          and:
            - { field: owner, operator: equals, value: $currentUser.id } # each reader's own rows
            - { field: due_on, operator: lessThanOrEqual, value: $today+7d } # resolved at each read
            - or:
                - { field: priority, operator: equals, value: high }
                - { field: priority, operator: equals, value: urgent }
```

## Constraints on reader values and dates

- A filter is one condition, or an `and` / `or` group of conditions, and groups nest.
- A `value` may name the reader, `$currentUser.id` or `$currentUser.role`, alone or in an `in` / `notIn` list. Each reader then gets her own rows; an admin is narrowed too. A visitor without an account matches no such condition.
- A `value` may be a relative date, such as `$today`, `$today+7d`, `$startOfMonth` or `$now-1h` (**Relative Dates**). It is resolved each time the view's rows are read, wherever they are read.
- A value that starts like a relative date and is not one (`$today+1m`) is refused at `sovrium validate`, `start` and `build`, naming the tokens that exist. Months are anchors: write `$startOfMonth`, or an offset in days or weeks.
- The copy of the view the database holds has no reader, so a `$currentUser` condition matches no row there. It reads a relative date against the database's own clock: in the instance's time zone on PostgreSQL, in UTC on SQLite, which has no named zones.

## Constraints on operators

- `isEmpty` and `isNotEmpty` take no `value`. Empty means NULL, an empty text, list or object. `0`, `false`, a blank space, `{"a": null}` and `[null]` are values.
- Against a checkbox, `true`, `1`, `"true"`, `"1"` and `"t"` mean ticked, and their opposites unticked. Prefer `true` and `false`.
- Against a `date` field, an instant (`2026-11-11T10:00:00Z`) reads as its day. Write the day itself where you can.
- `notIn` keeps records whose value is none of the list. A record with no value is kept by neither `in` nor `notIn`. A `null` in the list matches nothing.
- On a field holding several values (multi-select, multi-person `user`, many-to-many), `equals` and `in` keep records holding at least one of the values, `notEquals` and `notIn` those holding something and none of them.
- `contains` on a multi-person `user` field matches a whole person (`usr-ada` does not match `usr-ada-2`). On text it matches part of the text, ignoring case.
- Lookup, rollup and count `filters` read values the same way.

## Prove it live

Signed in as two different people, `GET /api/tables/tasks/views/mine_due_soon/records` answers each of them only the tasks they own that are due within seven days.

<!-- sovrium:options ViewFilterConditionSchema -->
