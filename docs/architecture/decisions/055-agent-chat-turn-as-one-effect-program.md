# ADR 055: The agent chat turn is one Effect program in `application/use-cases/agents/chat-turn/`

**Status**: Accepted
**Date**: 2026-10-29
**Decision Makers**: Founder + Architecture Review
**Related**: [ADR-046 — one agent runtime on `effect/ai`](./046-single-agent-runtime-on-effect-ai.md) (the runtime this turn drives) · [effect-conventions.md](../patterns/effect-conventions.md) E1 (a use-case never runs), E3 (scoped resources) · [use-case-conventions.md](../patterns/use-case-conventions.md) · `src/presentation/api/agents/` · `src/presentation/api/runtime/run-effect.ts` (`runHandlerEffect`)

---

## Context

The chat turn is an application workflow — history replay, tool calling, the write gate,
approvals, durable memory, knowledge citations, streaming — living in the HTTP adapter as Promise
code over Effect:

- `src/presentation/api/agents/` is **63 files, 12.5k lines**, and holds **36 `Effect.runPromise`
  sites** — more than half of all of presentation's. Examples: four
  `Effect.runPromise(Effect.provide(program, services))` in `chat-turn-parts.ts`; five in
  `chat-write-gate.ts`; three in `chat-durable-memory.ts`; a manual `Scope.make`/`Scope.close` in
  `chat-stream.ts`.
- Each step runs on a FRESH root fiber with `services` threaded by hand. No trace spans the turn,
  no transaction can, and interruption (a client closing the stream) does not reach the steps —
  which is precisely what `runHandlerEffect` exists to prevent (`run-effect.ts`).

## Decision

### D1 — One program, in the application layer

`src/application/use-cases/agents/chat-turn/` holds the turn as ONE `Effect.gen` program,
`runChatTurn(input): Effect.Effect<TurnOutcome, ChatTurnError, R>` with every port it needs in `R`
(the conversation store, the model through `AiService`, the tool registry, the approval store,
memory, knowledge). Its steps are Effect functions composed inside it, each named per
[use-case-conventions.md](../patterns/use-case-conventions.md) and each opening a span, so the
turn is one trace.

### D2 — Streaming is a scoped resource of the program

The response stream is acquired with `Effect.acquireRelease` inside the program's scope — never a
hand-made `Scope.make` — so a disconnect interrupts the turn and releases the stream, the
pending tool call and any held connection, in that order. Events reach the route through a
`Queue`/`Stream` the program owns; the route only forwards them.

### D3 — The route runs it once

The chat route calls `runHandlerEffect(c, program)` exactly once per request. No `run*` remains in
`api/agents/`.

## Migration order

1. **C1 — the leaves**: `chat-durable-memory`, `chat-knowledge-citations`, `chat-reader-rows`
   become Effect programs with their `R` declared; their callers bridge with the existing
   `runPromise` for one more step (the shim, below). These have no streaming and no approval
   state, so they prove the shape cheaply.
2. **C2 — the turn**: `chat-turn/` as one program composing the converted steps, the write gate,
   approvals and the stream per D2. Background dispatch (approvals resumed after the request ends)
   keeps its own scope owned by the server runtime, not the request — the lifecycle trap the agent
   runtime already paid for.
3. **C3 — the route**: `runHandlerEffect` once; the 36 sites gone; the private bridges deleted.

`ai/chat`, `ai/agents` and `ai/memory` domain sweeps after each batch. W7-D's `api/agents/` slice
(responses through `respondWith`) runs after C3.

## The shim kept during migration

Each converted step keeps a thin Promise bridge, `runOnRequest(c, step)` (the existing
`run-effect.ts` helper, which at least shares the request's runtime and span), at its old call
site until the program that will compose it lands. A step is never converted AND recomposed in
the same commit; the bridges are deleted in C3.

## The gate proving completion

- `Effect Runtime Drift` gains a per-directory count of `Effect.run*` call sites in
  `src/presentation/api/`, floored at zero for `api/agents/` once C3 lands (report-only before).
- `Effect Span Census` covers the new use-case files automatically (every export opens a span).
- The handler-idiom count the programme tracks (5 run idioms → 1) moves for this directory first.

## Consequences

- **Positive**: the turn is one trace, one interruption domain and one place to read; a
  transaction can span a write step; the turn is testable with layers instead of a Hono context.
- **Negative**: the largest directory in presentation is restructured; the streaming lifetime must
  be re-proved.
- **Risk**: medium-high, concentrated in D2 — scope ordering on disconnect and the background
  approval resume. Mitigated by doing the leaves first and keeping background dispatch on the
  server scope.

## Alternatives considered

- **Keep the turn in presentation, share one runtime per request.** Removes the fresh root fibers
  but leaves an application workflow in the adapter, unreachable by the MCP and schedule doors that
  also run agents.
- **One use-case per step, composed by the route.** Puts the orchestration back in the adapter,
  which is the defect.

---

## Amendments

### A1 (2026-10-30) — A streamed route runs through `runHandlerStream` (amends D3)

D3 says the route calls `runHandlerEffect` once. A streamed response answers before its program
ends, and `runHandlerEffect` resolves only at the end, so a streamed route calls
`runHandlerStream(c, (handle) => program)` once instead. It is `runHandlerEffect` underneath: the
handler's whole program runs once, on the request's services and under its span, and only the
moment the `Response` is handed back moves. A failure before the answer is rendered through the
sanitized envelope; one after it is only logged, since the response is on the wire. Buffered turns
keep `runHandlerEffect`.

`Effect Runtime Drift` counts the `Effect.run*` sites per directory of `src/presentation/api/` and
holds `api/agents/` at zero, landed after C3 with the last sites (W7-Z). The one run left there, a
cron tick with no request, goes through `runOnDomain`.
