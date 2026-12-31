# Kernel parsers: one helper per concern

**Status**: in force from 2026-12-05 ([ADR-072](../decisions/072-thin-routes-and-ports-for-route-behaviour.md)).
The email half is enforced; the JSON, URL and `canonicalJson` helpers exist, and the hand-rolled
sites drain onto them by layer, following the [migration guide](#migration-guide-json-and-url) below.

**Scope**: every place in `src/` that checks or finds an email address, parses JSON or a URL
from text it does not trust, or serialises a value canonically for hashing.

---

## Rationale

`src/domain/kernel/` exists so that a concern has ONE helper:

- **Email**: `isValidEmail` caps the length before the pattern runs, so checking an address costs
  the same whatever the input, and every caller agrees on what an address is.
- **JSON** and **URL**: text the engine does not trust is parsed by a function that never throws,
  so a caller decides what "not JSON" means instead of catching it.
- **Canonical JSON**: signature evidence hashes the `kernel/format` copy, so there is one
  spelling of a value.

Every copy is a place a fix does not reach. The kernel's helpers are pure and import nothing,
so they are safe from every layer and from the browser (eco rule R2, security rule S4).

## Email

| To                                                        | Use                                                               | From                                        |
| --------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------- |
| check that a value is one address                         | `isValidEmail(value)`                                             | `@/domain/kernel/sanitize/email-validation` |
| check a bare mailbox (no display name)                    | `isBareMailbox(value)`                                            | same                                        |
| check one mailbox, display name allowed                   | `isSingleMailbox(value)`                                          | same                                        |
| find the addresses in free text                           | `findEmailAddresses(text)`, `firstEmailAddress(text)`             | `@/domain/kernel/sanitize/email-redaction`  |
| redact the addresses in free text                         | `redactEmailAddresses(text)`, `redactEmail(address)`              | same                                        |
| check an address in a browser script the engine generates | rebuild from `EMAIL_PATTERN_SOURCE` and cap at `MAX_EMAIL_LENGTH` | `email-validation`                          |
| validate an address in a schema                           | `Schema.String.check(…)` with a filter calling `isValidEmail`     | same                                        |

```ts
// ✅ the kernel decides, length-capped before any pattern runs
import { isValidEmail } from '@/domain/kernel/sanitize/email-validation'
if (!isValidEmail(payload.email)) return refuse('email')

// ✅ the one bounded finder
import { firstEmailAddress } from '@/domain/kernel/sanitize/email-redaction'
const to = firstEmailAddress(message)

// ❌ a private validator: unbounded on untrusted input, and its own idea of an address
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) return refuse('email')

// ❌ a private finder: unanchored, scans every start position
const to = message.match(/\S+@\S+\.\S+/)?.[0]
```

**Not an address check, and not this rule's business**: an autolink detector
(`<a@b>` in markdown), a test of an address's SUFFIX (`/@[^@]*\.invalid$/`), a URL's
credentials, a scoped package name. `sovrium/no-email-regex` does not report those shapes.

**Allowances** are by file, each with a reason, in `eslint/architecture-shapes.config.ts`: the two
kernel modules themselves; the data-table cell's anchored `mailto:` hint (`EMAIL_SHAPE`), kept
local so the island's eager payload does not grow, and which decides only whether a cell draws a
link; the seed reader's `@user:<address>` pattern, until it is swapped onto `isValidEmail` (the
`domain-model-seed → domain-kernel` boundaries edge is already open for that swap).

## JSON, URL and canonical JSON

| Concern                               | Use                                                                                                                          | From                                              |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| parse JSON from text you do not trust | `parseJsonText`, `parseJsonOr`, `parseJsonRecord`, `parseJsonWithoutPrototypeKeys`                                           | `@/domain/kernel/format/json-text`                |
| parse JSON when the shape matters     | `Schema.decodeUnknownOption(Schema.fromJsonString(S))(text)` (or `decodeUnknownEffect` / `decodeUnknownExit`), never islands | `effect`                                          |
| parse a URL                           | `parseUrl(text, base?)`, `parseUrl(text) ?? fallback` for a default                                                          | `@/domain/kernel/url/parse-url`                   |
| percent-decode a path segment         | `decodeSegment(segment)`                                                                                                     | same                                              |
| print a connection string             | `redactConnectionUrl(text)`                                                                                                  | `@/domain/kernel/sanitize/redact-connection-url`  |
| canonical JSON for a hash             | the ONE `canonicalJson` / `canonicalJsonBytes`                                                                               | `@/domain/kernel/format/canonical-json`           |
| compare two config trees              | `sameTree`, `treeKey` (tells `undefined` from `null`, never hashed)                                                          | `@/domain/kernel/config-parsing/ref-tree-compare` |

None of them throws: text that is not JSON (or not a URL) reads as `undefined`, or the fallback
you name. `JSON.parse` never produces `undefined`, so `undefined` always means "not JSON", while
`null` is the JSON value `null`. `json-text` and `parse-url` import nothing, so an island uses
them without shipping the Schema runtime; that is why the Schema-decoding form is Effect's own and
is not wrapped in the kernel.

`canonicalJson` takes any value. Its spelling of a JSON value is unchanged from the kernel copy
signature evidence hashes, and byte-identical to the boot ledger's and the page partial's former
private copies (`canonical-json.test.ts` keeps the retired copies to prove it).

## Enforcement

| Rule                               | Held by                                                                                                 | Status                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Email through the kernel           | `sovrium/no-email-regex` (`eslint/rules/no-email-regex.ts`), every non-test file under `src/`           | ENFORCING, zero baseline, allowances by file                         |
| One name per concern in the kernel | `Kernel Duplicate Names` (`scripts/drift/check-kernel-duplicate-names.ts`)                              | ENFORCING against a drain-only baseline (three names when it landed) |
| No hand-rolled JSON / URL parse    | `sovrium/prefer-kernel-parse` (`eslint/rules/prefer-kernel-parse.ts`), every non-test file under `src/` | FROZEN in `eslint-suppressions.json`, allowances by file             |
| One `canonicalJson`                | `Canonical JSON Single Definition` (`scripts/drift/check-canonical-json-definition.ts`)                 | ENFORCING against a drain-only baseline (four copies when it landed) |

What `no-email-regex` does not see: a pattern built from a template literal or a concatenation
(`sovrium/no-dynamic-regexp` reads those), and a pattern string not passed to `RegExp` where it is
written.

## The parse gates

`sovrium/prefer-kernel-parse` reports a `JSON.parse(…)` or a `new URL(…)` (bare or under
`globalThis`) lexically inside the block of a `try`, a callback written in that block included.
Its message names `@/domain/kernel/format/json-text` for JSON, `parseUrl` (and `decodeSegment`)
from `@/domain/kernel/url/parse-url` for URLs, and this page. The sites present when it landed
are frozen in `eslint-suppressions.json`; a new one fails, and `bun run lint:prune-suppressions` banks each one a lane migrates. Its allowances
are the kernel parser modules themselves, by file (`kernel/format/json-text.ts`,
`kernel/url/parse-url.ts`), never the whole `url` topic.

**Out of scope, decided 2026-12-06**: a `JSON.parse` or `new URL` that is NOT inside a `try`. It
throws to its caller, which is a choice (a decoder that wants the exception, a string the engine
wrote itself); whether those also go through the kernel is a later decision. `URL.parse` and
`URL.canParse` never throw and are not reported. Not seen: an alias (`const p = JSON.parse`).

`Canonical JSON Single Definition` holds one `canonicalJson` in `src/`: a const or function of
that name, at any depth, outside `kernel/format/canonical-json.ts` fails unless it is one of the
copies frozen when the check landed, and that list only shrinks. Contracts of both:
[`quality-gates.md`](../quality-gates.md).

## Common pitfalls

- **"It's only the client."** The browser runs the same pattern on the same input; a private copy
  in an island disagrees with the server about what it will accept. Use the kernel, which is pure
  and island-safe, or rebuild from `EMAIL_PATTERN_SOURCE`.
- **Calling `EMAIL_PATTERN.test()` directly.** The pattern is exported for `Schema` filters and
  generated scripts; on untrusted input always go through `isValidEmail`, which caps the length.
- **Redacting a connection string with `new URL()`.** It throws on a relative path, finds no credentials
  in a `jdbc:` address, so the password is printed, and percent-encodes what it does find. Use
  `redactConnectionUrl`. Any hand-written reading of such an address follows its two rules: the user
  part ends at the **last** `@`, and the password starts at the **first** `:` inside it.
- **A second helper with a better name.** If the kernel's helper is wrong, fix it there; a sibling
  in another topic is exactly what `Kernel Duplicate Names` refuses.

## Migration guide: JSON and URL

One row per shape a hand-rolled site takes, and the call that replaces it. Behaviour stays the
same: when a row says "same verdict", check it against the site before you swap.

| Old shape                                                                                       | New call                                                                                                                               |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `try { return JSON.parse(t) } catch { return undefined }`                                       | `parseJsonText(t)`                                                                                                                     |
| `try { return JSON.parse(new TextDecoder().decode(bytes)) } catch { … }`                        | `parseJsonText(bytes)` (same decoding, BOM stripped)                                                                                   |
| `try { return JSON.parse(t) } catch { return fallback }` (`t`, `null`, `[]`, `{}`)              | `parseJsonOr(t, fallback)`; never `parseJsonText(t) ?? fallback`, which turns the JSON `null` into the fallback                        |
| a site that already wrote `parse(t) ?? fallback`                                                | `parseJsonText(t) ?? fallback` (keeps its `null` behaviour)                                                                            |
| parse, then `typeof p === 'object' && p !== null && !Array.isArray(p)`                          | `parseJsonRecord(t)`                                                                                                                   |
| parse, then `typeof p === 'object' && p !== null` (an array passes)                             | `parseJsonText(t)` and keep the site's check; `parseJsonRecord` only where an array already reads as nothing downstream                |
| parse, `as { k?: unknown }`, read `p.k` inside the `try` (a `null` throws, caught)              | `parseJsonRecord(t)?.['k']`: same verdict for `null`, arrays and primitives                                                            |
| parse, then `Array.isArray(p) ? p : undefined`                                                  | `const p = parseJsonText(t)` then `Array.isArray(p) ? p : undefined`                                                                   |
| parse, then decode with a Schema                                                                | `Schema.decodeUnknownOption(Schema.fromJsonString(S))(t)`; `decodeUnknownEffect` for a typed error; islands: `parseJsonText` + a guard |
| `catch { return fail(…) }` / `Effect.fail` on a parse failure                                   | `const p = parseJsonText(t); if (p === undefined) return fail(…)`, or the Schema form with `decodeUnknownEffect`                       |
| a value later merged into another object (`Object.assign`, a deep merge), or a model's reply    | `parseJsonWithoutPrototypeKeys(t)` (refuses `__proto__` and `constructor.prototype` at any depth)                                      |
| a `try` that also guards I/O (`JSON.parse(await Bun.file(p).text())`, `readFileSync`)           | keep the `try` (or `Effect.tryPromise`) for the read, parse its text with `parseJsonText` outside it                                   |
| a private `parseJson` / `readJson` / `parseJsonOrUndefined` helper                              | delete it; import the kernel one                                                                                                       |
| `try { return new URL(t) } catch { return undefined }`, a private `parseUrl`                    | `parseUrl(t)`                                                                                                                          |
| `new URL(t, base)` in a `try`                                                                   | `parseUrl(t, base)`                                                                                                                    |
| `try { new URL(t); return true } catch { return false }`                                        | `parseUrl(t) !== undefined`                                                                                                            |
| a URL with a default                                                                            | `parseUrl(t) ?? fallback`                                                                                                              |
| `try { return decodeURIComponent(s) } catch { return s }`                                       | `decodeSegment(s)`                                                                                                                     |
| a sorted-key `JSON.stringify` for a hash or a cache key                                         | `canonicalJson(value)` / `canonicalJsonBytes(value)`; prove the bytes per caller first when a stored hash depends on them              |
| `JSON.parse` inside a generated browser script (`*-runtime.ts` template text, `*.generated.ts`) | not a site: that text runs in the page, not in the module                                                                              |

Worked examples, one per layer at least (commit `refactor(kernel): move twelve parse sites onto
the kernel parsers`, less the one island site taken back, below): `browser-host-service.ts` and `stored-json-service.ts` (domain),
`forms-overview.ts` and `bucket-files.ts` (application), `webhook-body.ts`,
`caller-read-dispatch.ts` and `telemetry-ingest-handler.ts` (presentation/api),
`shared-filter-param.ts` (islands), `validate-outbound-url.ts`,
`delivery-log-queries.ts` and `link-row-codec.ts` (infrastructure).

**Islands: one chunk more per new reach set.** A module several lazy islands import, and the
eager entry does not, gets a chunk of its own (the island chunk reach-set rule). With one island on
`json-text` it folds into that island's chunk; a second island on it (`attachment-entries.ts`,
measured 2026-12-06) split it out and pushed `data-table-island`, `inline-record`,
`record-drawer-island` and `shared-filter-channel` one chunk over their frozen counts
(`Island Payload Budget`). The eager budgets are full, so the entry cannot take it either. The
island drain therefore needs a decision before it starts: a founder-accepted chunk-count raise
for the islands that reach `json-text`, or islands left on their own `try` until the chunk graph
is reworked. Run `bun run scripts/drift/check-island-payload-budget.ts` after every island swap.

## Related

- [`docs/architecture/layout.md`](../layout.md) § Shapes to refuse
- [ADR-072](../decisions/072-thin-routes-and-ports-for-route-behaviour.md)
- [`.claude/rules/layout.md`](../../../.claude/rules/layout.md): the ten kernel topics
