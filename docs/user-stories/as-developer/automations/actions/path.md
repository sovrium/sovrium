# Action Type: Path

> **Feature Area**: Automations - Path Action
> **Schema**: `src/domain/models/app/automations/actions/path/index.ts`

## US-AUTOMATIONS-ACTIONS-PATH: Path Action

**As a** developer,
**I want to** configure path actions with the `branch` operator,
**so that** automations can split into conditional branches with different action sequences per path.

### Overview

The path action enables conditional branching within an automation. Each path defines a condition and a set of actions to execute when the condition matches. The `mode` property controls evaluation: `first-match` executes only the first matching path (like if/else), while `all-matching` executes every path whose condition evaluates to true, one after another in declaration order. A path without a condition serves as the default/fallback branch.

### Configuration

```yaml
automations:
  - name: route-by-region
    trigger:
      type: webhook
    actions:
      - name: routeByRegion
        type: path
        operator: branch
        props:
          mode: first-match
          paths:
            - name: europe
              condition:
                conditions:
                  - field: '{{trigger.data.region}}'
                    operator: equals
                    value: EU
              actions:
                - name: notifyEU
                  type: email
                  operator: send
                  props:
                    to: eu-team@example.com
                    subject: New EU user
                    body: '{{trigger.data.name}} joined from EU'
            - name: default
              actions:
                - name: notifyGlobal
                  type: email
                  operator: send
                  props:
                    to: global-team@example.com
                    subject: New user
                    body: '{{trigger.data.name}} joined'
```

### Evaluation Semantics

- **`first-match`** (default) — evaluate paths in declaration order and execute the **first** whose condition is true. A path declared **without** a `condition` always matches, so it acts as the default/fallback branch; declare it last.
- **`all-matching`** — execute **every** path whose condition is true, **sequentially, in declaration order**. It is not parallel: an earlier path's actions complete before the next path starts, so a later path can rely on the effects of an earlier one.

The action reports which paths it took: `{ matched: string[], results: Record<pathName, unknown> }`, where `matched` lists the executed path names in execution order.

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                                                                                        | Status |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-PATH-BRANCH-001          | Path action branches into 2+ conditional paths                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-002          | Path action supports first-match and all-matching modes                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-003          | Path without condition serves as default/fallback branch                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-004          | An earlier step's output reads as `{{<step>.result.<key>}}` inside a branch, in its condition and in its actions, exactly as at the top level                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-005          | A template helper such as `{{now}}` resolves inside a branch action exactly as at the top level                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-2 | An approval-shaped run reads the earlier step and stamps the time from inside its branch                                                                                                                                         | [ ]    |
| APP-AUTOMATION-ACTION-PATH-BRANCH-006          | A branch tells an approval rejected by its timeout from one a person rejected, by reading `{{<step>.result.resolvedBy}}` and `{{<step>.result.resolverId}}`, while `decision` reads `rejected` for both                          | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-3 | An expense branch records a claim nobody answered apart from one finance declined                                                                                                                                                | [ ]    |
| APP-AUTOMATION-ACTION-PATH-BRANCH-007          | A branch on a record list takes its no-rows path when the list is empty and its has-rows path when it is not: `isEmpty` and `isNotEmpty` read `{{<step>.records}}`, and an empty list is empty                                   | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-4 | A reminder branches on whether its task list has rows                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-008          | A branch reads emptiness by the one rule: a value that is missing, null, empty text, an empty list or an empty object is empty; an object whose key holds null, a list holding a null, `0`, `false` and a blank space are values | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-5 | An intake branch sends a submission to its missing-data path only when the payload is empty by the one rule                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-009          | An authored `$env` reference inside a branch action resolves, while `$env` text arriving in trigger data is kept verbatim                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-010          | `{{…}}` text arriving in trigger data is stored verbatim by a branch action, never rendered a second time                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-6 | A branch resolves its authored env references and keeps caller data literal                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-7 | A branch stores caller template text as sent                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-011          | A later action of a path reads the output of an earlier action of the same path as `{{<step>.<key>}}`                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-012          | An action in a later path of an `all-matching` branch reads the output of an action that ran in an earlier path                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-013          | An action after the branch reads the output of an action that ran inside it, as `{{<step>.<key>}}`                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-014          | A `flow/stop` inside a path ends the run: no later action of the path and no action after the branch runs, and the caller receives the stop's own answer                                                                         | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-015          | A `filter/continue` that stops inside a path halts the run as it does at the top level, and the branch step is recorded as `filtered`                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-8 | An inbox files messages under the chat a nested lookup found, and a nested stop or filter ends the run                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-016          | A failing action marked `continueOnError` inside a path lets the rest of the path and the run go on; the branch step completes and the run ends `completed-with-errors`                                                          | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-017          | Inside a path nested in a path, a later action reads the output of an earlier action of the same inner path                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-018          | A path with no actions is accepted and does nothing: under `first-match` it claims the run, so no later path runs, and the branch reports it as matched                                                                          | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-019          | A branch condition with operator `in` matches a value that is one of the list, and `notIn` one that is none of it, with the list written in the config or arriving with the request                                              | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-020          | A branch condition `matches` that cannot be judged (its pattern arriving with the request past the step budget, or one the matcher does not read) fails the branch step, naming the path and the reason, and no path runs        | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-021          | A `matches` pattern the matcher reads matches, written in the config or arriving with the request, and case is matched as written                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-022          | A `matches` pattern written in the config that the matcher does not read (a back-reference, look-around, a Unicode property) stops the app from starting, with a message naming the construct                                    | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-023          | A matches pattern written in the config with a group that repeats around a repeat loads and judges as written: an amount with up to two decimals, and a number with thousands separators                                         | ✅     |
| APP-AUTOMATION-ACTION-PATH-BRANCH-024          | A matches pattern written in the config that is still refused at load says how to rewrite it                                                                                                                                     | ✅     |

### A branch sees the context the top level sees (`-004`, `-005`)

A branch's condition and its actions resolve against the same context as a top-level action — `{{<step>.<key>}}`, `{{<step>.result.<key>}}`, `{{steps.<step>.result.<key>}}` and the helpers alike. A whole-string reference to an array or object arrives as that value (`-001`).

### A branch tells a timeout from a person (`-006`)

A timeout resolved by `onTimeout: reject` and a rejection by a person both read `decision` as `rejected`. The approval step's output carries `resolvedBy` (`timeout` or `user`) and, for a person, `resolverId`; `decision` has two values, `approved` and `rejected` (DEC-219).

### Branching on a record list (`-007`)

An empty list is empty, and `{{<step>.records}}` is the value to test for "has rows". The whole step output `{{<step>.result}}` is not: it is an object with keys, and an object with keys is a value (`-008`).

### One empty rule (`-008`)

A condition reads emptiness by the rule every surface shares — the records API, page data sources, table views, collection pages and the presence flags alike: a value is empty when it is missing, null, `''`, `[]` or `{}`. Nothing else is empty: `0`, `false`, a blank space, `{"browser": null}` and `[null]` are values. See `isEmptyComparable` in `src/domain/models/app/automations/comparison-operators.ts`.

### An action inside a branch is an action of the run (`-011` to `-015`)

An action inside a path is an action of the run. Step names are unique within an automation, so `{{<step>.<key>}}` reads a nested action's output from a later action of its path, from a later path of the same branch, and from any action after the branch — exactly as for a top-level step. And whatever ends or halts a run at the top level — `flow/stop`, a `filter/continue` that stops — ends or halts it from inside a path too, at any depth. A path's own conditions are evaluated when the branch selects its paths, before any of them runs.

### A tolerated step does not end its path (`-016`)

A nested action reads its own `continueOnError` as a top-level one does — the rest of its path and the steps after the branch run, the branch step completes, the action is recorded failed with its error, and the run ends `completed-with-errors` (DEC-400).

### A path inside a path (`-017`)

A nested path fills each of its actions just before that action runs, exactly as a top-level path does (DEC-401).

### A path that does nothing (`-018`, DEC-947)

A path may hold no actions, which says "in this case, do nothing". It is evaluated like any other:
under `first-match`, a matching empty path is the one taken, so the paths after it do not run, and
the branch reports it in `matched`. There is no `noop` action; an empty list says it. A branch needs
two paths.

### Lists in a condition (`-019`, DEC-946)

`in` and `notIn` are operators of every condition, with the records API's meaning: the value is a
list, written in the config or arriving as one whole `{{template}}`, and a single value is a list of
one. A value that is missing or null is in no list and outside none, as the database reads it.

### Patterns in a condition (`-020` to `-022`, DEC-1595)

`matches` runs on the engine's own pattern matcher, in time proportional to the text, within a fixed
step budget. A pattern may use literals, classes, `\d \w \s`, `.`, anchors, groups, alternation and
quantifiers, up to 256 characters, over a text of up to 32,768 characters. A pattern written in the
config outside that subset stops the app from starting, naming the construct. A pattern that arrives
with the run, or a text too long or too costly to judge, fails the branch step, naming the path and the
reason, and no path runs: whichever branch the author meant as the safe one, a condition nobody could
judge never chooses a path.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/path/branch.ts`
- **Index**: `src/domain/models/app/automations/actions/path/index.ts`
- **Conditions**: `src/domain/models/app/automations/conditions.ts`
- **Handler**: `handlePathBranch`, registered in
  `src/application/use-cases/automations/action-handlers/index.ts`. An action type with no handler
  fails its step (`missingActionHandler`), and `registry-schema-coverage.test.ts` holds that every
  declared type has one.
