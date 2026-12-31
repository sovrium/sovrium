# Action Type: Loop

> **Feature Area**: Automations - Loop Action
> **Schema**: `src/domain/models/app/automations/actions/loop/index.ts`

## US-AUTOMATIONS-ACTIONS-LOOP: Loop Action

**As a** developer,
**I want to** configure loop actions with the `each` and `repeat` operators,
**so that** automations can iterate over arrays, or run a set number of times, and execute nested actions on each pass.

### Overview

The loop action iterates over an array (typically from a previous step's output) and executes a set of nested actions for each item. Inside the loop, `{{loop.item}}` provides access to the current item and `{{loop.index}}` provides the current iteration index. A `maxIterations` safety limit prevents runaway loops.

### Configuration

```yaml
automations:
  - name: notify-all-admins
    trigger:
      type: webhook
    actions:
      - name: fetchAdmins
        type: http
        operator: request
        props:
          url: https://api.example.com/admins
          method: GET

      - name: notifyAdmins
        type: loop
        operator: each
        props:
          items: '{{fetchAdmins.response.body.admins}}'
          maxIterations: 100
          actions:
            - name: sendAdminNotif
              type: email
              operator: send
              props:
                to: '{{loop.item.email}}'
                subject: New user notification
                body: '{{trigger.data.name}} has been created'
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                                                  | Status |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-LOOP-EACH-001          | Loop action iterates over array with {{loop.item}} access                                                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-LOOP-EACH-002          | Loop action respects maxIterations safety limit                                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-LOOP-EACH-003          | continueOnItemError keeps the loop going past an item whose nested action fails                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-LOOP-EACH-004          | Without continueOnItemError a failed item stops the loop and halts the run                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-LOOP-EACH-005          | An authored `$env` reference inside a nested action resolves, while `$env` text arriving in a loop item is kept verbatim                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-LOOP-EACH-006          | `{{…}}` text arriving in a loop item is stored verbatim, never rendered as a template in the nested action                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-LOOP-EACH-007          | A nested action reads the output of an earlier nested action of the same item as `{{<step>.<key>}}`: that item's output, not another item's                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-LOOP-EACH-REGRESSION-5 | A call-notes import files each note under the contact its own item found                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-LOOP-EACH-008          | A loop inside a branch path runs its record writes for every item, as the same loop does at the top level                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-LOOP-EACH-009          | An item tolerated by `continueOnItemError` is still reported in the run, with its position and the reason it failed                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-LOOP-EACH-010          | A failing nested action marked `continueOnError` lets the rest of its item run; the item is not failed and the run ends `completed-with-errors`                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-LOOP-EACH-011          | Inside a loop nested in a loop, `{{loop.item}}` is the inner item                                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-LOOP-EACH-012          | Inside a nested loop, an enclosing loop's item and position read as `{{loops.<loop name>.item}}` and `{{loops.<loop name>.index}}`                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-LOOP-EACH-013          | Inside a path nested in a loop, a later action of the path reads an earlier action of the same path, and the loop item                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-LOOP-EACH-014          | Three loops deep, the innermost action reads both enclosing loops by name and its own item as `{{loop.item}}`                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-LOOP-EACH-015          | A run whose loop skipped an item under `continueOnItemError` ends `completed-with-errors`; with no skipped item it ends `completed`                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-LOOP-REPEAT-001        | A `loop/repeat` runs its actions the number of times `times` renders to, reading the repetition number from 1 as `{{loop.item}}` and its position from 0 as `{{loop.index}}`                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-LOOP-REPEAT-002        | A `times` rendering to zero runs nothing and the run completes; one rendering to text, a negative or a fraction fails the step before any repetition runs, naming the step and the value                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-LOOP-REPEAT-003        | A repetition reads the outputs of the earlier actions of the same repetition, and the step after the repeat reads the loop's output as its count of repetitions                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-LOOP-REPEAT-004        | A run that reaches `SOVRIUM_AUTOMATION_MAX_RUN_STEPS` step executions, counted at every depth, fails before the next execution, naming the ceiling, the variable and the step it stopped at, and the steps after it never run                                              | ✅     |
| APP-AUTOMATION-ACTION-LOOP-REPEAT-005        | A `times` rendered from a template above `maxTimes`, 100 unless the step raises it, fails the step before any repetition runs, naming the step, the value and `maxTimes`; a written `times` needs no `maxTimes` and refuses one at validation                              | ✅     |
| APP-AUTOMATION-ACTION-LOOP-REPEAT-006        | A loop step records the nested steps of its first 100 iterations only, while every iteration runs and counts in its output, which then reads `iterationsRecorded: 100`                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-LOOP-REPEAT-007        | A code step that catches every refused `context.actions` call still fails its run on `SOVRIUM_AUTOMATION_MAX_RUN_STEPS`, naming the variable, even as the run's last step, and the calls past the ceiling never run                                                        | ✅     |
| APP-AUTOMATION-ACTION-LOOP-REPEAT-008        | A step whose output passes `SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES` fails, naming the step, the bound and the variable, keeps none of that output, and the steps after it never run                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-LOOP-REPEAT-009        | A loop whose accumulated output passes `SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES` fails at the iteration that passes it, before any further iteration runs, so its results cannot grow past the bound in memory or in its stored row                                       | ✅     |
| APP-AUTOMATION-ACTION-LOOP-REPEAT-010        | A loop keeps the nested detail of its first 100 iterations or until that detail reaches `SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES`, whichever comes first, its output saying how many through `iterationsRecorded`, while every iteration still runs and the run completes | ✅     |

### Per-item error handling

`props.continueOnItemError` follows the same rule as the `record/batch*`
operators, declared with byte-identical wording: "Continue processing remaining
items if one fails (default: false)". Omitted or `false`, the loop stops at the
first item whose nested actions fail and the run is marked failed. `true`
attempts every item and lets the run complete.

### A loop inside a path (`-008`)

A loop is an action like any other, so it runs wherever an action may sit. A loop inside a path runs every item's actions exactly as it does at the top level, reading `{{loop.item.*}}` and the trigger alike (DEC-346).

### A tolerated item is reported, not hidden (`-009`, `-015`)

`continueOnItemError: true` keeps the run going past a bad item; it does not make the item disappear. The loop step's output counts it in `failed` and holds, in that item's position of `results`, an `error` that says what refused it — a column name and the reason, not "Failed to create record in windows". The common cause is a template that renders nothing (an item missing a key) written to a typed column such as a datetime: the item fails, and the run must say which and why (DEC-346). And the run itself does not read « completed » when its loop skipped an item: it ends `completed-with-errors`, as a run with a tolerated failed step does; a run whose items all succeeded stays `completed` (DEC-400 point 4).

### Reading a sibling's output within an item (`-007`)

Within one item, a nested action reads the earlier nested actions of that item by name, exactly as a top-level action reads earlier steps; each item reads its own outputs, never a previous item's.

### A tolerated nested step does not end its item (`-010`)

A nested action reads its own `continueOnError` as a top-level one does — the rest of its item runs, the item is not a failed item, the action is recorded failed with its error, and the run ends `completed-with-errors` (DEC-400).

### Loops inside loops, paths inside loops (`-011` to `-014`)

A nested loop or path fills its own body when it runs, each action just before that action; `{{loop.*}}` is always the innermost loop; and any enclosing loop is reachable by its step name as `{{loops.<loop name>.*}}` (DEC-401). The name reaches every enclosing loop at any depth (`-014`), and a step may not itself be named `loop` or `loops`, which `validate` refuses (`APP-AUTOMATION-DEFINITION-016`).

### Repeat a set number of times (`REPEAT-001` … `-003`)

Make's Repeater runs its modules a set number of times rather than once per entry of a list: print three copies of a label, open one ticket per seat booked, send a reminder each of the next five days. `loop/repeat` takes `times`, a whole number from 0 to 10000 written in the config, or a template that renders to one (`{{trigger.data.body.copies}}`), and the `actions` to run each time. Inside, `{{loop.item}}` is the repetition number counted from 1 and `{{loop.index}}` its position counted from 0, so a body written for `loop/each` reads the same names; a repetition reads its own earlier actions by name, as an item of `loop/each` does. A count rendering to zero runs nothing. A count rendering to anything else that is not a whole number in range fails the step before the first repetition, so a mistyped count never runs a partial batch. The step's output is `{ count }`, the number of repetitions run. Decision: DEC-1367.

### Bounds on one run's work (`REPEAT-004` … `-010`)

A count a webhook sends, repetitions nested in repetitions and a long list are all bounded. These bounds keep a run finite and its history readable (DEC-1379):

- **One run executes at most `SOVRIUM_AUTOMATION_MAX_RUN_STEPS` steps**, 100000 unless the host sets it (from 10 to 10000000). Every execution counts, at every depth: a top-level step, the loop or branch step itself, each action its body runs, each pass a `flow/goto` causes. The execution that would pass the ceiling does not run: the run fails, naming the ceiling, the variable and the step it stopped at, and nothing after it runs. A resumed run counts what it ran before its pause; an automation started through `automation/call` is a run with its own count.
- **A templated `times` is held to `maxTimes`**, 100 unless the step raises it (at most 10000). A count rendered from a webhook is chosen by whoever calls it, so it gets a bound well below what a written count may say; above it the step fails before any repetition, naming the value and `maxTimes`. A written `times` is its own bound and refuses `maxTimes` at validation. `loop/each` keeps `maxIterations`: there the list fixes the length, and the cap cuts it as documented.
- **A loop step records the nested steps of its first 100 iterations, or of as many as fit within `SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES`, whichever is fewer** (`REPEAT-006`, `-010`), `loop/each` and `loop/repeat` alike. The recorded detail is measured as it grows, as the results are; the iteration whose detail would take it past the bound is not recorded, nor any after it. Every iteration still runs and counts in the output (`count`, `iterations` and `results` stay whole, since later steps read them), and when any was left unrecorded the output also reads `iterationsRecorded`, the number kept. The loop does not fail for it: a loop whose results are small runs to the end however large what its inner steps returned, so the history keeps one bounded page of detail per loop instead of growing with every pass.
- **A script cannot outrun the ceiling** (`REPEAT-007`). Each `context.actions` call a code step or an AI agent makes is an execution like any other. Once one is refused, every later one is refused too, and the step that made them fails on the ceiling when it returns, even when it caught the refusals and returned normally, so the run fails as it would have had the refused call been a step of its own.
- **One step keeps at most `SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES` of output** (`REPEAT-008`, `-009`), 32 MiB unless the host sets it (from 65536 to 268435456 bytes), measured as the step's output written out as JSON. A step whose output passes it fails, naming the step, the bound and the variable, and keeps none of that output; `continueOnError` applies to it as to any failed step. A loop is measured as its results grow: the iteration whose output takes the loop's results past the bound fails the loop step, and no further iteration runs, so the results never exceed the bound in memory before they are stored.

```yaml
- name: printLabels
  type: loop
  operator: repeat
  props:
    times: '{{trigger.data.body.copies}}'
    maxTimes: 500 # an order may ask for up to 500 labels
    actions:
      - name: printLabel
        type: record
        operator: create
        props: { table: labels, data: { copy: '{{loop.item}}' } }
```

```yaml
automations:
  - name: print-parcel-labels
    trigger:
      type: webhook
      method: POST
    actions:
      - name: printLabels
        type: loop
        operator: repeat
        props:
          times: '{{trigger.data.body.copies}}'
          actions:
            - name: printLabel
              type: record
              operator: create
              props:
                table: labels
                data:
                  parcel: '{{trigger.data.body.parcel}}'
                  copy: '{{loop.item}}'
```

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/loop/each.ts`, `src/domain/models/app/automations/actions/loop/repeat.ts`
- **E2E Spec**: `specs/automations/actions/loop.spec.ts`
- **Runtime**: the `loop/each` handler in `src/application/use-cases/automations/action-handlers/` runs a body per item with `{{loop.*}}` bound; a repeat is the same walk over the repetition numbers, after `times` is rendered and checked
- **Index**: `src/domain/models/app/automations/actions/loop/index.ts`
