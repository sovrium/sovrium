# HTTP Action: a timeout chosen by run data

> **Feature Area**: Automations - Actions (HTTP)
> **Schema**: `src/domain/models/app/automations/actions/http/get.ts`
> **E2E Specs**: none (planned)
> **Status**: `[ ]` Not Started — planned.

---

## Context

**The need.** An uptime monitor carries the timeout its owner chose for that target. The automation probes every due monitor with `http/get`, and `timeout` only takes a literal number, so the form offers 5, 10, 15 or 30 seconds and the automation holds one `http/get` branch per value behind a `path` on `timeout_s`. A fifth value is a fifth branch.

**What exists.**

- `timeout` on `http/get`, `post`, `put`, `patch`, `delete` and `request` is `Schema.Finite`, an integer from 1000 to 120000 milliseconds, default 15000 (`actions/http/*.ts`). It is checked when the config loads, which is the right place for a literal.
- `url`, `headers` and `query` values accept templates (`TemplateStringSchema`; `query.ts` takes `TemplateStringSchema | number | boolean`), so the http action resolves run data into its request before sending it.
- No numeric option of an action accepts a template; the `query` scalar union is the only precedent of "a template or a number" in this family.

**What this story adds.** `timeout` (and only it, in this story) accepts a template whose rendered value is checked when the step runs, with the same bounds as the literal. A value that is not a whole number of milliseconds within the bounds fails the step, naming the prop and the value it received; it is never clamped silently, because a silent clamp would turn a 300 000 ms typo into a 120 000 ms probe that reports the target as down.

**Not in this story.** Other numeric options that may need the same widening (`loop` iteration caps, record `limit`s, `delay` durations) each need their own case: a templated cap is a safety bound chosen by run data, which is a different risk from a timeout.

**Design.** Widen the existing prop (`Finite | TemplateString`) on the six http operators, validate the literal at load and the rendered value at run, in milliseconds. _Rejected_: a `timeoutSeconds` sibling, a second spelling of one option.

---

## US-AUTOMATIONS-ACTIONS-HTTP-TEMPLATED-TIMEOUT: An HTTP step takes its timeout from run data

**As a** developer whose automation calls targets that each carry their own patience — monitors, partner endpoints,
**I want to** write the step's `timeout` as a template that reads the run's data,
**so that** one step serves every target instead of one branch per allowed value.

### Proposed configuration

```text
# Proposed shape — not valid configuration until this story ships.
- name: probe
  type: http/get
  props:
    url: '{{trigger.data.monitor.url}}'
    timeout: '{{trigger.data.monitor.timeout_ms}}'
  continueOnError: true
```

### Acceptance Criteria

| Spec ID   | Criterion                                                                                                 | Status |
| --------- | --------------------------------------------------------------------------------------------------------- | ------ |
| _planned_ | A templated timeout that renders 2000 aborts a call to a target that answers after 4 seconds              | [ ]    |
| _planned_ | The same step with a value of 8000 receives that target's answer                                          | [ ]    |
| _planned_ | A rendered value outside 1000–120000 or not a whole number fails the step, naming `timeout` and the value | [ ]    |
| _planned_ | A literal timeout outside the bounds is still refused when the configuration loads                        | [ ]    |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/http/get.ts` (and `post.ts`, `put.ts`, `patch.ts`, `delete.ts`, `request.ts` in the same directory)
- **Precedent for a template-or-number value**: `src/domain/models/app/automations/actions/http/query.ts`
- **Template string**: `src/domain/models/app/automations/template.ts` (`TemplateStringSchema`)
- **Where the timeout is applied**: `src/application/use-cases/automations/action-handlers/http.ts`
- **Existing timeout criteria**: `request-options.md` in this directory (`APP-AUTOMATION-ACTION-HTTP-OPTIONS-*`)
