/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The public-changelog exclusion TABLE — data only.
 *
 * Split out of `analyze-commits.ts` so that file stays under the `scripts/`
 * line ceiling as the table grows release by release. The mechanism that
 * reads it (`validatePublicChangelogExclusions`, `isPubliclyExcluded`,
 * `filterProductCommits`) stays in `analyze-commits.ts`.
 *
 * Add a row when a pending line would be false; delete it once the release it
 * guards is out, since no later window reads that commit.
 */

/**
 * One commit whose PUBLIC changelog line would be FALSE, and the reason it is.
 *
 * The `reason` is required and non-empty because it is the only gate this
 * mechanism has. Nothing can mechanically prove a line false, so the entry has
 * to carry the argument a reviewer would otherwise have to reconstruct from
 * hundreds of commits of history.
 */
export interface PublicChangelogExclusion {
  /**
   * Full 40-character lowercase SHA. Full rather than abbreviated because git's
   * abbreviation length grows with the repository: a 9-character key recorded
   * today is not guaranteed to be the key `%h` prints in two years, and a key
   * that silently stops matching republishes the line it exists to suppress.
   */
  readonly sha: string
  /** WHY the public line would be false. Required; a blank reason is refused. */
  readonly reason: string
  /**
   * Full SHA of a later BREAKING commit in the same window that restates this
   * one. The only way a breaking commit may be excluded: the successor must be
   * breaking, publish, and not be excluded itself, or the refusal stands
   * (`public-changelog-superseded.ts`). Omitted on every other row.
   */
  readonly supersededBy?: string
}

/**
 * Commits that must NOT reach the PUBLIC changelog, keyed by immutable SHA.
 *
 * ## What this is for, and what it is NOT for
 *
 * A commit describes what it did on the day it was made. A release publishes
 * many commits at once, so a capability can be INTRODUCED and then REMOVED
 * inside a single release window — and the introducing commit's line then
 * describes something the shipped binary does not have. That line is not merely
 * stale, it is false: nothing tells the reader the sentence was retracted
 * later. Commit messages are immutable, so the only place to record the
 * retraction is a table like this one.
 *
 * ## The second case: a breaking change that shipped without its marker
 *
 * A commit that breaks existing configs but was typed `fix:`/`feat:` without `!`
 * or a `BREAKING CHANGE:` footer renders as an ordinary line, and the bump and
 * the "BREAKING CHANGES" section never see it. Commit messages are immutable, so
 * the remedy is a FOLLOW-UP commit typed with `!` (touching the same product
 * area) that carries the one public breaking line, plus an entry here for the
 * ORIGINAL — otherwise the release notes announce the same change twice, once
 * as a harmless fix. The `reason` names the follow-up. The rule against
 * excluding a breaking commit (see `filterProductCommits`) is untouched: the
 * original is not marked breaking, and the follow-up that is stays public.
 *
 * ## The third case: a fix for a defect that never shipped
 *
 * A defect can be INTRODUCED and FIXED inside the same release window. The fix
 * commit is correctly typed `fix:` and its line is true of the commit, but it
 * is false of the RELEASE: it announces a repair to a bug that no published
 * binary ever had, and a stranger upgrading from the previous tag reads that
 * their version was broken when it was not. Such a fix may be excluded. The
 * `reason` must say that the defect was introduced after the previous tag —
 * checkable with `git merge-base --is-ancestor <introducing-sha> <last-tag>`
 * returning false — so a reviewer can verify it did not ship. A fix for a
 * defect that ANY released version carried is true and publishes.
 *
 * ## The fourth case: a fix whose defect no operator could observe
 *
 * (The maintainer approves each entry of this case.)
 *
 * A `fix:` can swap an internal mechanism for an equivalent one — one operator
 * for another, say — where the failure it guards against is unreachable in any
 * released binary: the input that would trigger it is never produced. Its line
 * announces a repair to behaviour no operator could see, and is false of the
 * release in the same way the third case is. The `reason` must name why the
 * defect was unobservable (which input never occurs, and why), so a reviewer
 * can check the claim against the code. A swap that changes what an operator
 * sees for ANY reachable input is a true fix and publishes.
 *
 * ## The fifth case: a line that misleads beside its siblings
 *
 * (The maintainer approves each entry of this case.)
 *
 * The first four cases judge a line against the shipped binary. This one
 * judges it against the OTHER lines of the same release, in three shapes:
 *
 * - **Narrowed or contradicted.** A later commit in the window narrows or
 *   reverses what the line says, without removing the capability outright
 *   (which is the first case). Read beside its successor, the line overstates
 *   the release. The `reason` names the later SHA. When the narrowed line is
 *   BREAKING, the row also carries `supersededBy`, and the successor must be a
 *   breaking line that publishes: users are still told what broke, once.
 * - **Repeated.** Several commits announce what a reader takes as ONE change
 *   (the same fix carried surface by surface, or re-done the next day). One
 *   representative line is kept so the change stays findable; every other
 *   line of the group is excluded, and its `reason` names the kept SHA. The
 *   kept commit is never itself excluded under this shape.
 * - **Hook-only.** The line's only effect is where a markup hook sits — a
 *   `data-component-type` name, or `aria-controls` on a host the accessibility
 *   tree never exposes — and nothing a visitor sees or a screen reader
 *   announces changes. Such a line is TRUE, so this shape is a deliberate
 *   exception to the rule below, and the `reason` must say what the hook is
 *   and why no visitor perceives the change. A commit whose body also carries
 *   a capability announced nowhere else is not hook-only and publishes.
 *
 * Those five cases are the ENTIRE scope. This is not a mechanism for tidying
 * release notes, for hiding embarrassing work, or for suppressing a line that
 * merely reads awkwardly. Outside the hook-only shape above, a TRUE line
 * publishes however internal its vocabulary sounds — the fix for that one is
 * to re-scope by engine area, at commit time.
 *
 * ## The version is not touched
 *
 * Applied inside `filterProductCommits`, after `determineBump` read the full
 * list, so an excluded commit still counts for the bump. `SKIP_PATTERNS` is the
 * wrong tool for this: it removes a commit from the bump too.
 *
 * This table runs at release time and only drops. A line that is already in a
 * released section of CHANGELOG.md is corrected there by hand.
 */
export const PUBLIC_CHANGELOG_EXCLUSIONS: readonly PublicChangelogExclusion[] = []
