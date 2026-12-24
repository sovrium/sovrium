# Jump Back & Stop

> Send a run back to an earlier step until something is ready, or end it early with a status, a message and an output.

Use when the person asks: "keep asking the carrier until the parcel is ready", "stop here when there is nothing to do", "answer 404 to an unknown order and stop".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: wait-for-carrier
    trigger: { type: webhook, method: POST }
    actions:
      - name: nothingToDo
        type: path
        operator: branch
        props:
          paths:
            - name: noParcel
              condition:
                { conditions: [{ field: '{{trigger.data.body.parcel}}', operator: isEmpty }] }
              actions:
                - {
                    name: bail,
                    type: flow,
                    operator: stop,
                    props: { status: success, message: 'Nothing to do', output: { processed: 0 } },
                  }
            - { name: parcel, actions: [] }
      - {
          name: askCarrier,
          type: http,
          operator: get,
          props: { url: 'https://carrier.example/api/parcels/{{trigger.data.body.parcel}}' },
        }
      - name: checkAgain
        type: flow
        operator: goto
        props:
          step: askCarrier
          maxJumps: 20 # 10 by default, 1000 at most
          condition:
            {
              conditions:
                [
                  {
                    field: '{{askCarrier.response.body.status}}',
                    operator: notEquals,
                    value: ready,
                  },
                ],
            }
```

<!-- sovrium:options FlowGotoActionSchema -->

<!-- sovrium:options FlowStopActionSchema -->

## Constraints on `flow/goto`

- It sends the run back to an earlier step while its condition holds. Every step from the target on runs again.
- A jump forward, to itself, to an unknown step or into another loop or branch is refused at validation.
- A condition still holding once `maxJumps` is spent fails the run, naming the jump and the bound.
- Each jump counts toward `SOVRIUM_AUTOMATION_MAX_RUN_STEPS`.

## Constraints on `flow/stop`

- It ends the run where it sits, at any depth: inside a branch or a loop it ends the whole run.
- A synchronous caller gets the stop's status, message and output, unless a `webhook/response` already answered.
- The default `status` is `error`: a stop without `status: success` marks the run failed and fires any failure handler.
- To refuse an unknown record from a webhook, answer `404` with a `webhook/response`, then stop.
- The property is `output`; `automation/return` hands `data` back to a calling automation instead.

## Prove it live

`sovrium automations test wait-for-carrier --input run.json` with `{ "trigger": { "body": {} } }` ends `completed` in the `noParcel` branch, and `askCarrier` never runs.
