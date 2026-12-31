# Effect conventions — the six standing rules

**Status**: in force. Established 2026-09-11 as **W0** of the Effect 5/5 programme, before any
of the refactor waves it governs.

Six rules, each pinned by a tool. Effect owns the **runtime**, the **lifecycle** and the
**boundary** in this codebase, as well as its vocabulary, and each rule below holds one part of
that.

Read this page when a `sovrium/*` Effect rule fails, when a `@effect/tsgo` diagnostic names a
rule in the table at the end, or before adding Effect code to a layer you have not worked in.

---

## E1 — A use-case declares `R`; it never provides and never runs

> A use-case returns an `Effect` with its `R` declared. It never `provide`s a Live layer and
> never `run`s. The server runtime runs it.

Running a fiber inside a use-case ends the caller's fiber at that boundary. Three things stop
working at once and none of them is visible in a type: **interruption stops propagating** (a
client disconnect no longer cancels the work or frees the pooled connection it holds), **the
route's span stops being the parent** of anything below it, and **any layer provided there is
rebuilt per call**.

```ts
// ❌ the use-case provides and runs
const program = Effect.gen(function* () {
  /* … */
}).pipe(Effect.provide(AuthRepositoryLive))

const role = await Effect.runPromise(program)
return role
```

```ts
// ✅ the requirement is declared, and the caller that owns a runtime runs it
const readUserRole = (userId: string): Effect.Effect<Role, AuthDatabaseError, AuthRepository> =>
  Effect.gen(function* () {
    /* … */
  })
```

The test seam is the requirement itself: a use-case with `AuthRepository` in `R` is
tested by providing a test `Layer`.

**`Effect.provideService`** — injecting one value for one tag — is **not** banned. It is the
narrow seam; whole-`Layer` binding is what belongs at the root.

**The environment is read on use, never at module load.** Resolving a secret, or throwing on a
variable, at the top level of a module in `src/` fires for every command, test and script whose import
graph reaches that module, including those that never needed the value, and before the program can
report a proper error. A developer whose shell sets the variable never sees it. Resolve on first use,
or yield `ProcessEnv`.

**A `Context.Reference` computes its default once**, and keeps it for the life of the process. A
default that decodes environment variables therefore freezes them at the first read, and a variable
set later is missed. Return an object with getters over the live environment, as `ServerEnv` does
(`src/application/ports/services/server-env.ts`).

---

## E2 — `Effect.promise` only over a thunk declared total

> Anything that can reject goes through `Effect.tryPromise` with a typed `catch`.
> `Effect.promise` is for provably total thunks, and says so at the call site.

`Effect.promise` declares the error channel `never`. When the thunk can reject, that
declaration is false and the rejection becomes a **defect** — it bypasses every `catchTag` the
caller wrote, never appears in a signature, and surfaces as an unhandled fiber failure instead
of the domain error someone designed.

```ts
// ❌ a thunk that can reject, under a `never` error channel
Effect.gen(function* () {
  if (needs && hasAuthConfig) {
    yield* Effect.promise(() => ensureBetterAuthUsersTable(tx))
  }
})
```

`ensureBetterAuthUsersTable` throws `BetterAuthUsersTableRequired`, a domain error a caller can
handle; `Effect.promise` would turn it into a defect while the signature promises `never`.

```ts
// ✅
Effect.gen(function* () {
  if (needs && hasAuthConfig) {
    yield* Effect.tryPromise({
      try: () => ensureBetterAuthUsersTable(tx),
      catch: (cause) => new BetterAuthUsersTableRequired({ cause }),
    })
  }
})
```

When a thunk genuinely cannot reject, say so — and the rule accepts either spelling:

```ts
/** @total — reads an in-memory map; cannot reject. */
const currentEpoch = async (): Promise<number> => epoch

// or, for an imported or platform callee:
// effect-promise: total -- Bun.sleep resolves or is interrupted; it never rejects
const delay = Effect.promise(() => Bun.sleep(10))
```

The reason is **required**. A bare marker reports under its own message: an exemption nobody
can review is no exemption.

---

## E3 — A resource with a lifetime is scoped

> A resource with a lifetime is a `Layer.effect` whose body acquires with
> `Effect.acquireRelease`. No `start()`/`stop()` classes, no root `runFork` for cleanup.

A resource whose release depends on someone remembering to call a disposer is released on the
happy path only. A `Scope` releases on interruption, on failure, and on success, in reverse
acquisition order, with no call site to forget.

**A JavaScript `finally` is not a finalizer inside an Effect generator.** When the effect a
`yield*` delegates to fails, or the fiber is interrupted while suspended on it, Effect 4 simply
stops resuming the generator — it neither throws into it nor calls `return()` — so the
`finally` around that `yield*` never runs (measured on `effect@4.0.0`, 2026-10-08, for both
exits). `try { yield* query(conn) } finally { conn.close() }` therefore releases nothing on a failure
path. Use `Effect.acquireRelease` for an acquire/release
pair, or `Effect.ensuring` / `Effect.onExit` on the guarded effect.
`sovrium/no-try-finally-across-yield` fails the shape in `src/` and `scripts/`.

**`acquireRelease` releases only what the acquire returned.** An acquire that fails half-way, after
creating a directory for example, never reaches its release and must clean up inside itself. When it
starts several writes, wait for all of them with `Promise.allSettled` before cleaning: after a rejected
`Promise.all` the other writes carry on and recreate the files.

**Work moved to a background fiber settles its stored state in `Effect.onExit`.** A stop or a `--watch`
reload interrupts it. If the caller was answered on the strength of a stored state (`processing`,
`queued`), settle that state in `Effect.onExit`, which runs on success, failure, defect and
interruption. `Effect.catchCause` does not run on an interruption, so a handler placed there leaves the
row stuck.

**There is no `Layer.scoped` in Effect 4 — `Layer.effect` is already the scoped constructor**,
so in this codebase "a scoped layer" means a `Layer.effect` whose body acquires with
`Effect.acquireRelease`. The export was removed
(`rg 'declare const scoped' node_modules/effect/dist/Layer.d.ts` returns nothing) because
`Layer.effect` absorbed the job: it delegates to `Layer.effectContext`, which is
`fromBuildMemo((_, scope) => Scope.provide(effect, scope))`, and its return type
`Layer<I, E, Exclude<R, Scope>>` strips the requirement again — so a construction body may
`yield* Effect.acquireRelease` and `yield* Effect.scope` without leaking a `Scope` into
`createAppLayer`'s type (`vendor/effect/packages/effect/src/Layer.ts:1014` → `:1029` →
`:1075`). Writing `Layer.scoped(...)` does not compile; the v3 migration table in
[ADR-026](../decisions/026-effect-4-migration.md) records the migration that merged them.

```ts
// ❌ a root fiber per job, and a disposer somebody has to remember to call
const fiber = Effect.runFork(cronJobLoop(jobId, parsed.success, callback))
```

```ts
// ✅ src/infrastructure/scheduling/cron-scheduler-live.ts
// The scope is the server runtime's; disposal is scope exit.
export const CronSchedulerLive = Layer.effect(
  CronScheduler,
  Effect.gen(function* () {
    // The registry IS the resource: acquiring it is cheap, releasing it
    // interrupts every fiber armed against it.
    const jobs = yield* Effect.acquireRelease(
      Ref.make<ReadonlyMap<string, ScheduledJob>>(new Map()),
      (registry) => interruptAllJobs(registry)
    )
    // Captured once, at construction: `schedule` is called later, from boot code
    // on an unrelated fiber, which has no other way to reach this scope.
    const scope = yield* Effect.scope
    return CronScheduler.of({
      schedule: scheduleImpl(jobs, scope),
      cancel: cancelImpl(jobs),
      listJobs: listJobsImpl(jobs),
    })
  })
)
```

**The scope's owner** is the domain `ManagedRuntime` held by the `ServerInstance` (W3a, W4): a scope is
only useful if something owns it for longer than a boot program. The cron scheduler and the two pg
`LISTEN` clients
(`database/ai-compute-listener.ts`, `ai-knowledge-listener.ts`) release on that runtime's
scope, and `createStopEffect` is the socket drain plus `runtime.dispose()`.
See "Runtime and lifecycle" in
[`../../infrastructure/framework/effect.md`](../../infrastructure/framework/effect.md).

Not every lifetime can be one, and the exceptions say so in-file: `chat-stream.ts:172` explains
why an SSE stream's cleanup cannot be either shape.

---

## E4 — Never cast the E or R channel

> If `tsc` says a requirement is missing, provide it or declare it.

> The pair below is illustrative; the rule is pinned by
> `unsafeEffectTypeAssertion` in `tsconfig.tsgo.json`.

```ts
// ❌ the cast asserts that every requirement is met
export function provideAiLive<A, E, R>(
  program: Effect.Effect<A, E, R>
): Effect.Effect<A, E, never> {
  return Effect.provide(program, AiLive) as Effect.Effect<A, E, never>
}
```

```ts
// ✅ `Effect.provide` already returns the narrowed channel
export function provideAiLive<A, E, R>(
  program: Effect.Effect<A, E, R>
): Effect.Effect<A, E, Exclude<R, AiService>> {
  return Effect.provide(program, AiLive)
}
```

The cast is not merely unnecessary, it can be **false**: it asserts that every requirement is met
whatever the layer provides, and switches the type system off at exactly the point where a missing
service would be reported.

---

## E5 — One error envelope on the wire

> Every route error reaches the client through `sanitizeError` (`runEffect` or
> `toErrorResponse`). Never a bare `c.json({ error })`.

The canonical envelope is `{ success, message, code, errors[] }` — what `effectValidator`
answers 400 with, and therefore what every generated client and every spec already knows.
New code answers with that envelope and nothing else (scope set 2026-09-11).

Two lines that look alike:

```ts
// PASSES
if (isJsonClient) return c.json({ error: 'parent_missing', message }, 422)

// REPORTS
return c.json({ error: 'invalid request' }, 400)
```

A slug with a human-readable `message` beside it is a usable envelope. A slug alone forces the
client to string-match on prose — which is the failure `sovrium/no-error-classification-by-prose`
polices on the other side of the wire.

Two files are exempt, for spec reasons rather than taste:
`connections/error-envelopes.ts` (pinned by regex at `specs/…/oauth2-flow.spec.ts:140`) and
`ai/chat-error-handling.ts`.

---

## E6 — A swallowed failure is logged and justified; every egress has a timeout

Two halves of one idea: a failure that leaves no trace, and a request with no deadline, are
both ways of not knowing.

**Swallowing** is often right — an audit write should not fail a request. Swallowing _silently_
never is:

```ts
// ❌ the row is dropped and nothing says so
return Effect.ignore(Effect.tryPromise({/* the audit-log write */}))
```

An audit trail that is shorter than it should be, an outage read as an empty file or a missing
record, a dashboard of zeros: each looks like an ordinary answer, which is why the cause is
logged where it is dropped.

```ts
// ✅ still non-fatal, now attributable
return writeAuditRow.pipe(
  Effect.tapCause((cause) => logError('[audit] write failed', cause)),
  // effect-swallow: an audit write must never fail the request it describes
  Effect.ignore
)
```

**The combinator is `tapCause`, not `tapErrorCause`.** Effect 4 has no `tapErrorCause` (noted here
2026-09-14). Verify rather than recall:
`grep -o 'declare const tap[A-Za-z]*' node_modules/effect/dist/Effect.d.ts` lists `tap`,
`tapCause`, `tapCauseFilter`, `tapCauseIf`, `tapDefect`, `tapError` and `tapErrorTag`.
`sovrium/no-effect-swallow-without-log` ACCEPTS a `tapErrorCause` as an observer, so a
stale spelling is never reported as an unlogged swallow; it simply does not compile.

**Order is load-bearing.** A `tapCause` placed _after_ the swallow observes nothing — the
failure is already gone — and both versions read as "we log it". The rule checks the order.

**A failure kept as a value can still be thrown away.** `Effect.result` and `Effect.exit` keep
the failure, so the call is not a swallow — but a Failure arm that answers a constant without
reading it is:

```ts
// ❌ the failure is kept, then dropped
const r = yield * Effect.result(comments.getUserEmailById({ session, userId }))
if (r._tag === 'Failure') return [] // an outage names nobody, silently

// ✅ the cause is tapped BEFORE `Effect.result`, and the fallback says why
// effect-swallow: fail-soft — an owner whose address cannot be read is left out; logged above
const r =
  yield *
  Effect.result(
    comments.getUserEmailById({ session, userId }).pipe(Effect.tapCause(logLookupFailure))
  )
if (r._tag === 'Failure') return []
```

`sovrium/no-effect-swallow-without-log` detects this shape (`if` / `?:` on `_tag`,
`isFailure` / `isSuccess`, and `Result.match` / `Exit.match` with an argument-less
`onFailure`, read through a generator binding or an `Effect.map` handler) behind the rule
option `keptFailures: true`, **on for `src/` and `scripts/` since 2026-10-20**, with a baseline of
zero: each such site has a `tapCause` before the `Effect.result` and a written reason. A storage
lookup whose fallback answers a missing object logs every failure EXCEPT the miss
(`logStorageFailure`, `src/application/use-cases/buckets/storage-failure-log.ts`): absence is the
ordinary answer, an outage is not. A Failure arm that uses or re-fails the error is never
reported.

**Egress**: a bare `fetch` has no deadline at all. Sovrium's targets are exactly the kind that
accept a connection and stop talking — a saturated self-hosted Ollama, an S3 endpoint
mid-failover, an SMTP relay under greylisting, a user-supplied webhook URL.

```ts
// ❌ no deadline
const response = await fetch(`${conn.baseUrl}/embeddings`, { method: 'POST', body })

// ✅
const response = await withFetchTimeout(url, { method: 'POST', body }, EMBED_TIMEOUT_MS)
```

`src/infrastructure/egress/with-fetch-timeout.ts` is the one place that pairs an `AbortController`
with a timer.

> An `Effect.timeout` is accepted but **weaker**: it bounds the RESPONSE, not the RESOURCE.
> Interrupting the fiber does not cancel the socket, so the abandoned request keeps its
> connection until the peer gives up. The same asymmetry is documented for the database pool in
> [`bounded-database-fan-out.md`](bounded-database-fan-out.md).

**Egress over Effect's `HttpClient`** ([ADR-046](../decisions/046-single-agent-runtime-on-effect-ai.md)
D5) is the one place that asymmetry inverts. `HttpClient.make` owns an `AbortController` per
request and aborts it when the request fiber is interrupted, so a timeout applied with
`HttpClient.transform` DOES close the socket. The rule there is about WHERE, not how: a
fetch-backed client is built only in `src/infrastructure/egress/`, by the bounded layer that adds
the request deadline and the shared retry schedule, and everything else (the model provider
packages included, whose requests are built inside `node_modules`) receives that layer. A
streamed body additionally needs an idle deadline that FAILS: `Stream.timeoutOrElse` into a
failing stream, never `Stream.timeout`, which ends the stream silently and makes a truncated
reply read as a complete one. ESLint `sovrium/no-unbounded-http-client` confines the
`FetchHttpClient` import to that directory.

---

## Enforcement — which tool pins which rule

Three tiers, chosen by what each tool can decide. The division is measured, not assumed.

| Rule              | Invariant | Pinned by                                                                                                                                             | Where                                                   |
| ----------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| E1 (no `run*`)    | I3        | ESLint `sovrium/no-effect-run-in-application`                                                                                                         | `eslint/effect-invariants.config.ts`                    |
| E1 (no `provide`) | I2        | the same rule, `banProvide: true`                                                                                                                     | —                                                       |
| E2                | I7 / I8   | ESLint `sovrium/no-effect-promise-over-rejectable`                                                                                                    | —                                                       |
| E3                | I6        | drift `Effect Runtime Drift` (+ tsgo `scopeInLayerEffect`, already on)                                                                                | `scripts/drift/check-effect-runtime-drift.ts`           |
| E3 (`finally`)    | —         | ESLint `sovrium/no-try-finally-across-yield`                                                                                                          | `eslint/effect-invariants.config.ts`                    |
| E4                | I1        | tsgo `unsafeEffectTypeAssertion` — **W1 exit**                                                                                                        | `tsconfig.tsgo.json`                                    |
| E5                | I10       | ESLint `sovrium/no-bare-error-envelope`                                                                                                               | `eslint/effect-invariants.config.ts`                    |
| E6 (swallow)      | I15       | ESLint `sovrium/no-effect-swallow-without-log`, with `keptFailures` on (a kept-then-discarded `Result`/`Exit`)                                        | `eslint/effect-invariants.config.ts`                    |
| E6 (egress)       | I11       | ESLint `sovrium/require-egress-timeout`                                                                                                               | —                                                       |
| E6 (`HttpClient`) | —         | ESLint `sovrium/no-unbounded-http-client` (ADR-046 D5)                                                                                                | `eslint/effect-invariants.config.ts`                    |
| —                 | I5 / I9   | drift `Effect Runtime Drift`                                                                                                                          | `scripts/drift/check-effect-runtime-drift.ts`           |
| —                 | I12       | drift `Effect Span Census` (enforcing since W9)                                                                                                       | `scripts/drift/check-effect-span-census.ts`             |
| —                 | I13       | ESLint `no-restricted-imports` Block A2                                                                                                               | `eslint/infrastructure.config.ts`                       |
| ADR-046 D7        | —         | ESLint `no-restricted-imports` `UNSTABLE_AI_PATTERNS` (the import, type-only included) + tsgo `unstableApiUsage` (a use, `scripts/` and `specs/` too) | `eslint/infrastructure.config.ts`, `tsconfig.tsgo.json` |

**I12 has two sanctioned spellings, and the gates agree on both.** A use-case opens its span
either as `Effect.fn('<domain>.<use-case>')(function* (…) { … })` or by piping the returned
Effect through `Effect.withSpan('<domain>.<use-case>')`. Effect Diagnostics recommends the first
over `Effect.gen(…).pipe(Effect.withSpan(…))`, so `Effect Span Census` counts a **named**
`Effect.fn` — a string, template or constant as its first argument — as spanned. An unnamed
`Effect.fn(function* …)` and `Effect.fnUntraced` are counted as Effect exports that open **no**
span, so the factory cannot launder an untraced use-case past the gate.

**Why ESLint and not `@effect/tsgo`, where both exist.** The diagnostics gate fails on _any_
diagnostic at any level and has **no baseline mechanism**, so a rule with existing hits cannot
be switched on until its count is already zero. ESLint has `eslint-suppressions.json`: the
backlog is frozen, drains wave by wave, and a **new** violation fails on the commit that
introduces it. That ratchet is the entire reason W0 comes before W1.

Two specific verdicts, both from measurement on 2026-09-11:

- **`strictEffectProvide` stays off.** Its stated contract is I2 almost verbatim, but forced to
  `"error"` it reports **150** `src/` sites against I2's 28: application 28, infrastructure 70,
  presentation 46, `index.ts` 4, `cli` 1. The 122 non-application sites are legitimate
  composition roots — the shape `eslint/boundaries.config.ts` labels "Composition root" in as
  many words. A rule with a 28/150 true-positive rate is routed around within a week.
- **`globalFetchInEffect` stays off.** It bans `fetch` in Effect code outright (14 findings, all
  `src/infrastructure`) and cannot tell a wrapped call from a bare one — under it,
  `withFetchTimeout`'s own implementation is a violation and the remedy is indistinguishable
  from the disease.

A third detail that is easy to get wrong: a tsgo rule whose `defaultSeverity` is `suggestion`
or `warning` is **already enforced**, because the gate fails on any level.
`runEffectInsideEffect`, `leakingRequirements` and `scopeInLayerEffect` need no entry in
`tsconfig.tsgo.json` at all. Severity there decides how a diagnostic is _labelled_, never
whether it fails.

### The suppression directive, and how to verify one

The sanctioned per-line escape hatch is
`// @effect-diagnostics-next-line <rule>:off -- <reason>`. Two things about it, both
established by positive control and neither reported by any tool when you get them wrong:

1. It takes the **bare** rule name. An `effect/` prefix is **silently ignored** —
   `effect/preferSchemaOverJson:off` suppresses nothing, even directly above the offending
   line.
2. `next-line` means exactly the next line. A directive above the enclosing call rather than
   above the flagged expression is inert.

3. **tsgo polices its own DEAD directives — but not its unparsed ones.** A correctly-spelled
   directive naming a rule that produces no diagnostic at that line emits
   `effect(377000): @effect-diagnostics directive has no effect`, and every severity fails the
   gate. So _repairing_ an inert directive for a deliberately-off rule turns the build red: add
   a directive **with** the rule that needs it, never in advance of one. A misspelled directive
   parses as nothing at all, so 377000 cannot see it either — which is exactly how the one in
   `scripts/lib/dependency-audit.ts` survived.

Verify a new directive the only way that works: delete it and confirm the diagnostic appears.

---

## What NOT to change

Leave these alone. Each is a deliberate decision with a cost already paid:

- **A typed `Effect.tryPromise`.** The default for anything that can reject.
- **A legitimate `Effect.promise`** (e.g. in `chat-tool-calling.ts`, resolved through
  `Effect.result`). It carries a written reason; it does not become `tryPromise`.
- **Domain purity.** No runtime Effect in the domain. `eslint/infrastructure.config.ts` Block A2
  lists the named exceptions and is the enforcement: do not widen it.
- **`sovrium/no-unbounded-promise-fanout` and its justified `'unbounded'` sites.**
- **`error-sanitizer.ts`'s tables**, `optionalField` / `withDefault`, and the hand-rolled
  caches already measured against `Effect.Cache`.
- **The per-port `*DatabaseError` names.**
- **The `effect-runner.ts` files as a convention.** They are a per-folder narrowing; retire
  them individually with their last caller, never collapse two.
- **`connections/error-envelopes.ts`** and **`ai/chat-error-handling.ts`** (E5 exemptions).
- **`tsconfig.tsgo.json`'s separateness** from `tsconfig.json`. Its header explains why, and
  the reason is a compiler that a long-lived checkout may still have patched.
- **The DB proxy and `resetDbCache`** (`drizzle/db-bun.ts`): highest risk, lowest return.
- **The cron scheduler's scope.** `CronSchedulerLive` is a `Layer.effect` over an
  `Effect.acquireRelease`, floored by `Effect Runtime Drift`. A finalizer built on a boot scope
  fires the moment registration returns, so it is built on the runtime's scope, which outlives boot.

---

## Tooling (`scripts/`) — SC1 to SC6

**Status**: in force. Established 2026-09-13 as **S1** of the layout programme.

E1–E6 govern `src/`. `scripts/` is a different animal: drift checks, two
orchestrators, a few Effect services, and a house style — plain synchronous TypeScript
returning a `DriftOutcome`. Six rules hold it.

The distinction that runs through all of them: **a gate that cannot run is not a gate that
passed.** Most of what follows exists because the two are easy to render identically.

### SC1 — A drift check is plain TS; Effect is for processes, egress and scopes

> A drift check exports a `run*()` returning a `DriftOutcome`. It reaches for Effect only when
> it spawns a process, does network egress, or holds a scoped resource (a temp dir, a booted
> server). Everything else stays synchronous.

A check that pulls in `Effect.gen` to
read two files pays a runtime for nothing and becomes harder to test than the function it
replaces. The contract lives on `DriftOutcome` itself
(`scripts/lib/drift-types.ts`).

### SC2 — Every child process goes through `CommandService`

> `Bun.spawn`, `Bun.spawnSync`, and anything imported from `node:child_process`, appear in
> exactly one module: `scripts/lib/effect/command-service.ts` (the `PreToolUse` hook and the
> one-shot migration engine excepted). It acquires the child with `Effect.acquireRelease`,
> reads stdout and stderr **concurrently** with `exited`, and on timeout or interrupt sends
> SIGTERM then SIGKILL after a grace period.

**`node:child_process` is part of the rule.** The `Layout Drift` marker matches the IMPORT rather
than each call head, which is what makes the set closed: a new spelling from that module is
covered the day someone reaches for it.

What the one module guarantees:

- **A timed-out child is signalled**, not only abandoned.
- **A child that writes more than a pipe buffer still exits**, because its streams are read while it
  runs. (A child cannot exit while blocked writing into a full pipe, and the pipe cannot drain while
  nobody reads it.)
- **`exec` honours its own timeout** and does not block the event loop.

The grace before SIGKILL is **at least two seconds** and that floor is tested. These children
are quality gates, several of them mid-write to a cache file when the signal lands; a grace
short enough to SIGKILL a still-writing ESLint cache trades a leaked process for a corrupt
one, which is the worse of the two and much harder to diagnose.

`exec` takes a string for convenience and therefore **refuses shell syntax** rather than
tokenizing it by guesswork: pass `shell: true` to accept `/bin/sh`, or call `spawn` with real
argv. Guessing is how a quoted argument silently becomes two.

**Three options exist because three shapes of child do.** `spawn` runs a command to
completion and captures it; `inherit: true` attaches the child to this process's terminal
instead, for a child whose live output IS the user experience (a thirty-minute Playwright
sweep printing nothing until it finishes is indistinguishable from a hang — the trade is that
`stdout`/`stderr` on the result are then empty, because nobody read them); and `start` returns
the LIVE process bound to the enclosing scope, for a server that is not supposed to exit.

`start` exists because `spawn` waits on
`exited`: booting a server through it would mean waiting out the timeout every time. The scope is the
whole guarantee: a failure, a deadline
and an operator's `^C` all reap the server, where a hand-rolled `try/finally` does not cover
the interrupt.

**One standing exception, structural rather than deferred work:**

- `scripts/build/ensure-binary.ts` is imported by `specs/global-setup.ts`, which runs under
  plain **Node** (ADR-028), and `command-service.ts` imports Bun's own `bun` module. The
  service is unreachable from there by construction. `node:child_process.spawnSync` is the one
  spawn primitive both runtimes have; the call carries an explicit 15-minute deadline.

`capability-outside-home` reads 0 in `scripts/` since 2026-10-21.

### SC3 — Every `fetch` carries a deadline

> No bare `fetch(` in `scripts/`. Each call passes `AbortSignal.timeout(n)` with a stated
> value, and a one-line reason wherever the value is not obvious.

A stalled socket never answers, so a gate without a deadline neither passes nor fails. A gate that
fails open on error, such as
`scripts/quality/check-code-scanning-alerts.ts`, reaches that verdict in 15 s.

Where a deadline could perturb a MEASUREMENT rather than merely bound a stall — the five
sites in `scripts/harness/measure-load.ts` — it is set far above any plausible p99 and labelled
a runaway-catcher, because the report those requests feed ranks on p99 and a deadline near it
would silently truncate the tail it exists to measure.

### SC4 — `process.exit` only in `main()`

> `run*` returns a value; exactly one run site per file, under `import.meta.main`.

Already true at 188 sites across 96 files. Named so it stays true.

### SC5 — Orchestrators model steps as DATA, and every step owns a deadline

> `scripts/lib/effect/steps.ts` exports `Step { name, skipFlag?, mutating?, timeout, run }` and
> `runStep` / `runSteps`. Both orchestrators run their pipeline through it.

A pipeline written as control flow cannot be counted, filtered or given a deadline; a list can. A
registry run with no per-check deadline hangs on one wedged check with nothing naming the culprit.

**A per-step timeout that names the step is the whole diagnostic value.** An orchestrator-level
budget tells you the run was too slow; a per-step one tells you where to look. A step that is
cut off is reported as **UNKNOWN, not clean** — it produced no verdict, and rendering that as a
pass is the false green the deadline exists to prevent.

Sizing them is R16's question, and the answer is the one `check-quality.ts` already gives beside
its unit-test budget: **a runaway-catcher, not a target.** The drift default is 120 s against a
slowest measured reading of 5.3 s (2026-09-13, at concurrency 8), because a cold CI runner is
several times slower than the machine those numbers came off and a deadline tuned to a local
reading turns a slow-but-correct gate red.

### SC6 — One kit for the shapes every drift check needs

> `scripts/lib/drift/` holds `walk.ts`, `baseline.ts`, `floors.ts` and `canaries.ts`;
> `scripts/lib/ts-ast-reader.ts` holds the AST readers. A check does not hand-roll a
> traversal, a baseline reader, a floor, a canary runner, or `ts.createSourceFile`.

What each one removes, and the failure it makes unrepresentable:

| Module        | Replaces                                        | The failure it closes                                                                                                |
| ------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `walk.ts`     | ~20 hand-rolled `readdirSync` walkers, 25 files | A read wrapped in `catch { return [] }` reports a clean tree for a moved root. This one THROWS.                      |
| `baseline.ts` | 7 read/validate/rewrite implementations         | `JSON.parse(...) as Baseline` lets a hand-edit surface as `undefined` deep inside a comparison.                      |
| `floors.ts`   | 37 `MIN_*` blocks                               | The constant is the easy half; the sentence saying what a below-floor reading MEANS is what a copy-paste gets wrong. |
| `canaries.ts` | 6 `interface Canary` + 8 runners                | A canary set with no `silent` case cannot detect a classifier that flags everything.                                 |

`walkSync` is the recursive half. `listDirSync` and `listSubdirsSync` are the other half, and
they were added in S3 for a reason worth keeping: a single-level `readdirSync(dir)` is
legitimately not a walk, "use the recursive walker" was the wrong advice for the nine of them,
and the result was a capability the layout gate reported as homeless with no correct
destination to move it to. Same fail-closed contract — an unreadable directory throws rather
than reading as empty.

`floorViolationMessage` is the same idea one level down. Six checks fold a below-floor reading
into their own report instead of aborting on it — three push it into a `violations[]` that
becomes the `DriftOutcome`, two throw a domain `StructuralError` their callers already
classify — and forcing those onto `assertFloor` would change an exit code from 1 to 2, or
abort before the other findings were collected. So the kit exports the SENTENCE without the
throw, and `assertFloor` is built on it, which is what stops the two wordings drifting apart.

Three rules the kit encodes rather than documents:

1. **Floor only a population that cannot shrink on success.** A floor on a BACKLOG fails the
   day the backlog is drained — red for the exact work the gate exists to encourage. Floor the
   corpus WALK, not the findings.
2. **A floor or a canary THROWS; it never returns a `DriftOutcome`.** A `DriftOutcome` says "I
   looked and found drift", which is precisely the claim a broken instrument must not be able
   to make. `check-drift.ts` turns the throw into a loud failed check.
3. **A baseline is a DRAIN.** Entries leaving it is the gate working, so `diffAgainstBaseline`
   reports `removed` separately and never as a failure.

**A trade, stated.** `walk.ts` is a filesystem walk, not a `git ls-files` walk. Reading the git
index means spawning `git`, and SC2 makes `CommandService` the only place in `scripts/` that
starts a child process, while SC1 keeps drift checks synchronous and therefore unable to reach
it. The exclusion list stands for `.gitignore`.

### Enforcement status — mechanical since S3, with two named gaps

| Convention | Held by                                            | Status                                                                     |
| ---------- | -------------------------------------------------- | -------------------------------------------------------------------------- |
| SC1        | review; the kit's own tests                        | advisory, and appropriately so — "is Effect warranted here" is a judgement |
| SC2        | `Layout Drift` `capability-outside-home` (scripts) | **ENFORCING**, no standing finding since 2026-10-21 (above)                |
| SC3        | `sovrium/require-egress-timeout` over `scripts/**` | **ENFORCING**, suppressions drained to zero                                |
| SC4        | review                                             | advisory; true at every site measured                                      |
| SC5        | `Layout Drift` `orchestrator-not-on-steps`         | **ENFORCING** since S2                                                     |
| SC6        | `Layout Drift` `capability-outside-home` (scripts) | **ENFORCING** for readdir, AST, baseline, canary and floor placement       |

`sovrium/no-effect-promise-over-rejectable` and `no-effect-swallow-without-log` are enforcing
over `scripts/**` with **no suppressions**: each exemption carries a written reason.

**Two traps in the exemption directives**, neither of which
index by the line a comment ENDS on, and each `//` line is its own comment, so a four-line
rationale block ending in prose exempts nothing. Write the reasoning first and the
`// effect-swallow: <reason>` or `// effect-promise: total -- <reason>` line immediately above
the call. And the two rules can disagree: `@effect/tsgo` suggests `Effect.orElseSucceed` where
`Effect.catch(() => Effect.succeed(x))` is written, while `no-effect-swallow-without-log` then
requires a reason on the result. Both are right; the directive is how they are reconciled.

The layout scorecard's `scripts/` section is **13 of 15 rows at target and gated by
`--strict`**. The two that are not, with owners, are in `ENFORCED_RULES`'s companion table in
`eslint/layout-policy.ts`.

---

## See also

- [`../../infrastructure/framework/effect.md`](../../infrastructure/framework/effect.md) —
  Sovrium's Effect usage rules, the v3→v4 renames, and the runtime/lifecycle design.
- [`bounded-database-fan-out.md`](bounded-database-fan-out.md) — why a timeout bounds the
  response and not the resource.
- [`../decisions/026-effect-4-migration.md`](../decisions/026-effect-4-migration.md) and
  [`../decisions/027-effect-diagnostics-via-tsgo.md`](../decisions/027-effect-diagnostics-via-tsgo.md).
- `.claude/rules/quality-gates.md` — the contract and skip flag of every gate named above.
