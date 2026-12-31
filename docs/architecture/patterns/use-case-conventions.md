# Use-case conventions — name, signature, shape

**Status**: in force for new code. Some existing exports do not follow it yet.

**Scope**: every exported function and Effect program under `src/application/use-cases/`. The
Effect contract those programs run under (declare `R`, never `run`/`provide`, `tryPromise` with a
typed `catch`, scoped resources, sanitized errors, logged swallows) is
[effect-conventions.md](./effect-conventions.md) E1–E6 and is not restated here; this page is the
part that is a CONVENTION rather than a defect class — how a use-case is named, typed and shaped,
so a reader can find one by the verb they are looking for and read its contract off its
signature.

---

## Rationale

The audit measured the application layer with one question: _could a reader predict how the next
use-case looks?_ It could not. 41 function exports in 18 files were PascalCase (`ListFavorites`,
`GetActivityById`, five `BuildFormsList…`) against camelCase verbs everywhere else; 25 exports
carried a `*Program` suffix against verb names elsewhere; 39 named `Effect.fn` stood against 733
`Effect.withSpan`; return types were explicit in some files and inferred in others; and the
invitation family returned Promises from an Effect layer. None of these is a bug on its own. All
of them together mean the same program is spelled four ways, and in this codebase PascalCase
already MEANS something — a class, a `Context.Service` tag, a schema, a type — so `ListFavorites`
reads as a tag at every call site.

## The four rules

### U1 — An exported use-case is a camelCase VERB

`listFavorites`, `getActivityById`, `authorizeBatchUpdateRules`. Never PascalCase, never a noun,
never a `*Program` suffix on new code (the suffix says what every export in the directory
already is).

```ts
// ✅
export const listFavorites = Effect.fn('admin.list-favorites')(function* (userId: UserId) { … })

// ❌ reads as a Context tag or a schema at the call site
export const ListFavorites = Effect.gen(function* () { … })
// ❌ the suffix carries no information in use-cases/
export const favoritesProgram = …
```

### U2 — An exported program states `Effect.Effect<A, E, R>`

The return type of an exported program is written, not inferred. The signature IS the contract a
route, a CLI verb or another use-case composes against: what it yields, which tagged errors it can
fail with, which ports it needs. An inferred type moves silently when a body changes, and a
reviewer reading the diff sees no contract change while the caller's `R` grew a port.

```ts
// ✅
export const collectPageView = (
  input: PageViewInput
): Effect.Effect<void, AnalyticsWriteError, AnalyticsRepository> => …

// ❌ the contract is whatever the body happens to infer today
export const collectPageView = (input: PageViewInput) => Effect.gen(function* () { … })
```

`Effect.fn` programs state the same thing by annotating the generator,
`function* (input): Effect.gen.Return<A, E, R> { … }` (the Effect 4 helper type for a generator's
yields and result), whenever the inferred type is not already what the caller should rely on.

### U3 — New code uses `Effect.fn('<slug>.<verb>')`

`Effect.fn` names the span AND the function in one place; `Effect.withSpan` piped on at the end is
legal (both satisfy `Effect Span Census`) but is the older spelling and is not added to new files.
The span name is `<slug>.<kebab-verb>`, the slug being the directory's.

### U4 — No Promise-returning use-case

A use-case returns an `Effect`. An `async` export in `use-cases/` cannot be interrupted, cannot be
traced under the request span and cannot have its failures typed — the invitation family (12
`async` exports) is the standing example. A Promise boundary belongs
to the caller that owns a runtime (a route through `runHandlerEffect`, a CLI verb through its
runner), never inside the layer.

## Thin routes (ADR-072)

A route reads the request, calls ONE use-case, and shapes the answer. Repository access,
authorisation verdicts and orchestration live in the use-case, so the HTTP door, the CLI, MCP
and automations share one implementation and authorisation happens once (ADR-054). The target
shape is `presentation/api/tables/record-template-routes.ts`:

```ts
// ✅ validate, then one use-case, run and shaped by the runtime helpers
async function handleTemplatesDue(c: Context, app: App): Promise<Response> {
  if (!isInternalSchedulerRequest(c)) return internalSchedulerNotFound(c)
  const parsed = await validateRequest(c, templatesDueRequestSchema)
  if (!parsed.success) return parsed.response
  return runHandlerEffect(
    c,
    respondWith(c, runDueTemplates(app, new Date(parsed.data.at)), templatesDueResponseSchema)
  )
}

// ❌ the route is the use-case: it yields a repository and decides
const handler = (c: Context) =>
  Effect.gen(function* () {
    const repo = yield* RecordRepository
    const row = yield* repo.findById(c.req.param('id'))
    if (row.ownerId !== session.userId) return c.json({ error: 'not found' }, 404)
    …
  })
```

`runHandlerEffect` (`presentation/api/runtime/run-effect.ts`) runs the program under the request's
layer and sanitises every failure (E5); `respondWith` encodes the success through the response
schema, so a route never hand-builds the envelope. Infrastructure BEHAVIOUR a use-case needs comes
through a port ([ports-for-route-behaviour.md](./ports-for-route-behaviour.md)).

Held by `sovrium/no-repository-in-route` over `src/presentation/api/**`: a value-imported
`*Repository` tag put to work in a route (`yield* Tag`, `Tag.use(…)`, `Tag.pipe(…)`,
`Effect.service(Tag)`, `Effect.flatMap|andThen|map|tap(Tag, …)`) fails;
`Effect.provideService(Tag, live)` is composition and is not reported. It landed frozen in
`eslint-suppressions.json` (stage C, 2026-12-06) and the thin-routes lanes drained it the same day:
it is enforced at ZERO baseline, so no suppression may be added.

## What is NOT a use-case

A module in `use-cases/` that imports no `effect`, no port, no `@/infrastructure`, no driver and no
host API (`node:*`, `Bun.*`, `process.env`) is domain logic in the wrong layer — decision-tree step 3
of [the layout law](../../../.claude/rules/layout.md) sends it to `src/domain/`. Do not add one.
`Layout Drift` reports the standing ones as `pure-logic-in-application` (report-only until its count reaches zero,
which moves the import-graph leaves first, each with the co-located test ADR-010 requires there).
A pure helper co-exported beside an Effect program (`tables/table-operations.ts`) is the same
finding at file granularity: move the helper, keep the program.

## Enforcement

| Rule        | Held by                                                                                                                                                                                     | Status                                                                                                                                                                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| U1          | `sovrium/use-case-export-naming` (`eslint/rules/use-case-export-naming.ts`): an exported function, `Effect.gen`/`Effect.fn` program, or `: Effect.Effect<…>`-annotated value named `^[A-Z]` | ENFORCING — `error` over `src/application/**` (`eslint/infrastructure.config.ts`, Block C1b) since W5-B2 renamed the 41 exports                                                                                                                                                             |
| U2          | Review, plus `Declaration Emit` for the exported surface                                                                                                                                    | Not mechanical: an "explicit return type on exported Effect" rule needs type information to tell an Effect from any other return, and `@typescript-eslint/explicit-module-boundary-types` would also demand it on every pure helper. Revisit if U1's rule is extended with the typed config |
| U3          | `Effect Span Census` (every export opens a span, either spelling)                                                                                                                           | The span is enforced; the SPELLING is convention                                                                                                                                                                                                                                            |
| U4          | `sovrium/no-effect-run-in-application` catches the `run*` half; an `async` export is review                                                                                                 | Partly mechanical                                                                                                                                                                                                                                                                           |
| Thin routes | `sovrium/no-repository-in-route`, zero baseline                                                                                                                                             | ENFORCING at zero baseline since stage C (ADR-072, 2026-12-06); no site stands                                                                                                                                                                                                              |
| Placement   | `Layout Drift` `pure-logic-in-application`, `loose-use-case`                                                                                                                                | Report-only until W5-B2 and W5-B1                                                                                                                                                                                                                                                           |

## Common pitfalls

- **Moving a guard behind the parsing.** Pulling a route's guard into its use-case usually puts it after
  the body is parsed, so a request wrong in both ways answers 400 where it answered 404 or 401, which
  tells a caller the address exists. Compare the order of guard and parsing before and after; when it
  changed, keep the early guard in the route, as `handleTemplatesDue` above does.
- **Renaming without the call sites.** A PascalCase export renamed in its file and not in the
  route that imports it is a type error — good — but a rename that also touches the span name
  changes a trace a dashboard may key on. Keep the span string stable in a pure rename.
- **`Effect.fn` with no span name.** `Effect.fn(function* …)` is legal Effect and invisible to the
  span census's spelling of a name; always pass `'<slug>.<verb>'`.
- **A suffix as a namespace.** `fooProgram`, `fooUseCase`, `fooEffect` — the directory already
  says all three.

## Related

- [effect-conventions.md](./effect-conventions.md) — E1–E6, the defect classes
- [`.claude/rules/layout.md`](../../../.claude/rules/layout.md) — where a use-case goes
- [ADR-010](../decisions/010-testing-trophy-strategy.md) — why a pure module moved to the domain needs a test
