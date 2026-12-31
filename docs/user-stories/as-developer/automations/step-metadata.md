# US-AUTOMATIONS-STEP-METADATA: Read how long a step took and how it ended

> **Feature Area**: Automations — templating between steps
> **Builds on**: [US-AUTOMATIONS-ACTIONS-HTTP-REQUEST-OPTIONS](./actions/http/request-options.md) — the `http/*` failure output (`error.code`) is specified there
> **Schemas**:
>
> - API — `src/domain/models/api/automations/automations.ts` (`stepResultSchema.durationMs`)
> - Template context — no schema: the values a template reads under `steps.<name>` are built by the run loop (`src/application/use-cases/automations/run/step-executor.ts`, `src/application/use-cases/automations/action-handlers/run-context-resolution.ts`)
>
> **E2E Specs**: `specs/automations/step-metadata.spec.ts`
> **Status**: `[x]` Complete — `APP-AUTOMATION-STEP-METADATA-001`…`-006` and `-REGRESSION` pass.

---

## Overview

A later step reads an earlier one through `{{steps.<name>.…}}`. Beside the output the action produced, it finds three things the run knows:

- **How long the step took.** The runs API publishes the same `durationMs` on every recorded step, so measuring the latency of a call takes no extra step.
- **Whether the step failed.** A step marked `continueOnError: true` lets the run go on past its failure, and a later step can tell that it failed even when the action put nothing in its output.
- **Why it failed.** The error text the run history records.

The motivating case is an uptime monitor: a cron loops over a list of URLs, `http/get`s each one with `continueOnError: true`, and records a check row with the latency, the HTTP status, and — when the target timed out, did not resolve or refused the connection — the kind of failure.

### What a later step reads

Every named step that ran exposes, beside its output:

| Key                          | Value                                                                                                                                                                             |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `steps.<name>.durationMs`    | Whole milliseconds from the moment the step's action started to the moment it settled, every retry attempt and every wait between attempts included                               |
| `steps.<name>.status`        | `completed`, or `failed` for a step whose failure `continueOnError` let the run go past — the same words the run history uses for that step                                       |
| `steps.<name>.error.message` | Present when the step failed: the error text the run history records for it                                                                                                       |
| `steps.<name>.error.code`    | Present when an `http/*` step failed on the request itself: `timeout`, `dns`, `connection`, `tls`, `http` or `blocked` (see [request options](./actions/http/request-options.md)) |

The same values are readable inside a `loop/each` body and a `path/branch` path, by the steps that follow in that iteration or path. The run history records the same `durationMs` on each top-level step it lists.

### Design decisions

**Metadata beside the output, never over it.** An action's own output keys win: a `code` step that returns `{ status: 'shipped' }` still reads `shipped` at `{{steps.ship.status}}`, and an `ai/*` step's structured `error` envelope is left as it is. The cost is that an action which already names one of these keys keeps its own meaning for it. No shipped action names `durationMs`.

**Whole step, not one attempt.** `durationMs` covers every attempt of a step with a retry policy, waits included: it is what the step cost the run, and it is the one figure the run history can show for a step. A monitor that wants the latency of one request declares no retry on that step — which is also the only honest way to measure one.

**`error.code`, not a new word.** The `ai/*` actions put a structured `error` with `code` and `message` on their output; the `http/*` failure output uses the same two keys, so one template reads either. The `retryable` flag of the AI envelope is not carried over: an `http/*` retry is decided by the step's retry policy, which tells a transient failure from a permanent one.

**Readable, not recorded.** `durationMs`, `status` and `error.message` are added to what later steps read; they are not written into the step's recorded output, so neither the run history's outputs nor a webhook's run-level output carry them. The `http/*` `error` object is different: it is part of the action's output, so it is recorded like the rest of that output.

### Competitive notes

- **n8n** exposes a node's execution time and error to expressions after "Continue On Fail" (`$json.error`), with no classification of network failures.
- **Make** routes a failed module to an error handler that reads the error `type` and `message`; the type is coarse (`ConnectionError`, `RuntimeError`) and the duration is not exposed.
- **Zapier** exposes neither: a failed step halts the Zap unless it is wrapped in a path.

Sovrium's version stays in configuration: no handler route, no expression language beyond the templates a step already uses.

### Vision alignment (docs/vision/VISION.md)

- **Configuration over coding** — a monitor is a cron, a loop, an `http/get` and a `record/create`; no `code` step to time or classify a request.
- **Digital sovereignty** — the measurement and the classification run inside the binary.

---

## US-AUTOMATIONS-STEP-METADATA: Read how long a step took and how it ended

**As a** developer,
**I want to** read from a later step how long an earlier step took, whether it failed, and why,
**so that** an automation can record a check's latency and outcome — including a failure the run tolerated — without extra steps to measure or detect it.

### Configuration

```yaml
automations:
  - name: uptime-tick
    trigger:
      type: cron
      expression: '* * * * *'
    actions:
      - name: monitors
        type: record
        operator: list
        props:
          table: monitors
      - name: eachMonitor
        type: loop
        operator: each
        props:
          items: '{{steps.monitors.records}}'
          actions:
            - name: check
              type: http
              operator: get
              continueOnError: true
              props:
                url: '{{loop.item.url}}'
                timeout: 5000
            - name: recordCheck
              type: record
              operator: create
              props:
                table: checks
                data:
                  monitor: '{{loop.item.id}}'
                  latency_ms: '{{steps.check.durationMs}}'
                  outcome: '{{steps.check.status}}'
                  http_status: '{{steps.check.response.status}}'
                  failure: '{{steps.check.error.code}}'
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                      | Status |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-STEP-METADATA-001        | A later step reads how long an earlier step took, in whole milliseconds, under `steps.<name>.durationMs`                                       | ✅     |
| APP-AUTOMATION-STEP-METADATA-002        | A later step reads `completed` or `failed` under `steps.<name>.status`, including for a failed step that `continueOnError` let the run go past | ✅     |
| APP-AUTOMATION-STEP-METADATA-003        | A later step reads the error text of a failed step under `steps.<name>.error.message`, even when the action put nothing in its output          | ✅     |
| APP-AUTOMATION-STEP-METADATA-004        | The output keys of a step are never overwritten: an action that returns its own `status` keeps it                                              | ✅     |
| APP-AUTOMATION-STEP-METADATA-005        | Inside a loop, the steps after a check read its duration, status, HTTP status and failure code for that item                                   | ✅     |
| APP-AUTOMATION-STEP-METADATA-006        | The run history records how long each step took                                                                                                | ✅     |
| APP-AUTOMATION-STEP-METADATA-REGRESSION | A monitor loop records the latency and outcome of a fast, a failing and a timed-out target, and the run history shows each step's duration     | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                                                      | Spec file                                 |
| ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| `APP-AUTOMATION-STEP-METADATA-001` … `APP-AUTOMATION-STEP-METADATA-006`, `APP-AUTOMATION-STEP-METADATA-REGRESSION` | `specs/automations/step-metadata.spec.ts` |

### Implementation References

- Template context of a step: `src/application/use-cases/automations/run/step-executor.ts` (`fillStepProps`), `src/application/use-cases/automations/action-handlers/run-context-resolution.ts` (`buildStepsResultView`, `buildRunContextView`)
- Step fold: `src/application/use-cases/automations/run/step-outcome.ts` (`foldStepOutput`), nested sequences in `src/application/use-cases/automations/action-handlers/nested-sequence.ts`
- Step record: `src/application/use-cases/automations/run/step-record.ts` (`buildStep`), persisted by `automation-run-repository-live.ts` (`duration_ms` column)
- `http/*` failure classification: [US-AUTOMATIONS-ACTIONS-HTTP-REQUEST-OPTIONS](./actions/http/request-options.md)
