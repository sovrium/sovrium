# Total Dispatch and Error Classification

> **Category**: non-total mapping over a type the compiler was never asked to check exhaustively.
> **Status**: partially enforced (see [Enforcement](#enforcement)).
> **Scope**: every layer that maps a type to a behaviour.

## The category, named

A **non-total dispatch** is a mapping from a type to a behaviour where the compiler was never
asked to prove every member of the type has an answer — so unlisted members fall into a
`default`, an `else`, or an `??` fallback.

The point is not the fallback. The point is that **somebody must decide what the
fallback means**: a default arm that was never decided tends to hide a failure rather than
surface it.

Non-totality is invisible in review. The code reads as complete: every branch present is
correct, and the missing branches are missing. It is also invisible in tests, because a test
suite enumerates the cases someone thought of — the same set the dispatch enumerates.

## Evidence: six instances, one shape

| #   | Site                                                                                  | Mapping                              | The rule there                                                                             |
| --- | ------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------ |
| 1   | `src/infrastructure/telemetry/sentry-envelope.ts`                                     | `Error` → wire payload               | Walks `cause`, so the root cause reaches the error backend **and** the log.                |
| 2   | `src/presentation/api/tables/error-helpers.ts`                                        | error → HTTP status                  | An infrastructure fault answers **500**, never 404.                                        |
| 3   | `src/presentation/islands/crud-form-island/` (3 sites)                                | `field.type` → widget / omit-rule    | Every one of the 49 field types has a row.                                                 |
| 4   | `src/infrastructure/database/table-queries/mutation-helpers/create-record-helpers.ts` | driver error → violation class       | One class per violation, the same on both engines: a real conflict is 409, a CHECK is not. |
| 5   | `src/presentation/api/tables/comment-create-handler.ts`                               | comment error → response             | A refusal answers as a refusal.                                                            |
| 6   | `src/presentation/api/middleware/validation.ts`                                       | `ValidationError['_tag']` → response | Every kind is listed; the default is guarded.                                              |

The lint rule written for this pattern also reads `src/presentation/api/tables/error-handlers.ts`,
which maps the literal string `'Record is not deleted'` to a 400.

### The through-line

Instances 2, 4, 5 and 6 are all **error → HTTP status**. That is not a coincidence. HTTP status
is the highest-leverage non-total dispatch in the system, because a wrong status is believed by
two audiences at once: the caller, who changes behaviour, and monitoring, which decides whether
a human is woken up. A 500 misreported as 404 is not a cosmetic error — it is a **silenced
alarm**.

## Rule 1 — HTTP status must derive from a tag, never from message text

`error.message` is prose. It is written for a human, pinned by no test, and reworded by any
refactor. Deriving a status code from it couples a machine contract to English.

### Worked example: the 404 that hid a database failure

An error class that means both _"this record is absent"_ and _"the driver raised"_ cannot be
classified by its name. Sovrium answers **404 for authorization denials** (standing rule S1,
anti-enumeration), so an infrastructure fault read as a denial would be a **non-alerting 404**.

`isAuthorizationError` therefore **excludes the driver-originated half first**, which makes every
check after it sound:

```ts
// src/presentation/api/tables/error-helpers.ts
export const isAuthorizationError = (error: unknown): boolean => {
  // An infrastructure fault is never an authorization denial, whatever
  // wrapper class carries it.
  if (isDriverOriginatedFailure(error)) return false
  // ... whatever survives provably never reached the database
}
```

Ordering is the contract. Everything below the guard is safe **by construction**, not by
inspection. The site carries a stated exemption in `eslint/total-dispatch.config.ts`, and the lint
rule holds every other one.

## Rule 2 — `as const satisfies Record<K, V>` is the house idiom

When you map a union to behaviour, write a **table the compiler must prove is complete**:

```ts
const FIELD_TYPE_BEHAVIOR = {
  'single-line-text': TEXT_SENDS_EMPTY,
  integer: TEXT_OMITS_EMPTY,
  // ... every member
} as const satisfies Record<FieldType, FieldTypeBehavior>
```

Adding a member to `FieldType` now **breaks this file at compile time**, forcing an explicit
decision instead of a silent fall-through to a text box that posts `''` and 500s in production.

**Two reference implementations. Read these before writing a third:**

| File                                             | What it makes total                                                                                                               |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `src/presentation/design/field-type-behavior.ts` | 49 field types → widget + omit-rule. Also shows a _coarser_ intermediate type (`FieldWidget`) so two views cannot drift per type. |
| `src/domain/errors/driver-failure.ts`            | dialect → driver markers, and constraint class → HTTP status. Also shows the open-axis discipline below.                          |

### Prefer the table to a `switch`, and the lint config already agrees

The implementer started with `switch` + `never` arms. A 10-case switch trips
`complexity: ['warn', { max: 10 }]` and `max-lines-per-function` (60 in several scopes) under
`--max-warnings 0` — so the exhaustive switch **fails the build**.

A `Record<K, V>` lookup is equally exhaustive at **cyclomatic complexity 1**.

This is worth stating plainly: the existing lint configuration already pushes toward the better
construct. Do not fight it with `eslint-disable`; take the hint and write the table.

Use an exhaustive `switch` with a `never` arm when arms need **control flow** (early return,
`throw`, `yield*`) rather than a value. Below ~8 arms it stays under the complexity budget.

## Rule 3 — Close what you can; make the open axis fail safe

**This is the actually-useful lesson. It is not "make everything total".**

Some axes cannot be closed. Database drivers emit an unbounded, versioned set of result codes;
no table over them can ever be complete. `driver-failure.ts` is therefore total on **two** axes
and deliberately open on a **third**:

| Axis                             | Total?                | Mechanism                                                                                                                                             |
| -------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dialect (`postgres` \| `sqlite`) | **Yes**               | `satisfies Record<DatabaseDialect, DialectDriverMarkers>` — a new engine breaks the file, so it cannot silently inherit another engine's assumptions. |
| Constraint class → HTTP status   | **Yes**               | `satisfies Record<ConstraintViolationClass, ErrorCode>` — a new class has no status until someone gives it one.                                       |
| Driver result code → class       | **No, and cannot be** | Drivers emit codes we have never seen.                                                                                                                |

The open axis is made safe by **where its default lands**:

```
- `operator` — the driver raised, and it is not the caller's fault ... OR we do not
  recognise the code at all. This MUST surface as 500 so monitoring alerts, and must
  never be disguised as a 404. The unmatched-code DEFAULT lands here deliberately:
  an unknown failure belongs on the safe, alertable side.
```

An unrecognised code becomes an **alertable 500**, never a guessed 404 or 400. The open axis
degrades toward _"a human finds out"_, which is the only defensible default for a set you do not
control.

Applied to a deliberate dialect asymmetry: SQLite reports both `no such table` and `no such
column` as `SQLiteError` with `errno: 1` and no distinguishing code. Rather than separate them by
message text, SQLite's undefined-column stays on the `operator` default — an alertable 500 rather
than a 400 that could swallow a dropped table. **When you cannot discriminate, fail toward the
alarm.**

### Corollary: allowlist, never denylist, at an open boundary

Codes meaning _"the caller sent this"_ (→ 4xx) are an **allowlist**:

```ts
const POSTGRES_CALLER_INPUT_SQLSTATES = {
  '42703': 'undefined-column',
} satisfies Record<string, CallerInputRejectionClass>
```

A denylist ("anything that isn't an operator code is caller input") inverts the failure
direction: the day Postgres adds a code, a new **operator** fault is silently demoted to a 400
and stops paging anyone. The allowlist shape structurally guarantees that unclassified codes —
`42P01` undefined_table, class `08` connection exceptions, class `53` insufficient resources —
keep falling through to `operator`/500.

**Rule of thumb: enumerate the side that is safe to get wrong.** Getting an allowlist wrong
produces a noisy 500. Getting a denylist wrong produces silence.

## What is NOT mechanically enforced

1. **`if`/`else if` chains over a union.** Detecting that a chain is non-total requires dataflow
   analysis plus type information. A syntactic approximation would fire on most conditionals in
   the codebase. **Reviewer's job.**
2. **Prose classification laundered through a local or helper.** The lint rule is syntactic. It
   reads `error.message.includes(…)` and one-hop locals named `errorMessage`/`errorString`; a
   message destructured by a helper is a plain string to it. **Reviewer's job**: the maintainers
   keep the list of sites this review reads.
3. **Third-party errors at a storage boundary.** S3 `NoSuchKey` and filesystem `ENOENT` carry no
   discriminant Sovrium controls, so `isNotFoundError`
   (`src/presentation/api/runtime/error-sanitizer.ts`) reads their name and message. A tagged
   failure type on the adapter is what replaces such a reading.

## Enforcement

| Mechanism                                                     | Location                                                                                       | Catches                                                                                                                                                                                                            |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sovrium/no-error-classification-by-prose` (custom rule)      | `eslint/rules/no-error-classification-by-prose.ts`, wired in `eslint/total-dispatch.config.ts` | `error.message.includes(…)`, `String(error).includes(…)`, `err.name === 'Literal'`, `/re/.test(error.message)`, `switch (error.name)`, and one-hop `errorMessage`/`errorString` locals — in `src/presentation/**`. |
| `@typescript-eslint/switch-exhaustiveness-check` (type-aware) | `eslint/total-dispatch.config.ts`                                                              | A `switch` over a union that does not enumerate every member — **even when a `default` is present** (`considerDefaultExhaustiveForUnions: false`).                                                                 |
| `satisfies Record<K, V>`                                      | Author discipline                                                                              | Everything the two rules cannot see. This is the primary artifact.                                                                                                                                                 |

Both rules ship at **`error`** with explicit, itemised exemptions. `--max-warnings 0` in the quality
pipeline means a `warn` level would fail the build identically, so `warn` is not a softer setting in
this repo.

> **Why a custom rule instead of `no-restricted-syntax`.** That is a single rule key and ESLint
> flat config is **last-write-wins per file**. Four configs already set it, and
> `eslint/ui-components.config.ts` already hand-copies seven array-mutation guards for exactly
> that reason. A fifth block for `src/presentation/**` would have silently dropped those guards.
> A distinct rule key composes additively.

## Do not "converge" `src/domain/errors/` on `Data.TaggedError`

This was assessed and **rejected**, for a security reason rather than inertia. The full reasoning
lives in the header of `src/domain/errors/index.ts` — read it before proposing the change.

In short: `Data.TaggedError` gives every instance a `toJSON()` that **spreads its own args,
including `cause`**. On a database error, `cause` holds the raw driver error, whose message is
drizzle's `Failed query: SELECT … FROM "tasks" WHERE …`. Adding that serializer to the hottest
error path would put that text one `c.json` away from a caller, which standing rule **S4** refuses.
It also interacts with `error-sanitizer.ts`'s `extractActualError`, which
branches on the _presence_ of `toJSON`.

The payoff would have been ten `eslint-disable` escapes and a `_tag` that nothing reads —
`sanitizeError` classifies these by walking the `cause` chain, never by tag.

**Totality and tagging are not the same goal.** This pattern asks for _a discriminant the
compiler checks_, not for a particular library's error base class.

## Checklist

When you write a mapping from a type to a behaviour:

- [ ] Is the key a union? If yes, use `as const satisfies Record<Union, T>`.
- [ ] If the key is **unbounded** (driver codes, third-party error names), which side does the
      default land on? It must be the **alertable** side.
- [ ] If you are classifying caller-vs-operator fault, is the caller side an **allowlist**?
- [ ] Are you deriving an HTTP status from `message`/`name`/`String(error)`? Use a `_tag`, a typed
      class, or a result code.
- [ ] Does a new union member **break the build**? If not, it is not total — a passing test suite
      is not evidence.

## Related

- `docs/architecture/patterns/error-handling-strategy.md` — error envelope and sanitizer contract
- `docs/architecture/patterns/pre-launch-security-checklist.md` — standing rules S1 (404
  anti-enumeration) and S4 (no raw driver text to callers)
- `docs/architecture/patterns/smart-e2e-detection-strategy.md` — why the campaign's blast radius
  was mis-sized
