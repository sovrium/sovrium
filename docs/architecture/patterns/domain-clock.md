# The domain clock: "now" is a parameter

**Status**: in force ([ADR-072](../decisions/072-thin-routes-and-ports-for-route-behaviour.md)),
enforced by `sovrium/no-domain-clock` at zero baseline.

**Scope**: every non-test file under `src/domain/`.

---

## Rationale

A domain function is pure: the same input gives the same answer. One that reads `new Date()` is
not, and the cost is concrete:

- **A missing value reads as "now".** `createdAt ? toISOString(createdAt) : new Date().toISOString()`
  reports a record with no creation time as created this instant. Nothing fails; the answer is
  wrong and looks right. The audit found that shape in the record transformer and the display
  formatter.
- **The dev clock cannot move it.** `SOVRIUM_DEV_CLOCK` pins "now" for previews and specs through
  `serverNow(env)` (`src/domain/models/process-env/dev-clock.ts`); a function that reads the real
  clock ignores the pin.
- **The test cannot pin it.** A unit test of a clock-reading function asserts around the clock, or
  not at all.

## The rule

The caller decides what "now" is and passes it in.

```ts
// ✅ now is a parameter; a missing value stays missing
export const toRecordTimestamps = (row: Row): RecordTimestamps => ({
  createdAt: row.createdAt === undefined ? undefined : toISOString(row.createdAt),
})

export const isExpired = (expiresAt: Date, now: Date): boolean => expiresAt <= now

// ✅ the caller reads the clock: an expiry is judged on the REAL time
const expired = isExpired(link.expiresAt, new Date())

// ✅ "today", as the reader sees it, follows the dev clock
const env = yield * ProcessEnv
const clock = relativeDateClockAt(serverNow(env), instanceZoneId(env))

// ❌ the domain reads the clock
export const isExpired = (expiresAt: Date): boolean => expiresAt <= new Date()

// ❌ a missing value reported as now
createdAt: createdAt ? toISOString(createdAt) : new Date().toISOString()
```

**Which clock the caller reads depends on the question.** `serverNow(env)` is for what a reader calls
"now": relative-date filters, `$now` prefills, clock formulas, the activity timeline. Sessions, tokens,
bans, links and scheduled firing times use the real clock, which the dev clock never moves: a pinned
"now" passed to an expiry check would keep an expired link alive, or refuse a valid one.

Where the caller is an Effect program, `DateTime.now` (Effect's clock service) is the other
sanctioned source; it is testable with `TestClock`. Either way, the read happens in
`application/` or `infrastructure/`, never in `domain/`.

**What is not a clock read**: `new Date(value)` parses or copies a value; `Date.parse(text)` parses.
A browser script the domain GENERATES as a string (consent banners, a countdown) reads the
visitor's clock at run time, in the browser; the string is not a call and is never reported.

## Enforcement

| Rule                        | Held by                                                                                                                                 | Status                                                                 |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| No clock read in the domain | `sovrium/no-domain-clock` (`eslint/rules/no-domain-clock.ts`): `new Date()` with no argument, `Date()`, `Date.now()` in `src/domain/**` | ENFORCING at zero baseline (four sites frozen 2026-12-05, all drained) |
| The one exception           | `src/domain/models/process-env/dev-clock.ts` (`serverNow`), ignored by file in `eslint/architecture-shapes.config.ts`                   | permanent: its job is to read the clock                                |

Not seen: `performance.now()`, and a clock reached through an alias (`const D = Date; D.now()`).

## Common pitfalls

- **Defaulting a parameter to the clock.** `(now: Date = new Date())` is still a clock read inside
  the domain, and the rule reports it. Make `now` required.
- **Fixing the fallback by deleting it.** When a timestamp is missing, say so in the return type
  (`string | undefined`) and let the caller decide; the spec for the records API pins that a
  missing or unparseable timestamp is not reported as now.

## Related

- [`effect-conventions.md`](./effect-conventions.md): `Effect.DateTime` for dates (Coding Standards)
- [`docs/architecture/layout.md`](../layout.md) § Shapes to refuse
