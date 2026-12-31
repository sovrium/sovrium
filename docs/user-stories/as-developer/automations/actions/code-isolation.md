# Action Type: Code — Off the Event Loop

> **Feature Area**: Automations - Code Action
> **Decision**: ADR-050 (code steps run off the event loop, one Bun Worker per step)
> **Parent**: [code.md](code.md) — the `code/runTypescript` action, its context and its specs

## US-AUTOMATIONS-ACTIONS-CODE-ISOLATION: Code isolation

**As a** developer whose automations run a `code/runTypescript` step,
**I want to** have a step that computes for a long time, or never returns, kept from stalling the app and really stopped at its `timeout`,
**so that** one heavy step cannot take my whole app offline, and `timeout` means what the manual says.

### Overview

Each code step runs on a thread of its own, started for the step and stopped when it ends, whatever the outcome:

- **`timeout` stops the step.** `props.timeout` (default 30 000 ms) and the action's top-level `timeout` both end the step when they elapse, a tight loop included; the smaller wins. The step fails with `code action exceeded timeout of <n>ms` and the run goes on as for any failed step.
- **The app keeps answering** while a step computes: pages, the API, webhooks and other automations do not wait.
- **What the step had already done stays done.** An action called through `context.actions` before the stop keeps its effect; one in flight finishes and its result is dropped. Nothing is rolled back.
- **Each run starts clean.** Nothing a step leaves on a global survives into the next run.
- **The context is data.** `inputData`, `env` and `run` reach the code as copies of plain data; `actions` and `log` are calls the step awaits. A value that cannot be copied fails the step before the code runs, naming its path.
- **Memory is not bounded** by this: the process's own limit is what bounds a step.
- **Still not a sandbox.** Its own thread protects the app's availability, not the host from the code.
- **No switch** runs steps on the server's own thread.

`context.log` entries and thrown errors are recorded in the run history, and `console.*` goes to the server's own log: see the `LOG-*` criteria of [code.md](code.md).

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                                                                             | Status |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-CODE-ISOLATION-001        | A code step that loops without end under a 2000 ms timeout leaves the health check answering in under one second throughout, and the step fails with the timeout message              | ✅     |
| APP-AUTOMATION-ACTION-CODE-ISOLATION-002        | While a code step computes, an inbound webhook automation answers its caller and completes its own run                                                                                | ✅     |
| APP-AUTOMATION-ACTION-CODE-ISOLATION-003        | A record the step created through context.actions before its timeout is still there after the step is stopped, and the context.log entries written before the stop are in the run log | ✅     |
| APP-AUTOMATION-ACTION-CODE-ISOLATION-004        | A value a run stores on a global is absent in the next run of the same automation                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-CODE-ISOLATION-005        | A server asked to stop while a code step loops exits within its shutdown grace, without waiting for the step's timeout                                                                | ✅     |
| APP-AUTOMATION-ACTION-CODE-ISOLATION-006        | A code step that reaches past its context to the process environment finds only the variables the config declares                                                                     | ✅     |
| APP-AUTOMATION-ACTION-CODE-ISOLATION-REGRESSION | A developer's runaway code step is stopped at its timeout while the app keeps answering, keeps what the step did, starts the next run clean and lets the server stop                  | ✅     |

The packaging criterion — the compiled binary runs a code step that awaits `context.actions` and returns its output, which proves the worker entrypoint is embedded — is `CLI-PACKAGING-RUNTIME-012` on `US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-004` ([binary-packaging-tier.md](../../infrastructure/binary-packaging-tier.md)).

### Code an agent runs

An agent may hold the `code.runTypescript` tool only when no person can reach it (`permissions.trigger: none`): it then runs only from automation `ai/agent` steps and its own schedule. An agent people can address that lists the tool refuses the configuration. The criteria live with the agent's tools: [tools.md](../../ai/agents/tools.md), `APP-AI-AGENT-TOOLS-019` and `-020`.

Such code is not a step's code: it reaches the actions its agent holds and nothing of the server, in the closed room a read model's code runs in (DEC-2094, `APP-AI-AGENT-TOOLS-025` to `-028`). Everything else on this page is about the code the app's author writes.

### Not covered by E2E

- A `context` value that cannot be copied is not reachable from configuration (every `inputData` value is template-resolved plain data), so the message codec's unit tests hold it, with the request/response shapes, an unknown id and an error with frames.

### E2E Spec File

- `specs/automations/actions/code-isolation.spec.ts` — left on spawned servers like its sibling `code.spec.ts` (005 stops the server, and a busy loop must not share a worker's event loop with the test fixture)

### Implementation References

- **Handler**: `src/application/use-cases/automations/action-handlers/code.ts`; the step's worker:
  `src/application/use-cases/automations/action-handlers/code-step-worker.ts`
- **Packaging**: the worker script is a second entrypoint of `scripts/build/build-binary.ts`
