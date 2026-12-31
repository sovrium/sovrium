---
name: adding-a-drift-check
description: Use when adding a check to the Global Drift Check under scripts/drift/, or turning a report-only check into an enforcing one - a new invariant of the tree, a baseline to ratchet, a census to hold. Decides enforcing versus report-only versus baseline, designs the floors and canaries that make a broken instrument throw, and avoids the traps that made earlier checks pass vacuously. Not for an ESLint rule.
argument-hint: '<what the check holds, in a sentence>'
---

# Adding a drift check

The files to touch (the check and its test, the registration through a sibling list under
`scripts/lib/drift/`, the skip flag in `docs/architecture/claude-md/quality-pipeline.md`, the
contract paragraph in `docs/architecture/quality-gates.md`) are listed in
`docs/architecture/claude-md/how-to-change.md` §9: follow that list. This skill is the design.

## 1. Is it a drift check at all?

- A property of one file's syntax, visible to a parser in isolation → an ESLint rule.
- A property of the tree (counts, cross-file agreement, a generated file matching its source, a
  ceiling) → a drift check. Plain TypeScript returning a `DriftOutcome`; an Effect program only if
  it spawns a process, makes a network call or holds a scoped resource (`.claude/rules/layout.md`).
- An event (a commit, a tool call) → a hook, not a check.

## 2. Which kind?

| The tree today | Kind | Why |
| --- | --- | --- |
| already at zero violations | **enforcing**, no baseline, no ignore list | anything else lets the first regression in |
| has violations that will drain | **enforcing against a drain-only baseline** (`readBaseline`/`writeBaseline`, `--update-baseline` only lowers) | new ones fail, old ones are listed and shrink |
| a measure with no right answer yet | **report-only**, with a dated reason and the owner who will decide | it still fails on its canaries and floors |

An ignore list is the last resort and fails open: a listed path that was renamed or withdrawn
still reads as protection. Prefer a computed exemption, or a baseline that prints its rows.

## 3. Make a broken instrument throw

A check that reads nothing passes. Every check proves it saw the tree:

- **Floors** (`assertFloors`) on what it WALKED (files read, nodes visited), never on what it
  FOUND. A floor on findings fails the day the backlog reaches zero, which is success.
- **Canaries** (`runCanaries`): a few inline inputs that must flag and must stay silent, each with
  a `why` naming what the check stops seeing if the verdict flips. A standing finding is not a
  canary: inject one.
- **A census line** (`censusLine`) printing what was read, what was found, the canaries, and what
  is NOT covered. Read counts off it, never restate them in prose.

## 4. Traps already paid for

- **Read the source of truth, do not re-derive it.** Import the config tree or the registry (a
  file-level `import` of the TypeScript module) instead of parsing its text; parse only a literal
  that is complete in one file. A regex over source silently misses an aggregated value.
- **An empty set satisfies every "for all".** A containment or a glob that matches nothing passes;
  floor the set first.
- **Paths**: compare repository-relative POSIX paths (`posixRelative`); a `join()` key misses on
  Windows and a case-insensitive macOS hides a name mismatch the CI runner sees.
- **The registry sits at its file-size ceiling.** Register through the sibling list in
  `scripts/lib/drift/` that matches your area, keeping `scripts/quality/check-drift.ts` line-neutral.
- **An Effect 4 schema is a function.** A walker guarded by `typeof x === 'object'` finds nothing
  and reports every schema as empty. Accept functions too, and floor the number of nodes walked.
- **Write the expected list as a literal**, never computed from the map it constrains: a derived
  baseline accepts every new entry by construction. Prove the check by inserting a fake entry and
  watching it fail.
- **UNKNOWN is not green.** A check cut off under load verified nothing; its test must not depend
  on the machine being idle.

## 5. Land it

Turn it on as enforcing only in a commit where its count is already zero (or behind its baseline),
with the contract paragraph whose bold lead names the gate in backticks, so a red run points a
reader at it. Run it alone (`bun run scripts/drift/check-<x>.ts`), its test, and the whole
`bun run scripts/quality/check-drift.ts`; a check that changes what passes for other lanes is said
in the commit body.
