/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Dated records — the documents whose path literals must never be rewritten,
 * and which must therefore never be asked to resolve.
 *
 * A dated record describes the tree as it was on the day it was written: an
 * audit, a review, a decision record. Two rules follow, and they are the same
 * rule seen from two sides:
 *
 *   - A **rewriter** must not touch one. Rewriting an audit's paths makes it
 *     describe a tree that did not exist when it was recorded, which is worse
 *     than a stale path: a stale path is visibly stale, a rewritten one is a
 *     quiet falsehood.
 *   - A **gate** must not check one. If the only honest repair is "do not
 *     repair", then a gate demanding the path resolve can be satisfied only by
 *     falsifying the record — or by a baseline entry that can never drain.
 *
 * ## Why this lives here rather than in its caller
 *
 * A rewriter's copy of the list decides what gets CHANGED and the gate's copy
 * decides what gets CHECKED, so everything in the difference is changed without
 * being checked. One function, and the difference cannot exist.
 *
 * ## The three shapes
 *
 * 1. **Prefixes** — whole trees, and two whole files.
 * 2. **Segments** — a directory name at any depth. `audits/` and `reviews/`
 *    appear in more than one tree. A `reviews/` folder is local working
 *    material (`docs/user-stories/REVIEWS.md`): gitignored, but still on the
 *    disk of whoever ran the review, where a sweep or a gate that walks files
 *    meets it.
 * 3. **Filename dates** — `YYYY-MM-DD` leading or trailing in the basename, at
 *    any depth. See {@link DATED_FILENAME}.
 */

/** Whole trees, and the two individual files that are ledgers rather than prose. */
export const DATED_RECORD_PREFIXES: readonly string[] = [
  // `docs/user-stories/decisions.md` is a LEDGER, not a description: each DEC
  // row records what was decided on a date and which paths the decision named
  // then. Rewriting a row re-attributes a past decision to a file that did not
  // exist when it was taken. It is a whole FILE rather than a tree because the
  // rest of `docs/user-stories/` is live specification prose.
  'docs/user-stories/decisions.md',
  // ADRs: a path rewriter must not touch them, or it falsifies the record.
  //
  // An ADR records a decision AND the tree it was taken against. ADR-005 weighs
  // an authorization design against `src/application/services/authorization/`,
  // which is not a path of this tree. That is a true statement about a past
  // tree; rewritten into today's paths it would become a claim about a directory
  // that never held those files.
  //
  // The SUPERSESSION banner is why the gate half matters too: an ADR that has
  // been superseded still names its original paths, and the only "repair"
  // available is to falsify the record it exists to preserve. `isSuperseded`
  // already covers the explicitly-marked ones; this covers the rest.
  'docs/architecture/decisions/',
]

/**
 * Third-party prose checked in VERBATIM — not a record, but not ours either.
 *
 * Same question, same answer, as `node_modules` below: "may this file be swept
 * or checked?" — no. Impeccable (`.claude/skills/impeccable/`) is an upstream
 * Agent Skill written for ANY project: its `reference/document.md` names
 * `src/styles/` as where a generic codebase keeps its CSS, an illustration and
 * not a claim about this tree. Re-pointing it forks the upstream file (undone
 * by the next re-vendor), and the rewriter must not touch it for the same
 * reason. A skill this repository writes is never listed: its paths are claims.
 * Each entry must exist (`dated-records.test.ts`), so a withdrawn skill cannot
 * leave a row that reads as protection.
 */
export const VENDORED_PROSE_PREFIXES: readonly string[] = ['.claude/skills/impeccable/']

/**
 * Directory names that make everything beneath them a dated record, at any depth.
 *
 * `node_modules` is here for a different reason — it is not a record, it is not
 * ours — but it belongs to the same question ("may this file be swept or
 * checked?") and splitting it into a second predicate would recreate the
 * two-lists problem this module exists to end.
 */
export const DATED_RECORD_SEGMENTS: ReadonlySet<string> = new Set([
  'audits',
  'reviews',
  'node_modules',
])

/**
 * A basename carrying a `YYYY-MM-DD`, leading or trailing, at ANY depth.
 *
 * Both positions, because both are natural spellings: `2026-09-10-design-review.md`
 * leads and `decision-plan-2026-05-25.md` trails. A trailing-only rule misses the
 * first.
 *
 * The date must be the whole segment on its side of the separator — `-2026-05-25`
 * at the end, or `2026-09-10-` at the start — so an ordinary filename that
 * happens to contain digits does not qualify.
 */
export const DATED_FILENAME = /(?:^|\/)(?:\d{4}-\d{2}-\d{2}-[^/]*|[^/]*-\d{4}-\d{2}-\d{2})\.md$/

/**
 * Generated from git and immutable once released: a published line cannot be
 * corrected, so a path inside one is a historical fact.
 */
export const CHANGELOG_FILENAME = /(?:^|\/)CHANGELOG[^/]*\.md$/i

/**
 * True when this file's path literals must be left exactly as written — by the
 * rewriter, which must not change them, and by the gate, which must not check
 * them.
 */
export const isDatedRecord = (path: string): boolean =>
  [...DATED_RECORD_PREFIXES, ...VENDORED_PROSE_PREFIXES].some((prefix) =>
    path.startsWith(prefix)
  ) ||
  path.split('/').some((segment) => DATED_RECORD_SEGMENTS.has(segment)) ||
  DATED_FILENAME.test(path) ||
  CHANGELOG_FILENAME.test(path)
