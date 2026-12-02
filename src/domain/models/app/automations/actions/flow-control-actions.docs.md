# Flow Control Actions

> Changing the shape of a workflow rather than its data: condition groups, branching, iteration, and halting a run early.

Flow steps branch, loop, jump back and stop. Branches, filters and jumps test a **condition group**: comparisons joined by `and` or `or`.

```yaml
condition:
  logic: and
  conditions:
    - { field: '{{trigger.data.record.status}}', operator: equals, value: paid }
    - { field: '{{trigger.data.record.amount}}', operator: greaterThan, value: 100 }
```

## Condition groups

The operators are `equals`, `notEquals`, `contains`, `notContains`, `startsWith`, `endsWith`, `greaterThan`, `greaterThanOrEqual`, `lessThan`, `lessThanOrEqual`, `isEmpty`, `isNotEmpty`, `isNull`, `isNotNull`, `matches`, `in` and `notIn`.

```yaml
- { field: '{{trigger.data.status}}', operator: in, value: [active, past-due] }
- { field: '{{dueTasks.records}}', operator: isNotEmpty } # test the list, never {{dueTasks.result}}
```

<!-- sovrium:options ConditionGroupSchema -->

:::details When a condition is refused or never holds

- Groups do not nest. Write `(A and B) or C` as two branches.
- `value` is a scalar, except for `in` and `notIn`. A list on another operator, or an object, is refused at load.
- Empty means missing, null, `''`, `[]` or `{}`. `0`, `false` and `' '` are values. `{{<step>.result}}` is never empty: test `{{<step>.records}}`.
- A missing or null value is in no list and outside none, so neither `in` nor `notIn` keeps it.
- `matches` takes at most 256 characters: literals, classes, `\d \w \s`, `.`, anchors, groups, alternation and quantifiers. A back-reference, look-around or Unicode property written in the config stops it from loading. One rendered at run time fails the step it guards, and a record trigger whose condition cannot be judged does not start.

:::

## Path: branching

`path/branch` routes the run into named branches, each with a condition and its own actions. A branch with no `condition` always matches: put it last as the fallback.

```yaml
- name: route
  type: path
  operator: branch
  props:
    mode: first-match # or all-matching
    paths:
      - name: vip
        condition:
          conditions: [{ field: '{{trigger.data.record.tier}}', operator: equals, value: vip }]
        actions:
          - name: vipEmail
            type: email
            operator: send
            props: { to: '{{trigger.data.record.email}}', subject: 'VIP welcome', body: 'Thanks!' }
      - name: standard
        actions:
          - name: stdEmail
            type: email
            operator: send
            props: { to: '{{trigger.data.record.email}}', subject: 'Welcome', body: 'Hi!' }
```

Step names are unique in an automation, so any later step reads `{{vipEmail.<key>}}`. `actions: []` means "do nothing in this case".

<!-- sovrium:options PathBranchActionSchema -->

:::details How branches surprise

- `paths` needs at least two branches; one is refused at load. Use a filter instead.
- Every branch's `condition` is judged before any branch runs, so it reads only steps before the path.
- A failing action ends its branch and fails the step, unless it has `continueOnError: true`.
- A `flow/stop` or a stopping filter in a branch ends the whole run.

:::

## Loop: iteration

`loop/each` runs its actions once per item. The item is at `{{loop.item}}`, its position at `{{loop.index}}`. A bare `{{item.*}}` does not resolve.

```yaml
- name: notifyEach
  type: loop
  operator: each
  props:
    items: '{{fetchSubscribers.result}}'
    maxIterations: 5000 # 1000 by default, 10000 at most
    continueOnItemError: true # a failed item is counted, the loop goes on
    actions:
      - name: send
        type: email
        operator: send
        props: { to: '{{loop.item.email}}', subject: 'Update', body: 'Hi {{loop.item.name}}' }
```

`maxIterations` cuts silently: a loop over 1,800 rows processes the first 1,000 and reports success. Raise it, or page the source.

<!-- sovrium:options LoopEachActionSchema -->

:::details What a failed item does

- Without `continueOnItemError`, the first failed item aborts the loop.
- With it, the item counts in `failed`, its `results` entry holds an `error`, and the run ends `completed-with-errors`.
- A nested action with `continueOnError: true` does not fail its item.
- A `flow/stop` reached for one item ends the run.

:::

### Loops inside loops

`{{loop.item}}` is always the innermost loop. Any surrounding loop reads by its name, at `{{loops.<name>.item}}` and `{{loops.<name>.index}}`, so no step may be named `loop` or `loops`.

```yaml
- name: eachCompany
  type: loop
  operator: each
  props:
    items: '{{trigger.data.companies}}'
    actions:
      - name: eachTag
        type: loop
        operator: each
        props:
          items: '{{loop.item.tags}}'
          actions:
            - name: writeTag
              type: record
              operator: create
              props:
                table: company_tags
                data:
                  company: '{{loops.eachCompany.item.name}}'
                  tag: '{{loop.item}}'
                  position: '{{loops.eachCompany.index}}.{{loop.index}}'
```

## Repeating: `loop/repeat`

`loop/repeat` runs its actions `times` times (0 to 10000), with no list. `{{loop.item}}` counts from 1, `{{loop.index}}` from 0, and `{{<step>.count}}` reads how many ran.

```yaml
- name: pollThreeTimes
  type: loop
  operator: repeat
  props:
    times: '{{trigger.data.attempts}}'
    maxTimes: 20 # bound for a templated count; 100 by default
    actions:
      - { name: ping, type: http, operator: get, props: { url: 'https://status.example.com' } }
```

<!-- sovrium:options LoopRepeatActionSchema -->

:::details Limits of loops and runs

- A rendered `times` that is text, negative, a fraction or above `maxTimes` fails the step before any repetition.
- The run history keeps the nested steps of the first 100 iterations; `iterationsRecorded` says how many. The output stays whole.
- One run executes at most `SOVRIUM_AUTOMATION_MAX_RUN_STEPS` steps (100000), counting every nested step, jump and `context.actions` call. Past it, the run fails, naming the variable.
- A loop's results that pass `SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES` fail the loop.

:::

## Jumping back: `flow/goto`

`flow/goto` sends the run back to an earlier step while a condition holds: check again until something is ready. Every step from the target on runs again.

```yaml
- name: checkAgain
  type: flow
  operator: goto
  props:
    step: askCarrier
    maxJumps: 20 # 10 by default, 1000 at most
    condition:
      conditions:
        - { field: '{{askCarrier.response.body.status}}', operator: notEquals, value: ready }
```

<!-- sovrium:options FlowGotoActionSchema -->

:::details When a jump is refused or fails

- A jump forward, to itself, to an unknown step or into another loop or branch is refused at validation.
- A condition still holding once `maxJumps` is spent fails the run, naming the jump and the bound.

:::

## Flow: stopping early

`flow/stop` ends the run where it sits, at any depth. A synchronous caller gets the stop's status, message and output, unless a `webhook/response` already answered.

```yaml
- name: bail
  type: flow
  operator: stop
  props: { status: success, message: 'Nothing to do', output: { processed: 0 } }
```

The default `status` is `error`: a stop without `status: success` marks the run failed and fires any failure handler. Answer `404`, then stop, to refuse an unknown record from a webhook.

<!-- sovrium:options FlowStopActionSchema -->
