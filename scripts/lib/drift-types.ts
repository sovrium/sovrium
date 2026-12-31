/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shared contract for the individual drift checks consolidated by
 * `scripts/quality/check-drift.ts`.
 *
 * ## A drift check is plain TypeScript
 *
 * A drift check is synchronous TypeScript that returns a `DriftOutcome`. It
 * reaches for Effect ONLY when it spawns a process, does network egress, or
 * holds a scoped resource (a temp directory, a booted server). A check that
 * pulls in `Effect.gen` to read two files pays a runtime for nothing and is
 * harder to test than a function.
 *
 * Three corollaries:
 *
 *   - **A broken instrument must not be able to return a `DriftOutcome`.** This
 *     type can say "I looked and found drift"; it cannot say "I could not
 *     look". So a violated floor (`lib/drift/floors.ts`) and a dead canary
 *     (`lib/drift/canaries.ts`) THROW, and `check-drift.ts` renders the throw
 *     as a loud failed check with the stack attached.
 *   - **Do not hand-roll the shapes.** The corpus walk, the baseline reader,
 *     the floor and the canary runner live in `scripts/lib/drift/`; the AST
 *     readers live in `scripts/lib/ts-ast-reader.ts`.
 *   - **Floor only a population that cannot shrink on success.** A floor on a
 *     backlog goes red the day the backlog is drained.
 *
 * Full rationale: `docs/architecture/patterns/effect-conventions.md`
 * § "Tooling (`scripts/`) — SC1 to SC6".
 *
 * Each drift script exports a `run*()` function returning a `DriftOutcome`.
 * The orchestrator (`check-drift.ts`) runs them and prints an aggregated
 * report; each script ALSO keeps a thin `import.meta.main` CLI shim that
 * reproduces its original standalone stdout/stderr + exit-code behavior.
 *
 * `report` carries the human-readable text — on failure it MUST contain the
 * remediation command(s), because the orchestrator surfaces `report` when `ok`
 * is false. On success it may be an empty string: the orchestrator emits its
 * own per-gate result line.
 *
 * That result line is a JOURNAL entry, not a glyph row
 * (`docs/architecture/patterns/terminal-language.md` §13, T39-T42). A gate
 * inside `check-drift.ts` is a T42 mini-command — one tagged start line, one
 * tagged result line — and a FAILING gate carries the word `Error:` on stderr
 * rather than a mark, because T8's glyph set is closed at `✓ ⚠ →` (T3). A
 * `report` never opens with a mark: the printer supplies the word.
 */
export interface DriftOutcome {
  readonly ok: boolean
  readonly report: string
}
