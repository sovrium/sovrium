# ADR 046: One agent runtime, on `effect/ai` behind the `AiService` port

**Status**: Accepted
**Date**: 2026-10-13
**Decision Makers**: Founder + Architecture Review
**Amends**: nothing. D6 closes the `ai` / `agents` / `mcp` open item of `.claude/rules/layout.md`.
**Related**: [ADR-023 — Performance-First by Default, Ecoconception Opt-In](./023-performance-first-default-ecoconception-opt-in.md) (R3, provider precedence) · [ADR-026 — Effect 4 Migration](./026-effect-4-migration.md) (the exact `effect` pin) · [ADR-031 — Vendored Subtrees](./031-vendor-foundational-dependencies-as-squashed-subtrees.md) (`vendor/effect` already holds `packages/ai/`) · [ADR-034 — Placement Architecture](./034-placement-architecture-one-derivable-home-per-file.md) (D6) · [Effect conventions](../patterns/effect-conventions.md) (E1, E2, E6) · [`effect/ai` in Sovrium](../../infrastructure/ai/effect-ai.md) · [AI Service](../../infrastructure/ai/ai-service.md)

---

## Context

An app's agents need the interactions people know from an AI chat app: uploads, structured
questions, external and internal MCP, skills, streaming with tool display, citations. The founder
decided on 2026-10-13 to build them on Effect's AI modules, adopted gradually behind `AiService`.
This is what that has to replace.

**The provider layer is hand-written HTTP.** `src/infrastructure/ai/ai-service-live.ts` speaks
the OpenAI-compatible `/chat/completions` wire format and `ollama-chat.ts` speaks Ollama's native
`/api/chat`, both over `fetch` with `withFetchTimeout` and `egressRetrySchedule`. Every cloud
provider, Anthropic included, is reached through the OpenAI-compatible path at `AI_BASE_URL`.
`docs/infrastructure/ai/ai-service.md` claimed `@anthropic-ai/sdk` and `openai`; both left the
repository on 2026-09-03. `ollama@^0.6.4` stayed in `package.json` with no importer.

**The port is text in, text out.** `src/application/ports/services/ai-service.ts` carries
`ChatMessage.content: string`, a `ChatToolCall`, and a stream of `ChatChunk`s that are only
`content` or `done`. The Ollama stream issues a buffered request and emits it as one chunk.

**There are four loops, and two more paths that bypass the port.**

| Path                                 | Where                                                                     | What it does                                                                                                                                                                       |
| ------------------------------------ | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/ai/chat` + stream              | `src/presentation/api/agents/chat-tool-calling.ts`, `chat-stream.ts`      | Real tool loop, capped by `AI_CHAT_MAX_TOOL_ITERATIONS`                                                                                                                            |
| Agent-bound chat                     | `chat-routes.ts` `agentBoundChatTurn`, reused by `facts-memory-routes.ts` | Same loop, per-agent overrides                                                                                                                                                     |
| External MCP                         | `src/presentation/api/agents/mcp-status-routes.ts`                        | Never contacts the MCP server. Its only network call is a raw `fetch` to `${baseUrl}/chat/completions`, outside `AiService` and therefore outside the provider precedence resolver |
| `ai:agent` automation step           | `src/application/use-cases/automations/action-handlers/ai-agent.ts`       | Tool calls are answered `Tool "<name>" acknowledged.` by `buildToolResult`; nothing runs                                                                                           |
| Agent execution (schedule, approval) | `src/presentation/api/agents/agent-ai-call.ts` → `openai-chat-fetch.ts`   | A raw `fetch` to `/chat/completions`, which 404s against Ollama (its own docblock records the measurement)                                                                         |

The gates already exist and are not the problem: `agent-execution-gates.ts`, `approval-decision.ts`,
`agent-limits.ts`, `agent-rate-limit.ts`, `agent-activity-log.ts`, all under
`src/presentation/api/agents/`.

**What `effect/ai` offers, read from `vendor/effect/packages/effect/src/ai/`** at `effect@4.0.4`:
`LanguageModel` (`generateText`, `streamText`, `generateObject`), `Prompt` parts (`text`,
`reasoning`, `file`, `tool-call`, `tool-result`, `tool-approval-request`/`-response`),
`Response` stream parts (`text-delta`, `reasoning-delta`, `tool-params-*`, `tool-call`, `source`,
`finish`, `error`), `Tool`/`Toolkit` with Effect Schema parameters and `needsApproval`,
`EmbeddingModel`, `McpServer`. Every module is `@stability unstable`. There is **no multi-step
loop**: `generateText` resolves one round of tool calls and returns. Tool resolution defaults to
`concurrency: "unbounded"`. The provider packages live beside it
(`vendor/effect/packages/ai/{openai-compat,anthropic,openai,openrouter,...}`), are published on
npm as `@effect/ai-openai-compat` / `@effect/ai-anthropic` at 4.0.4, are MIT, and depend only on
`effect ^4.0.4`. They issue their requests on whatever `HttpClient` service the layer graph
provides. The npm package `@effect/ai` (0.37) is the Effect 3 line and is not this.

## Decision

### D1 — `effect/ai` and `@effect/ai-openai-compat` behind `AiService`, adopted gradually

The live `AiService` adapter is rebuilt on `LanguageModel` / `EmbeddingModel` from `effect/ai`,
with `@effect/ai-openai-compat` as the provider for every endpoint the adapter reaches over
`/chat/completions` today, which is every configured provider except Ollama. The port stays Sovrium's: callers never import `effect/ai`.

Gradually means each step keeps the E2E suite green on the wire the mock server already speaks:
the adapter swap is wire-identical first (same `/chat/completions` body, same `tools`, same
`response_format`), and the new capabilities of D3 arrive after it.

`@effect/ai-anthropic` is **not** installed now. Nothing in the first steps needs Anthropic's
native `/v1/messages`: today's Anthropic traffic goes through the compatible path. The parity
features that do need it (extended-thinking blocks, citations, prompt caching, PDF document
parts) belong to Phase B of the programme; the package is added, at the same exact pin, in the
change-set that first imports it.

**Not the Vercel AI SDK.** Measured on npm 2026-10-13 (`ai@7.0.138`):

- it has a **peer dependency on Zod** (`^3.25.76 || ^4.1.8`). Zod was removed from this
  repository on 2026-09-03 and is banned by lint; tool parameters would need a second schema
  system beside Effect Schema;
- it has a **hard dependency on `@ai-sdk/gateway`**, a client for Vercel's hosted gateway,
  which is egress surface the product does not use and would ship in the binary;
- it is **promise-based**: every call would cross an `Effect.tryPromise` seam with its own typed
  `catch` (E2), its own timeout (E6), and an untyped error channel on the inside.

`effect/ai` has none of the three: same schema system, no transitive egress client, and the
error, requirement and interruption channels are the ones the rest of the server already uses.

### D2 — One `AgentRuntime` owns the multi-step loop

One use-case, `src/application/use-cases/agents/agent-runtime.ts` (a directory of that name if it
grows), owns every agent turn: `/api/ai/chat` and its stream, agent-bound chat, the facts-memory
route, the `ai:agent` automation step, the schedule runner and the approval resume, and the MCP
client path. All five rows of the table above move onto it, and `openai-chat-fetch.ts`, the raw
`fetch` in `mcp-status-routes.ts`, and `buildToolResult`'s acknowledgement are deleted.

- It returns an `Effect` / `Stream` with its requirements declared and never provides a Live
  layer or runs anything (E1).
- It emits the event stream of D3. A buffered caller (automation, schedule) drains it; a
  streaming caller forwards it.
- **The loop is Sovrium's, not `effect/ai`'s**, because `effect/ai` has none. Each step is one
  `AiService` call; the step cap generalises `AI_CHAT_MAX_TOOL_ITERATIONS` and per-agent
  `agent-limits`.
- **Tools run through the existing gates and nowhere else.** The runtime resolves tool calls
  itself (`effect/ai`'s `disableToolCallResolution: true` inside the adapter), one at a time,
  in this order: allowlist and trigger permission, rate limit, limits, approval, execution, and
  an activity-log entry for every step. Approval stays Sovrium's persisted approval
  (`approval-store`): a turn that needs one ends with a `tool_result` whose outcome is
  `pending-approval`, and the approval route resumes it. `effect/ai`'s in-memory `needsApproval`
  is not used: it cannot outlive the request.
- **Tool resolution is sequential.** `effect/ai` resolves in parallel without bound by default;
  a model asking for twenty writes in one turn gets them one at a time, under the gates.
- The gates are presentation files today and a use-case may not import presentation. A2 moves
  their decision logic down (pure rules to `src/domain/`, the effectful parts to
  `src/application/use-cases/agents/`) before the runtime calls them. That move is the
  refactor auditor's to review, not a new gate.

### D3 — The `AiService` interface: message parts, stream events, cancellation

**Message parts.** `ChatMessage.content` becomes `string | ReadonlyArray<MessagePart>`, where
a string is shorthand for one text part, so no existing caller changes:

- `text` — `{ text }`;
- `image` — `{ mediaType, data }` with the bytes inline (what the user pasted);
- `file` — `{ bucket, key, mediaType, name }`, a **reference** into an operator-named bucket,
  resolved to bytes inside the infrastructure adapter only.

A file or image part goes to a cloud provider only when `ECO_AI_PROVIDER_PRECEDENCE` allows that
provider for the turn. Under `local-only`, a turn routed to a cloud provider with a file part
fails closed with `AiConfigError`; it never strips the part and answers as if it had read it.

**Stream events.** `ChatChunk` becomes:

```text
content     { delta }
reasoning   { delta }
tool_call   { id, name, arguments }
tool_result { id, name, outcome: ok | denied | failed | pending-approval, content }
elicit      { id, question, schema? }
done        { model, finishReason: stop | length | tool-limit | cancelled | error, usage? }
```

The split is by layer. `AiService.chatStream` emits only what a model produces: `content`,
`reasoning`, `tool_call`, `done`. `tool_result` and `elicit` are emitted by the `AgentRuntime`,
because only the runtime executes tools and asks the user. `elicit` is the `ask_user` tool
surfaced as an event; the turn ends on it and the user's answer opens the next one.

**Cancellation.** The stream is the unit of cancellation. Interrupting the consuming fiber (the
client disconnects, or the stop endpoint fires) interrupts the provider request, and D5 makes
that interruption abort the socket. A tool execution is uninterruptible once started, so a stop
takes effect at the next step boundary and never leaves half a write. The runtime's finaliser
persists the partial assistant message and writes the activity-log entry, and the stream ends
with `done { finishReason: cancelled }`. Stop is idempotent.

The tagged errors stay: `AiProviderError`, `AiConfigError`, `AiTimeoutError`.

### D4 — Ollama stays on its native `/api/chat`, as a Sovrium `LanguageModel`

The Ollama path keeps the daemon's native `/api/chat` and is rewritten as a small
`LanguageModel` (`LanguageModel.make`) over the bounded `HttpClient` of D5. It does not move to
Ollama's OpenAI-compatible `/v1` through `@effect/ai-openai-compat`.

- **Context size.** Ollama's compatibility page says "the OpenAI API does not have a way of
  setting the context size for a model"; changing it means a Modelfile and `ollama create`
  (docs.ollama.com/api/openai-compatibility, read 2026-10-13). An agent loop that carries tool
  results needs `options.num_ctx`, which only the native endpoint takes.
- **`keep_alive`.** How long the model stays resident in memory is an operator lever with a
  direct energy and RAM cost. It exists on the native endpoint and is absent from the
  compatibility page.
- **One base URL.** `openai-chat-fetch.ts` records a measurement against a real Ollama: with
  `OLLAMA_BASE_URL=http://host:11434` the native chat and the `/api/tags` reachability probe
  answer 200 and `/chat/completions` 404s; with `.../v1` it is the reverse, and `/api/health`
  reports Ollama unreachable while chat works. Moving to `/v1` would need a second variable or
  a probe rewrite, for no capability gained.
- **Streaming.** The native endpoint streams NDJSON with tool calls. The rewrite replaces
  today's one-chunk imitation of a stream.

The plan asked to decide by re-running `specs/ai/eco-routing.spec.ts` on both endpoints. Only
one can run: the mock AI server serves `/ollama/api/chat` and no `/ollama/v1/*`, so the `/v1`
variant has nothing to answer it. The decision rests on the capability evidence above. **The
criterion for revisiting it**: Ollama's compatible endpoint gains a context-size control and
`keep_alive`, at which point the probe can be repointed and the custom provider deleted. Until
then, `eco-routing.spec.ts` green on the native `LanguageModel` is an exit criterion of A2.

### D5 — The `HttpClient` egress rule: one bounded layer, and a lint that confines the rest

Rule E6 says every egress has a timeout that aborts, and for `fetch` that is `withFetchTimeout`
because `Effect.timeout` cannot cancel a promise. **For `HttpClient` the asymmetry inverts.**
`HttpClient.make` (`effect/http/HttpClient.ts`) creates an `AbortController` per request and calls
`controller.abort()` when the request fiber is interrupted, and it registers the response so an
abandoned body is aborted too. A timeout applied to the client therefore closes the socket.

What cannot be linted is the request site: the provider packages build their requests inside
`node_modules`. What can is the **provision** site, because a fetch-backed `HttpClient` is
constructed in one way only, `FetchHttpClient.layer`. So:

- **One bounded layer**, `boundedHttpClientLayer`, in
  `src/infrastructure/egress/bounded-http-client.ts` (written by A2; the name and location are
  fixed here). It is `FetchHttpClient.layer` plus:
  - a per-request deadline through `HttpClient.transform` + `Effect.timeout`, mapped to a typed
    timeout error. The value is the caller's deadline when it has one, else the existing
    defaults (`DEFAULT_CHAT_REQUEST_TIMEOUT_MS`, `STREAM_HEADERS_TIMEOUT_MS`), which move from
    `ai-service-live.ts` to the layer's options;
  - `HttpClient.retryTransient` with `egressRetrySchedule()` for requests that have not begun
    streaming a body. A streamed request is never retried after its first byte, and an MCP
    `tools/call` is never retried;
  - a default `FetchHttpClient.RequestInit` of `{ redirect: 'manual' }`, the same default as
    `withFetchTimeout`. A configured AI endpoint may follow redirects, as it does today.
- **A streamed body also needs an idle deadline that fails**: `Stream.timeoutOrElse` into a
  failing stream. `Stream.timeout` is not acceptable: it ends the stream silently, so a
  truncated reply reads as a complete one.
- **Enforcement, landed with this ADR**: ESLint `sovrium/no-unbounded-http-client`
  (`eslint/rules/no-unbounded-http-client.ts`, scoped in `eslint/effect-invariants.config.ts`
  over `src/**` and `scripts/**`) fails any import of `FetchHttpClient` outside
  `src/infrastructure/egress/**`. The one path exempted by name is the OTLP exporter in
  `src/infrastructure/telemetry/observability-runtime.ts`, which provides `FetchHttpClient.layer`.

Operator-declared MCP server URLs still go through `validateOutboundUrl` before the
client is given them. The bounded layer bounds time, not destination.

### D6 — The `ai` / `agents` / `mcp` slugs: keep three, redraw the line by what runs a loop

The layout law is the toolchain owner's to keep, so this is decided here rather than escalated:

| Slug     | Holds                                                         | Examples                                                                                                                               |
| -------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `ai`     | One model call, no loop and no conversation                   | the provider adapters and the port, embeddings, RAG, AI fields, the one-shot `ai:*` actions, transcription                             |
| `agents` | Anything with a loop or a conversation                        | `AgentRuntime`, chat turns and their stream, tools and gates, approvals, conversations, memory, the MCP **client** as an agent uses it |
| `mcp`    | Sovrium's MCP **server**, a transport over tables and actions | `src/presentation/api/mcp/**`                                                                                                          |

Infrastructure has no `agents` child and does not get one: `src/infrastructure/ai/` holds every
AI wire protocol, the MCP client of A3 included (`src/infrastructure/ai/mcp-client/`).

Both `ai -> agents` and `agents -> ai` rows of `API_CROSS_SLUG_EDGES` exist because one feature,
the chat turn, is split across the two slugs. Under this line the chat-turn machinery (tool
calling, stream, activity log, rate limiter, conversation store) belongs to `agents`, and
`/api/ai/chat` keeps its URL with a thin route under `api/ai/` that calls the `AgentRuntime`
use-case, which is a downward arrow and not a cross-slug edge. Both rows are deleted in the A2
change-set that empties them. A third slug merge was considered and rejected: `mcp` serves
humans' tools to outside agents, and none of its files take part in an agent turn.

**Drained (2026-10-13).** The move was done as a pure relocation, with no logic change and no
URL change: every chat-turn file of `src/presentation/api/ai/` moved to
`src/presentation/api/agents/`, the chat, stream, stop, approval, elicitation, conversation,
branch, facts-memory and MCP-status routes included, because each imports the turn machinery
and a thin `api/ai/` route over it would have been a fresh `ai -> agents` edge until the
`AgentRuntime` use-case exists. The RAG routes went with them: they authorise through
`agent-trigger-guard` and filter hits through the chat's read scope, both of which need a
use-case and so cannot live in `api/runtime/`. RAG's pipeline (embeddings, sync, search) stays
`ai` below the presentation layer. The anonymous AI limit, shared by chat and transcription and
built on `infrastructure-process`, moved to `api/middleware/`. `api/ai/` now holds the
one-call surfaces: attachments and transcription. Both rows of `API_CROSS_SLUG_EDGES` are
deleted.

### D7 — Risks and the pin

- **Unstable modules stay behind the port.** `effect/ai/*` and `@effect/ai-*` are imported only
  under `src/infrastructure/ai/**`. The port, the runtime and every caller speak Sovrium's
  types (`ChatMessage`, `MessagePart`, the D3 events, `ChatToolDefinition`). A breaking change
  upstream therefore touches one directory, and the adapter's unit tests plus the AI specs are
  the regression net. **Enforcement** (the first import landed with A2), two mechanisms
  because each sees what the other cannot:
  - **Effect Diagnostics** (`tsconfig.tsgo.json`): `unstableApiUsage` is allowed for
    `effect/ai`, `effect/http` and `@effect/ai-openai-compat` only in the override over
    `src/infrastructure/ai/**/*.ts`, and fails the gate everywhere else, `scripts/` and
    `specs/` included. It fires on a USE of an `@stability unstable` symbol, not on the
    import: measured with probe files, a type-only import, a re-export and an imported value
    that is never called all pass it. It also runs only over the whole project (~3 min);
    `--file` mode resolves `tsconfig.json`, which loads no plugin, and checks nothing.
  - **ESLint `no-restricted-imports`** (`UNSTABLE_AI_PATTERNS` in
    `eslint/infrastructure.config.ts`): `effect/ai`, `effect/ai/*`, `@effect/ai-*` and their
    subpaths are refused in every `src/` block, and lifted by one block over
    `src/infrastructure/ai/**`. It refuses the import itself, type-only and re-export
    included, per file and in the editor. Pinned by `eslint/infrastructure.config.test.ts`,
    which runs the resolved rule over each refused shape. It does not reach `scripts/`,
    `specs/` or test files (`eslint/testing.config.ts` re-declares the rule last for them);
    there the diagnostic is the only guard, and a type-only import passes.
- **Exact pin in lockstep with `effect`.** `@effect/ai-openai-compat` is pinned exactly at the
  `effect` version (4.0.4 today) and bumped in the same commit, per the
  [Dependency Bump Checklist](../../infrastructure/dependency-bump-checklist.md). The vendored
  `vendor/effect` subtree already contains `packages/ai/`, so its source is readable at the
  pinned tag with no new subtree.
- **Upstream may move a module out of `unstable` and change it.** The review date below is the
  checkpoint; a release note that stabilises `effect/ai` is the trigger to re-read D1 and D7.
- **The four-loop migration is behaviour-bearing.** A0's specs assert side effects (a row
  written, a fixture request received) rather than `body.reply` being defined, which is what
  makes the migration checkable.

## Consequences

- One loop, one set of gates, one activity log, one cancellation semantics for every surface
  that runs an agent.
- `ai:agent` tools and the external MCP route do what their names say.
- Every model call, the agent execution path included, goes through `AiService` and therefore
  through the provider precedence resolver (R3).
- The dependency tree gains `@effect/ai-openai-compat` (in the binary once A2 imports it) (about 590 KB unpacked on npm, MIT, no
  transitive dependency) and loses `ollama` and its transitive `whatwg-fetch`.

## Implementation order

The dependency and the lint rule come first; then `boundedHttpClientLayer`, the adapters, the port of
D3 and `AgentRuntime` with the five paths on it; then the MCP client over Streamable HTTP
(`src/infrastructure/ai/mcp-client/`), on the bounded layer.

## Review

2027-04-13, or earlier when `effect/ai` leaves `unstable`.
