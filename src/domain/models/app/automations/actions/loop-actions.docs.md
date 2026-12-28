# Loop Actions

> Run steps once per item of a list, or a set number of times, with loops inside loops and the bounds that keep a run finite.

Use when the person asks: "email each subscriber", "for every company, save each of its tags", "try three times", "the loop only handled the first thousand rows".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: tag-companies
    trigger: { type: webhook, method: POST }
    actions:
      - name: eachCompany
        type: loop
        operator: each
        props:
          items: '{{trigger.data.body.companies}}'
          maxIterations: 5000 # 1000 by default, 10000 at most
          continueOnItemError: true # a failed item is counted, the loop goes on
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
                        {
                          company: '{{loops.eachCompany.item.name}}',
                          tag: '{{loop.item}}',
                          position: '{{loops.eachCompany.index}}.{{loop.index}}',
                        }
      - name: pingThreeTimes
        type: loop
        operator: repeat
        props:
          times: '{{trigger.data.body.attempts}}'
          maxTimes: 20 # bound for a templated count; 100 by default
          actions:
            - {
                name: ping,
                type: http,
                operator: get,
                props: { url: 'https://status.example.com' },
              }
tables:
  - {
      name: company_tags,
      fields:
        [
          { id: 1, name: company, type: single-line-text },
          { id: 2, name: tag, type: single-line-text },
          { id: 3, name: position, type: single-line-text },
        ],
    }
```

<!-- sovrium:options LoopEachActionSchema -->

<!-- sovrium:options LoopRepeatActionSchema -->

## Constraints on `loop/each`

- It runs its actions once per item. The item is at `{{loop.item}}`, its position at `{{loop.index}}`. A bare `{{item.*}}` does not resolve.
- `{{loop.item}}` is always the innermost loop. A surrounding loop reads by its name, at `{{loops.<name>.item}}` and `{{loops.<name>.index}}`, so no step may be named `loop` or `loops`.
- A `code` step reads its item through `inputData` (`{ email: '{{loop.item.email}}' }`), never in its code; top comment lines are not read.
- `maxIterations` cuts silently: a loop over 1,800 rows processes the first 1,000 and reports success. Raise it, or page the source.
- Without `continueOnItemError`, the first failed item aborts the loop. With it, the item counts in `failed`, its `results` entry holds an `error`, and the run ends `completed-with-errors`.
- A nested action with `continueOnError: true` does not fail its item. A `flow/stop` reached for one item ends the run.

## Constraints on `loop/repeat` and runs

- It runs its actions `times` times (0 to 10000), with no list. `{{loop.item}}` counts from 1, `{{loop.index}}` from 0, and `{{<step>.count}}` reads how many ran.
- A rendered `times` that is text, negative, a fraction or above `maxTimes` fails the step before any repetition.
- The run history keeps the nested steps of the first 100 iterations; `iterationsRecorded` says how many. The output stays whole.
- One run executes at most `SOVRIUM_AUTOMATION_MAX_RUN_STEPS` steps (100000), counting every nested step, jump and `context.actions` call. Past it, the run fails, naming the variable.
- A loop's results that pass `SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES` fail the loop.

## Prove it live

`sovrium automations test tag-companies --step eachCompany --input run.json` with `{ "trigger": { "body": { "companies": [{ "name": "Acme", "tags": ["b2b", "eu"] }] } } }` creates two `company_tags` rows, positions `0.0` and `0.1`.
