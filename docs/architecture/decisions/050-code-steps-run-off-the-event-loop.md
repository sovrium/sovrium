# ADR 050: Code steps run off the event loop (one Bun Worker per step)

**Status**: Accepted
**Date**: 2026-10-23
**Decision Makers**: Founder + Architecture Review
**Related**: [ADR-041 — Sovrium Cloud fleet, one systemd unit per app](./041-sovrium-cloud-fleet-systemd-per-app.md) (one process serves one app, so one stuck step stalls the whole app) · [ADR-026 — Effect 4 migration](./026-effect-4-migration.md) (E3: a resource with a lifetime is a `Layer.effect` acquired with `acquireRelease`) · [ADR-047 — E2E architecture](./047-e2e-architecture-in-process-binary-and-gated-ci.md) (the compiled binary is what CI runs) · `docs/architecture/patterns/effect-conventions.md`

---

## Context

A `code/runTypescript` step runs the operator's own source, which may compute for as long as its
`timeout` allows. JavaScript has one thread per event loop: code that computes holds the loop, and
while it is held no timer fires and no request is answered. A timeout that is a timer on the same
loop cannot stop such a step. The step therefore needs a thread of its own, and a clock on another
one.

### What the runtime offers (verified against the vendored Bun, `bun-v1.4.4`)

| Probe                                                    | Result                                                                                                                                                                                                                                              | Source                                                                                                                                                                       |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vm` `timeout` option                                    | Bounds the SYNCHRONOUS segment only: `while(true){}` throws "Script execution timed out after 200ms". An `async` body that awaits once and then busy-loops for 700 ms runs to completion; a 50 ms main-thread interval ticked **0** times during it | probe 2026-10-23 on Bun 1.4.4; `vendor/bun/test/js/node/vm/vm.test.ts` ("vm timeout is wall-clock …")                                                                        |
| `Bun.serve` `idleTimeout` / `server.timeout(request, s)` | A per-connection INACTIVITY timer ("Reset the idle timeout of the given Request"), serviced by the same loop. It closes a quiet socket; it does not bound handler CPU and cannot fire while the loop is held                                        | `vendor/bun/packages/bun-types/serve.d.ts` (`idleTimeout`, `timeout(request, seconds)`)                                                                                      |
| Worker heap ceiling                                      | **None.** `resourceLimits` is commented out of Bun's `WorkerOptions`, and `node:worker_threads` exports `resourceLimits` as an empty object that nothing reads. The only heap knob is `smol: true` (JavaScriptCore's small-heap configuration)      | `vendor/bun/packages/bun-types/bun.d.ts` (`interface WorkerOptions`, the `// resourceLimits?:` line); `vendor/bun/src/js/node/worker_threads.ts` (`let resourceLimits = {}`) |
| `worker.terminate()` on a busy loop                      | The worker spun for 300 ms while a 20 ms main-thread interval ticked 14 times; `terminate()` to `close` took 6 ms                                                                                                                                   | probe 2026-10-23, Bun 1.4.4, darwin-arm64, from source                                                                                                                       |
| Worker start-up                                          | spawn + one message round trip: median 3.9 ms, max 7.7 ms over ten; `smol: true` 1.1 ms                                                                                                                                                             | same probe, from source (the compiled binary is measured again in the lane, below)                                                                                           |
| Workers in a compiled binary                             | Supported, but the worker file must be listed as an extra entrypoint of `bun build --compile`; Bun does not yet follow a static `new Worker(path)`                                                                                                  | `vendor/bun/docs/bundler/executables.mdx` ("Worker")                                                                                                                         |

## Decision

### D1 — One Bun `Worker` per code step

Each `code/runTypescript` execution runs in a fresh `Worker` that is terminated when the
step ends, whatever the outcome. The worker compiles and runs the operator's function
exactly as today (transpile, `vm` wrapper with the same restricted globals); only the
thread changes. No pool: start-up is a few milliseconds against steps that run for
hundreds, a fresh worker carries no state from a previous run or a previous app config,
and a pool would need its own poisoning rules. A pool is revisited only if a measured
start-up cost in the compiled binary exceeds 50 ms at the 95th percentile.

### D2 — The timeout is real: `terminate()`

The main thread owns the clock. When the step's `timeout` elapses, the main side calls
`worker.terminate()` and the step fails with the existing timeout message. A step that
busy-loops is therefore stopped at its budget, and the HTTP loop keeps answering
throughout. An in-flight `context.actions.*` call on the main side when the worker is
terminated runs to its own completion (it is a normal handler with its own timeouts);
its reply is discarded, and nothing it wrote is rolled back, exactly as a step that
throws after an action today.

### D3 — `context` crosses by structured clone; actions cross by message RPC

- The step's `context` is the shipped `{ inputData, actions, env, log, run }` (the code
  manual and its run specs define it; there is no trigger or previous-step object in
  it). Its DATA members, `inputData`, `env` and `run`, are posted to the worker by
  **structured clone**. A value that cannot be cloned (a function, a class instance with
  methods) is a step failure naming the key, never a silent `undefined`. Its FUNCTION
  members, `actions` and `log`, cannot be cloned and cross as messages (next items).
- `context.actions.ref(...)` and `context.actions.<type>.<operator>(...)` become a
  message protocol: the worker posts `{ id, kind, target, props }`, the main thread runs
  the call through the SAME handler pipeline as today and posts `{ id, ok, value | error }`
  back. The database pool, the mailer, HTTP egress with its timeouts and every
  credential stay on the main thread; the worker never opens a connection.
- `context.log(...)` entries cross as messages and are recorded in the run log with the
  same caps and redaction as today; entries written before a stop are kept. A thrown
  error's message and frames cross the same way and are recorded as today.
- `console.*` keeps today's behaviour: it goes to the SERVER log, not the run log (the
  handler passes the host `console` today). The worker forwards it to the main thread's
  logger so it still lands there.
- The request/response codec is a pure module with its own unit tests.

### D4 — Lifetime is an Effect resource (E3)

The handler acquires the worker with `Effect.acquireRelease` (release = `terminate()`),
inside the step's scope, so interruption (a cancelled run, a server shutdown) terminates
the worker. No root `runFork`, no `start()`/`stop()` object. The step timeout is the
main-side clock above, not `Effect.timeout` around a promise that cannot be interrupted.

### D5 — Memory: `smol` and no ceiling claim

Bun gives a worker no heap limit (table above). Workers start with `smol: true`. The ADR
makes **no memory-ceiling promise**: the documentation must not say a step's memory is
bounded. A heap watchdog (sampling the worker's memory and terminating over a threshold)
is deferred until Bun exposes per-worker heap usage; it is not a precondition.

### D6 — Packaging

The worker script is a source file under the automations handler and is added as a
second entrypoint to `scripts/build/build-binary.ts` (`bun build --compile <cli> <worker>`),
resolved at run time with `new URL('./<worker>.ts', import.meta.url)` so it works both
from source and from the binary's `$bunfs`. The lane proves both: a step runs in the
compiled binary (the `@packaging` tier), and start-up is measured there.

### D7 — What does not change

- **A Worker is not a sandbox.** The threat model in `code.ts` stands: the code is the
  operator's, inside the app config's trust boundary, and neither the `vm` realm nor the thread is
  isolation. The thread protects the app's availability. The manual says "restricted globals",
  never "sandbox".
- **No opt-out.** There is no environment variable to run steps on the main thread:
  a switch would keep two execution models and their tests alive.
- The step's schema, `timeout` key, default (30 s) and outputs are unchanged.

## Operator-visible contract

What the code-step manual says once this ships, and what an operator sees in a run.

- **`timeout` stops the step.** `props.timeout` (1 000 to 300 000 ms, default 30 000)
  and the action's top-level `timeout` both end the step when they elapse, whatever the
  code is doing, a tight loop included; the smaller one wins, as today. The step fails
  with the message it already uses, `code action exceeded timeout of <n>ms`, and the run
  goes on exactly as for any failed step (its `onError`, retries and run status are
  unchanged). While a step computes, the app keeps answering: pages, the API, webhooks
  and other automations do not wait for it.
- **What the step had already done stays done.** An action the code called through
  `context.actions` before the timeout keeps its effect (a record created stays created),
  and one in flight when the step is stopped finishes on its own and its result is
  dropped. Nothing is rolled back, as when a step throws after an action today. The
  manual says so in one sentence beside the timeout.
- **Each run starts clean.** Nothing a step leaves in a variable or on a global survives
  into the next run of the same step or into another step.
- **The context is data.** `context.inputData`, `context.env` and `context.run` reach the
  code as copies of plain data (text, numbers, booleans, `null`, lists, objects, dates);
  `context.actions` and `context.log` are the same calls as before. A value that cannot
  be copied fails the step before the code runs, with
  `code action context: inputData.<key> cannot be passed to the code step (<type>)`,
  naming the path and the kind of value, never its content. Values the configuration
  writes in `inputData` are plain data today, so the manual states the rule without a
  migration note.
- **Memory is not bounded.** The manual makes no ceiling claim. It says a code step's
  memory is the server's memory, and that the process-wide limit an operator sets
  (`MemoryMax=`, a container limit, the hosting manual's "A memory limit") is what bounds
  it. A step that allocates without end can still exhaust the process.
- **Still not a sandbox.** Running on its own thread protects the app's availability,
  not the host from the code. The manual keeps the trust statement: the code is the
  operator's own, as trusted as the configuration it sits in, and an app that must not
  run arbitrary code declares no code step. (Two existing sentences say "sandbox" for
  the restricted globals, in the agent-tools and instance-actions fragments; they are
  reworded so that "restricted globals" is never read as isolation. The globals the step
  sees are unchanged: the JavaScript standard library, `Buffer`, WebCrypto, `Intl`.)
- **Logs.** `context.log` entries reach the step's run log as today: same levels, same
  200-entry and 2 000-character caps, same redaction, kept whether the step succeeds,
  throws or is stopped by its timeout (entries written before the stop are kept). A
  thrown error's message and frames are redacted and recorded as today. `console.*`
  output keeps going where it goes today, to the server's own log and not the run log.
- **The console** shows a timed-out code step as a failed step with the timeout message,
  as it does for any failed step; no new state or column.
- **No switch.** There is no setting to run code steps on the server's own thread, and
  the manual names none.

## Consequences

- An operator's code step never holds the server's thread; `timeout` means what
  the documentation says it means.
- A step's `context` must be cloneable. Today's `context` is plain data, so this is a
  constraint on future additions rather than a break; a test asserts the clone.
- Each step costs one thread start (milliseconds) and one round trip per action call.
- One more compiled entrypoint, held by the `@packaging` tier.

## Verification

- A busy-loop step with `timeout: 2000`: `GET /api/health` keeps answering in under
  one second during the step, and the run fails at the timeout.
- A step that awaits `context.actions.*` calls returns the same outputs as before.
- RPC codec units: request/response shapes, an unknown id, an error with frames, a
  non-cloneable `context` key.
- The compiled binary runs a code step (`@packaging`).

## Documentation and specs

The criteria are in `docs/user-stories/as-developer/automations/actions/code-isolation.md`
(`US-AUTOMATIONS-ACTIONS-CODE-ISOLATION`), its specs in
`specs/automations/actions/code-isolation.spec.ts`, and the compiled binary's code step is
`CLI-PACKAGING-RUNTIME-012`. The non-cloneable `context` failure is not reachable from configuration
(every `inputData` value is template-resolved plain data), so the codec's unit tests hold it (D3).

## Review

2027-04-23, or when Bun ships per-worker resource limits (revisit D5).
