# Flow Control Actions

> Changing the shape of a workflow rather than its data: condition groups, branching, iteration, and halting a run early.

Use when the person asks: "VIP customers get a different welcome email", "only when the order is paid and over 100 euros", "if the status is active or past-due".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: welcome
    trigger: { type: record, table: customers, events: [create] }
    actions:
      - name: route
        type: path
        operator: branch
        props:
          mode: first-match # or all-matching
          paths:
            - name: vip
              condition:
                logic: and # or or
                conditions:
                  - { field: '{{trigger.data.record.tier}}', operator: equals, value: vip }
                  - { field: '{{trigger.data.record.spend}}', operator: greaterThan, value: 100 }
              actions:
                - {
                    name: vipEmail,
                    type: email,
                    operator: send,
                    props:
                      {
                        to: '{{trigger.data.record.email}}',
                        subject: 'VIP welcome',
                        body: 'Thanks!',
                      },
                  }
            - name: standard # no condition: always matches, put it last
              actions:
                - {
                    name: stdEmail,
                    type: email,
                    operator: send,
                    props: { to: '{{trigger.data.record.email}}', subject: 'Welcome', body: 'Hi!' },
                  }
tables:
  - {
      name: customers,
      fields:
        [
          { id: 1, name: email, type: email },
          { id: 2, name: tier, type: single-line-text },
          { id: 3, name: spend, type: decimal },
        ],
    }
```

<!-- sovrium:options ConditionGroupSchema -->

<!-- sovrium:options PathBranchActionSchema -->

## Constraints on conditions

- Branches, filters and jumps test a condition group: comparisons joined by `logic` `and` or `or`. Groups do not nest: write `(A and B) or C` as two branches.
- Operators: `equals`, `notEquals`, `contains`, `notContains`, `startsWith`, `endsWith`, `greaterThan`, `greaterThanOrEqual`, `lessThan`, `lessThanOrEqual`, `isEmpty`, `isNotEmpty`, `isNull`, `isNotNull`, `matches`, `in` and `notIn`.
- `value` is a scalar, except for `in` and `notIn` (`value: [active, past-due]`). A list on another operator, or an object, is refused at load.
- Empty means missing, null, `''`, `[]` or `{}`. `0`, `false` and `' '` are values. `{{<step>.result}}` is never empty: test `{{dueTasks.records}}` with `isNotEmpty`.
- A missing or null value is in no list and outside none, so neither `in` nor `notIn` keeps it.
- `matches` takes at most 256 characters: literals, classes, `\d \w \s`, `.`, anchors, groups, alternation and quantifiers. A back-reference, look-around or Unicode property written in the config stops it from loading. One rendered at run time fails the step it guards, and a record trigger whose condition cannot be judged does not start.

## Constraints on branches

- `paths` needs at least two branches; one is refused at load. Use a filter instead.
- Every branch's `condition` is judged before any branch runs, so it reads only steps before the path.
- Step names are unique in an automation, so any later step reads `{{vipEmail.<key>}}`. `actions: []` means "do nothing in this case".
- A `code` step reads the run through `inputData`. A `{{…}}` in its code, below its top comment lines, is refused at load.
- A failing action ends its branch and fails the step, unless it has `continueOnError: true`. A `flow/stop` or a stopping filter in a branch ends the whole run.
- Repeating steps: **Loop Actions**. Jumping back or stopping early: **Jump Back & Stop**.

## Prove it live

Creating a `customers` record with `tier: vip` and `spend: 250` sends `VIP welcome`; the run detail shows the `vip` branch taken and `standard` skipped.
