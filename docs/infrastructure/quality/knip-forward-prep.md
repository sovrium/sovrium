# Knip Forward-Prep Orphan Policy

This document describes how Sovrium handles knip-reported "unused exports"
that are intentionally authored ahead of their consumers (forward-prep
schemas, in-flight features, branded types awaiting adoption).

## TL;DR

- **`bun run clean`** must report zero issues. We do not tolerate silent
  orphans.
- Tag intentional forward-prep exports with `@public`. Knip excludes them
  **unconditionally, as a built-in** — no configuration is involved.
- **Nothing detects a stale `@public` tag.** Knip cannot warn about one, by
  construction. Read [The mechanism](#the-mechanism-and-its-one-hard-limit) before
  relying on this policy.
- Run `bun run scripts/dev/knip-tag-forward-prep.ts` to bulk-tag the current
  inventory after a refactor that surfaces new orphans.
- Audit `@public`-tagged exports to convert them to either
  (a) genuine consumers or (b) deletions.

## Why this policy exists

Knip's default behaviour is sensitive to entry configuration, and Sovrium
has an unusual shape for three reasons:

1. Layer-internal barrel `index.ts` files re-export from siblings; they
   are not reachable from `src/index.ts` alone.
2. Effect Schema files often pair `XxxSchema` (the Schema value, used
   transitively) with `export type Xxx = Schema.Schema.Type<typeof
XxxSchema>` (a documentation alias, sometimes only used externally).
3. `src/index.ts` exposes only a tiny "internal API surface"; the rest of
   the codebase coordinates via path-aliased imports between layers.

`entry` is the real reachability root set: the four bundler/runtime
entries, plus `src/**/*.test.{ts,tsx}` because co-located tests are their own
roots. Everything else has to be reached through an actual import. A blanket
`src/**/*.{ts,tsx}` wildcard would make every file its own root, and a file that
nothing imports could then never be reported unused.

`includeEntryExports: true` covers the other half: exports inside entry
files are scrutinised too, so a barrel re-exporting something nobody
consumes is still flagged. The `@public` tag is the opt-out for that case.

### Barrels sit in `ignore`, never in `entry`

An **entry** is a reachability ROOT, so an orphan barrel placed there silences three axes at
once:

| Axis              | What the glob would hide                                                     |
| ----------------- | ---------------------------------------------------------------------------- |
| Unused **file**   | the barrel is a root, so it never reports no matter who imports it           |
| Unused **export** | everything it re-exports is reachable, so leaf files never report either     |
| Unused **dep**    | those leaf files' `import`s count as real usage, so their packages look used |

`ignore` suppresses a file from the report WITHOUT making it a root. A barrel with a real importer
is still reached through that importer; one without simply becomes invisible, and the files beneath
it are judged on their own importers.

One consequence: **a `@public` tag on a barrel export is doubly inert** — the barrel is
ignored wholesale, so the tag silences nothing. Tag leaf files, not barrels.

### Unused exports vs unused files — different mechanisms

The `@public` tag silences an unused **export**. It can never silence an
unused **file**: a file whose every export is `@public` still reports as
unused, because the file itself has no importer. Deliberately-kept files
therefore need a path entry in `ignore`, with a reason and an exit
condition — see the `ignore` block in `knip.config.ts`.

## How to silence a forward-prep orphan

Add a `@public` JSDoc tag immediately above the export (or to an existing
JSDoc block):

```ts
/** @public */
export const fooHelper = () => { ... }

// or, on an existing JSDoc block:
/**
 * Foo helper for bar.
 *
 * @public Awaiting consumer in src/presentation/api/routes/foo.ts.
 */
export const fooHelper = () => { ... }
```

## The mechanism, and its one hard limit

**`@public` is one of Knip's built-in always-ignored tags**, alongside
`@beta` and `@alias`. The exclusion is unconditional: no configuration
turns it on, and none turns it off.

Two things follow. User `tags` configuration is never consulted for `@public`. And Knip can
never emit a hint about a `@public` tag: there is no "this tag is now
redundant" warning, and no warning of any other kind.

### Nothing detects a stale `@public` tag

> When a `@public`-tagged export later gains a real consumer, its tag becomes
> dead weight. **No tool in this repository notices.** Not Knip, not ESLint,
> not the quality pipeline. The tag stays until a person removes it.

### Knip is not blind in general — only to `@public`

An **untagged** unreferenced export is detected normally and fails `bun run clean`. It is only the
tagged population that is invisible.

### A namespace import does not hide a barrel

Knip counts only what is read. A member of a barrel reached through a namespace import
(`import * as X from './index'`) that the importer uses opaquely is reported as an unused export when
nothing imports it by name. An opaque namespace
import is not a consumer, so do not tag `@public` on an export whose only
"use" is one. Import the member by name where it is really read, or delete it.

### Before deleting a batch

A tagged type may be load-bearing for an operator's own config while looking dead
to every tool. Run `bun run build:types` and
`bun run typecheck` over any batch before believing it. Deleting an `export type` alias is otherwise
safe: the schema value remains the source of truth.

### Why `@public` was chosen

- It is a standard JSDoc tag (semantic match: "intentionally exported,
  treat as a public surface").
- Knip honours it with zero configuration — no custom plugin or registry
  file needed.

That second property is exactly the trade being made: zero setup cost, at
the price of zero tooling feedback.

## When to use `@public` vs delete

| Scenario                                                | Action                                  |
| ------------------------------------------------------- | --------------------------------------- |
| Schema authored ahead of route wiring (admin, MCP, AI)  | `@public` + reason in JSDoc             |
| Branded type awaiting adoption at callsites             | `@public` + adoption note               |
| Effect service helper that mirrors a public service API | `@public`                               |
| Test fixture function authored for an upcoming spec     | `@public` + spec ID reference           |
| Helper that has clearly no future consumer              | Delete the export                       |
| Unsure / requires deeper review                         | `@public` + a `// TODO(audit):` comment |

If you can identify the specific PR / spec / feature that will consume
the export, prefer to write the consumer instead of the tag. The tag is
for genuine "this is part of an intentional surface that the next
roadmap step will adopt" cases — not for procrastination.

## When to delete

If you encounter a `@public` tag during code review or refactoring and:

1. You can confirm the original author's intended consumer never
   materialised, AND
2. There is no adopted-but-unwired callsite anywhere, AND
3. Removing the export does not break the schema's encoded shape (for
   Effect Schema types, deleting an `export type` alias is safe — the
   schema value remains the source of truth),

then delete the export and its `@public` tag.

## Periodic audit

**This audit is the only stale-tag detection that exists.** Knip contributes nothing here (see
[The mechanism](#the-mechanism-and-its-one-hard-limit)). As features ship and consumers wire
up, the tag-set should shrink.

**When**: every quarter, or as part of a major feature's ship-readiness review.

Count the current inventory:

```bash
rg -c '^\s*(\*|//|/\*\*).*@public' src specs scripts --glob '*.ts' --glob '*.tsx' \
  | awk -F: '{s+=$2} END {print s" tags across "NR" files"}'
```

Enumerate each tag with the declaration it sits on:

```bash
rg -n --no-heading -A 2 '@public' src specs scripts --glob '*.ts' --glob '*.tsx'
```

The highest-yield pass is the cheap one: for each tag, grep the identifier
across `src specs scripts`. If it appears anywhere
outside its own declaring file, the export has a consumer and the tag is
already inert — delete the tag, keep the export, and nothing can break.

For each remaining tagged export, decide:

- **Adopted** — wire up a consumer; remove the tag.
- **Abandoned** — delete the export; remove the tag.
- **Still in-flight** — leave both, optionally update the JSDoc reason
  with a more concrete consumer reference.

## How to bulk-tag after a refactor

If a refactor surfaces many new orphans (e.g., adding `includeEntryExports`,
narrowing entry config, removing a now-unused module that previously
re-exported many symbols), use the tagger script to apply `@public` in
bulk:

```bash
# Preview what would be tagged
bun run scripts/dev/knip-tag-forward-prep.ts --dry-run

# Apply tags
bun run scripts/dev/knip-tag-forward-prep.ts

# Reformat (the tagger inserts JSDoc lines that may need Prettier passes)
bun run format

# Verify
bun run clean
```

The script is **idempotent**: re-running tags only newly-surfaced
orphans, never duplicates.

> **Use it deliberately, not reflexively.** Bulk-tagging converts a red
> gate to green without anyone deciding whether each export deserves to
> live, which is how a large tagged backlog accumulates in the first
> place. During a cleanup pass it is the wrong tool — there, the job is to
> decide export by export, and tagging would undo the work. Reach for it
> only when a refactor genuinely surfaces forward-prep that is already
> known to be intentional.

## Configuration reference

The mechanism lives in two places — plus one that is not configuration at
all:

0. **Knip itself** — the `@public` exclusion is hard-coded in
   `isAlwaysIgnored` (`knip/dist/util/tag.js`). It is not configured here,
   cannot be configured here, and `knip.config.ts` deliberately carries no
   `tags` key.
1. **`knip.config.ts`** at the repo root — sets the narrowed `entry` root
   set, the `ignore` list (barrels and deliberately-kept unimported files), and `includeEntryExports: true` per-workspace.
   The `entry` vs `ignore` distinction is load-bearing, not cosmetic: see
   [Barrels sit in `ignore`, never in `entry`](#barrels-sit-in-ignore-never-in-entry).
2. **`scripts/dev/knip-tag-forward-prep.ts`** — bulk-tagger that runs knip
   in JSON-reporter mode and inserts `@public` JSDoc tags above each
   reported orphan. Handles existing JSDoc blocks (appends `@public` as
   a tag inside them) and sticky directives (`eslint-disable-next-line`,
   `@ts-expect-error`) by inserting above them.

## Architectural rationale

Schemas are authored before routes, branded types before
callsite migrations, Effect service helpers before consumers wire up.
This "schema-first" workflow is intentional — it lets E2E specs be
written against the wire format while the implementation lands
incrementally.

A pure "delete unused now" policy would either:

- Force premature deletion of authored-but-unwired forward-prep, undoing
  hours of schema design work whenever the consumer-PR is delayed; or
- Encourage authors to widen `entry` back into a wildcard, which silently
  hides ALL orphans, genuinely-dead code included.

The `@public`-tag policy threads the needle: every orphan is visible at
authoring time (knip exit-1 in CI), but authors have a one-line opt-out
for genuine forward-prep. The tag is a contract — it commits the author
to either ship a consumer or delete the export in a future audit pass.

**It is an unenforced contract.** The gate is strict at authoring time and silent after:
applying the tag is checked by CI, honouring it is checked by the audit above.
