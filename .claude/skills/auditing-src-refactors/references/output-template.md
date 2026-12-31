# Audit output template

The one template for the audit's hand-back, the Phase 0 block included (no other file carries
a copy). Adapt it to the scope: drop a section with nothing to say, never invent content to fill one, except
the **Shapes to refuse** section, which every report fills, a scoped or read-only audit included, even
when every count is zero.
Every finding has a file and line. It is returned as the agent's final message, never written to a
file.

Required sections, in order: Phase 0, scope analysis, summary, Part A (immediate
refactorings), Part B (recommendations for approval), Phase 5 validation, shapes to refuse, metrics,
next steps. In lane
mode it ends with `TOUCHED DOMAINS:`.

````markdown
# Audit: <scope>

## Phase 0: safety baseline (<YYYY-MM-DD HH:mm>)

**Worktree**: `<path>` on `<branch>`, cut from `<base branch>` at `<sha>` (gated when it landed); adopted files: `<…>` | none.
**Gate mode**: solo | lane

### 0.1 Bypasses removed
- `<src path>` — `/* eslint-disable max-lines -- <reason> */` (file-level)
- `<src path>` — `// eslint-disable-next-line max-lines-per-function, max-statements, complexity -- TODO: <text>` (inline, several rules)
- `<src path>` — `// eslint-disable-next-line boundaries/element-types` (layer)
- Breakdown: <n> file-level, <n> inline single, <n> inline multi, <n> layer; <n> comments in <n> files.

### 0.2 Guards
- `<src path>` — `bun test:unit <pattern>`; `<spec file>` `<IDs>` | no check covers it
- Lint of the 0.1 files: <n> violations exposed (expected)
  - `<src path>` — max-lines (<n>, limit <n>)

**Status**: no guard known red, safe to proceed | BLOCKED: <the red, and why it is not ours>

## Scope analysis

### Phase 1.1: recent changes (refactored now)
- Commits examined: last <10|20>; kept (more than 100 lines or 5 files under `src/`):
  - `<sha>` <subject> (<lines> lines, <files> files)
- Files: <n> (plus <n> exposed by 0.1)

### Phase 1.2: older code (recommendations only)
- Files reviewed: <n> (scope minus the Phase 1.1 set)

## Summary
- Phase 1.1: <n> Critical, <n> High, <n> Medium, <n> Low; all implemented | <n> rolled back
- Phase 1.2: <n> Critical, <n> High, <n> Medium, <n> Low; awaiting approval; est. <hours>
- Pre-launch security checklist: <n> checked, <n> found, <n> not applicable

## Part A: immediate refactorings (Phase 1.1)

### <Category: Layer | Effect | Security | Size | Duplication | Naming | Layout | Framework | Testing | Data loading>
#### <Short title>
**Location**: `src/<path>:<line>` (commit `<sha>`)
**Violates**: `<docs/... section>` | `<eslint config>` | `<ADR>`
**Current**: <code or description>
**Fix**: <code or description>
**Released before?**: yes, since <version> | no
**Severity**: Critical | High | Medium | Low
**Done**: <files changed; the check that proves it>

### Implementation order
1. <foundations first>
2. <then>

## Part B: recommendations for approval (Phase 1.2)

#### <Short title>
**Location**: `src/<path>:<line>`
**Violates**: <as above>
**Current** / **Proposed**: <…>
**Severity**: <…>  **Effort**: small | medium | large  **Impact**: low | medium | high  **Benefit/effort**: high | medium | low
**Action**: AWAITING HUMAN APPROVAL

Specialised blocks, used when the audit reaches them:

- **Security**: the format in `security-checklist.md` §4.
- **Directory organisation**: directory, top-level count, prefix groups, the homes `check-layout.ts
  --explain` prints, import impact, severity.
- **Naming**: a table of category, count, examples (`current` → `expected`, the convention cited).
- **Duplication**: each pattern, its locations, the proposed single home.
- **Unit tests**: redundant or valueless tests, the proposed removal or consolidation, the coverage
  argument.
- **Docs survival**: each orphan hit (file, line, the claim now false) and its owner.

### Roadmap, by benefit-to-effort
- **Quick wins** (high benefit, low effort): <item — est.>
- **High impact** (high benefit, medium or high effort): <item — est.>
- **Nice to have**: <item>
Total estimate: <hours>. Recommended start: the quick wins.

## Phase 5: validation (Phase 1.1 only)
- Guards, after each step: all green | <which went red, and what was done>
- The one pass: `bun run gates:lane` (lane) | `bun run quality --wait` (solo), at `<sha>`; <duration>; <steps run>/<total>
- Reds: none | `<check>` — yours, fixed (re-run alone: green) | inherited (red at merge base `<sha>`) | load (green alone) | UNKNOWN (still, alone)
- 0.1 violations: all fixed | <remaining, with the plan>
- Domain sweeps (solo): `bun test:e2e:domain <dir> --wait` — <passed>/<total>, per directory
- Rollbacks: <refactoring, the failure, "manual review required"> | none

## Shapes to refuse (required, every report)

All 14 rows of `architecture-checklist.md` §11, in its order, filled even when every count is zero.
Counted over the audit's scope; a row the scope cannot reach says `n/a (<why>)`, never left out.

| # | Gate | Sites before → after | Drained (`lint:prune-suppressions` \| `--update-baseline`) |
| --- | --- | --- | --- |
| 1 | `sovrium/no-email-regex` | <n> → <n> | <n> \| none |
| 2 | drift `Kernel Duplicate Names` | <n> → <n> | <n> \| none |
| 3 | `sovrium/prefer-kernel-parse` | <n> → <n> | <n> \| none |
| 4 | drift `Canonical JSON Single Definition` | <n> → <n> | <n> \| none |
| 5 | `sovrium/no-domain-clock` | <n> → <n> | <n> \| none |
| 6 | `sovrium/no-island-read-fetch` | <n> → <n> | <n> \| none |
| 7 | `sovrium/no-record-cast-in-render` | <n> → <n> | <n> \| none |
| 8 | `sovrium/no-inline-dialect-branch` (`table-queries/`) | <n> → <n> | <n> \| none |
| 9 | `sovrium/no-inline-dialect-branch` (repositories) | <n> → <n> | <n> \| none |
| 10 | drift `Domain Test Substance` | <n> → <n> | <n> \| none |
| 11 | drift `Type-Only Allowance Truth` | <n> → <n> | none (routed) |
| 12 | `sovrium/no-ambient-env` | <n> → <n> | <n> \| none |
| 13 | `sovrium/no-repository-in-route` | <n> → <n> | <n> \| none |
| 14 | boundaries: infrastructure in a route | <n> → <n> | none |

Sites the gate misses but the item says to look for by eye: <file:line, row> | none.

## Metrics
- Lines: <before> → <after> (<−n%>)
- Duplication: <n> instances folded into <n> homes
- Dead code removed: <n> exports (cross-checked with Knip)
- Violations fixed: <n> (<n> Critical, <n> High, <n> Medium, <n> Low)
- Layer violations remaining: 0 (must be zero)
- Effect corrections: <n> (by rule E1–E6)
- Memoization added on a measured hot path: <n> (never "removed")
- `any` replaced with real types: <n>
- Directory and naming: <n> directories reorganised or proposed, <n> files renamed
- Tests: <n> redundant removed, <n> consolidated
- Effort: <actual> vs <estimate> hours

## Next steps
- Phase 1.1: done and validated | <what remains>
- Phase 1.2: awaiting approval. Reply with the items to implement ("the quick wins", "items 1, 3, 5");
  the approved items go in as one batch, with one Phase 0 and one Phase 5.
- Hand-offs made: <specs to product-specs-architect, rules to repo-toolchain-architect>

TOUCHED DOMAINS: <specs/ dirs, or none>   (lane mode only)
````
