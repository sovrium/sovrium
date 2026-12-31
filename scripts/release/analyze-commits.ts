#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Analyze Commits — Conventional commit analysis for automated releases
 *
 * Parses git log since the last RELEASE tag, classifies commits by type,
 * determines the version bump level, and generates a changelog.
 *
 * The baseline is restricted to release tags (RELEASE_TAG_GLOB) and cross-checked
 * against package.json; anything ambiguous exits 1 rather than guessing. See
 * `resolveBaseline` for the full contract and why it refuses to fall back.
 *
 * Usage:
 *   bun run scripts/release/analyze-commits.ts              # JSON output to stdout
 *   bun run scripts/release/analyze-commits.ts --dry-run    # Human-readable output
 *   bun run scripts/release/analyze-commits.ts --from v0.0.1  # Override start ref (skips checks)
 *   bun run scripts/release/analyze-commits.ts --output a.json  # JSON to a FILE, not stdout
 *   bun run scripts/release/analyze-commits.ts --rehearse   # a patch when nothing is releasable
 *
 * Output (JSON):
 *   { bump, currentVersion, newVersion, changelog, commitCount }
 *
 * ## Why `--output` exists (it is not a convenience)
 *
 * `changelog` grows with the release window, and on Linux a single environment
 * string or argv entry is capped at `MAX_ARG_STRLEN` = 128 KiB — a per-string
 * limit, independent of `ARG_MAX`. Handed to the next step through `env:`, a
 * changelog of a few thousand commits would make `execve` fail with E2BIG
 * (`argument list too long`). macOS has no per-string cap, so it would never
 * reproduce locally.
 *
 * `--output <path>` (or `ANALYZE_OUTPUT_FILE=<path>`) writes the JSON document
 * to a FILE, which a consumer reads with `jq -r '.changelog' "$FILE"` and
 * redirects straight to another file. A file has no size ceiling on this path,
 * so the release stops being a function of how long the window is.
 *
 * With no `--output` and no `ANALYZE_OUTPUT_FILE`, the JSON goes to stdout. When
 * a destination IS given the JSON goes there INSTEAD of stdout — writing it to
 * both would put hundreds of KB of JSON in the CI log for no reader.
 *
 * ## Why the git calls go through CommandService
 *
 * Two properties `node:child_process`'s `execSync` would not give:
 *
 *   1. **A deadline.** Every call below carries an explicit one, so a wedged `git` (a
 *      credential prompt, a stuck index lock) cannot hang the release pipeline.
 *   2. **No buffer ceiling.** `CommandService` reads stdout and stderr as full streams,
 *      concurrently with the child's exit, so there is no buffer to size and nothing to
 *      outgrow.
 *
 * The adapter methods are `async` as a consequence, and so are `analyze()` and
 * `resolveBaseline()`. The classification logic itself (`parseCommit`,
 * `determineBump`, `filterProductCommits`, the changelog builders) is
 * synchronous and pure.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Effect from 'effect/Effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'
import {
  higherBump,
  readCarriedRelease,
  withCarriedSections,
  type CarriedRelease,
} from './carried-release'
import { gitLogTimeoutMs } from './git-log-budget'
import {
  PUBLIC_CHANGELOG_EXCLUSIONS,
  type PublicChangelogExclusion,
} from './public-changelog-exclusions'
import { hasInternalId, scrubPublicChangelog } from './public-changelog-internal-ids'
import { hasPublicBreakingSuccessor, supersededByProblem } from './public-changelog-superseded'
import { PUBLIC_SCOPES } from './public-scopes'

// ─── Types ────────────────────────────────────────────────────────

export type BumpLevel = 'major' | 'minor' | 'patch'

export interface ParsedCommit {
  readonly hash: string
  readonly type: string
  readonly scope: string | null
  readonly description: string
  readonly breaking: boolean
  readonly body: string
}

export interface AnalysisResult {
  readonly bump: BumpLevel | null
  readonly currentVersion: string
  readonly newVersion: string | null
  /**
   * The new section of CHANGELOG.md: the commits that touched the shipped
   * product (engine + distribution). See PRODUCT_PATH_PREFIXES.
   */
  readonly changelog: string
  readonly commitCount: number
  /** Subset of commitCount that touched a product path. */
  readonly publicCommitCount: number
  readonly closesIssues: readonly number[]
  /**
   * The ref the analyzed range started at (null on a genuine first release).
   * Surfaced so the range is VISIBLE in CI logs and `--dry-run` output — the
   * original defect hid precisely because nothing ever printed it.
   */
  readonly baselineRef: string | null
  /** The tag the carried release starts at (`carried-release.ts`); null when none is. */
  readonly carriedFrom: string | null
}

// ─── Constants ────────────────────────────────────────────────────

const PUBLIC_REPO_URL = 'https://github.com/sovrium/sovrium'

/**
 * Glob (fnmatch, as `git describe --match` / `git tag --list` understand it) that
 * restricts tag resolution to RELEASE tags.
 *
 * Load-bearing. Without it, `git describe --tags --abbrev=0` returns the
 * nearest tag of ANY shape, so a stray non-release tag silently becomes the
 * release baseline: the commit range is truncated, the changelog omits real
 * work, AND the version bump is computed from the truncated set.
 */
export const RELEASE_TAG_GLOB = 'v[0-9]*'

/**
 * The exact shape a release tag must have. The glob above is a coarse pre-filter
 * (`v0.1.0-rc1` and `v9zzz` both match it); this is the contract. Anything that
 * passes the glob but fails this pattern is an anomaly we refuse to guess about.
 */
export const RELEASE_TAG_PATTERN = /^v\d+\.\d+\.\d+$/

/**
 * Commit types that trigger a release bump.
 * Maps type → { bump level, changelog section heading }
 */
const RELEASABLE_TYPES: ReadonlyMap<
  string,
  { readonly bump: BumpLevel; readonly heading: string }
> = new Map([
  ['feat', { bump: 'minor', heading: 'Features' }],
  ['fix', { bump: 'patch', heading: 'Bug Fixes' }],
  ['perf', { bump: 'patch', heading: 'Performance Improvements' }],
])

/**
 * Path prefixes that constitute the shipped Sovrium product — the engine itself
 * plus the distribution surface a self-hoster consumes.
 *
 * A commit enters the changelog if, and only if, it touched one of these.
 * Everything else (docs/, specs/, .github/, .claude/, scripts/ outside build/)
 * is work on the repository, which its history already tells.
 * The templates are PRODUCT with no carve-out (`src/templates/`, ADR-035 A4.6); routine
 * template work stays out of the public changelog by TYPE (`chore(templates):`), not path.
 *
 * Deliberately derived from files touched rather than from the commit scope: scope
 * labels lie. A scope named after an app is sometimes a genuine engine fix found while
 * building that app (touches src/) and sometimes pure app config (touches none); only
 * the paths distinguish them.
 *
 * NO `apps/*` ENTRY IS ON THIS LIST, true by construction. The console EVERY
 * self-hoster runs is `src/admin/`
 * ([ADR-035](../docs/architecture/decisions/035-documentation-co-located-with-code.md) D3),
 * which `src/` covers, so a `fix:` to a console page publishes like any other.
 * An app of its own is run by whoever wrote it and lives in its own repository
 * ([ADR-038](../docs/architecture/decisions/038-business-apps-leave-the-engine-repo.md)),
 * so an `apps/*` path is internal.
 *
 * `desktop/` IS ON THIS LIST for the same reason, arrived at from the other
 * direction. The desktop shell is not an app built WITH Sovrium; it is the free
 * downloadable application Sovrium now ships, a native window and tray
 * supervising the engine binary as a sidecar. A `fix:` to the shell changes what
 * a user's installed copy does exactly as a `fix:` under `src/` does — more
 * visibly, in fact, since the shell is the only part most desktop users ever
 * see. It also has its own release assets (dmg, NSIS installer, AppImage, deb)
 * whose changes belong in the notes those assets are published with.
 * `figma-plugin/` is on it too: the Figma plugin a designer
 * installs, so a `fix:` to it changes what that designer's copy does.
 *
 * The consequence for commit hygiene is stated in CLAUDE.md and is worth repeating
 * here, at the constant that causes it: never mix `desktop/` or `figma-plugin/` with a
 * non-product path. Classification is per-COMMIT, so a commit touching both publishes
 * its description to strangers with the internal change riding along.
 */
const PRODUCT_PATH_PREFIXES = ['src/', 'drizzle/', 'scripts/build/', 'desktop/', 'figma-plugin/']

/** Exact product files (no trailing-slash prefix semantics). */
const PRODUCT_PATH_FILES: ReadonlySet<string> = new Set(['Dockerfile', 'install.sh', 'install.ps1'])

/**
 * Commit types that reach the PUBLIC changelog.
 *
 * Deliberately narrow: a self-hoster reading release notes wants shipped
 * behaviour — what's new and what got fixed — not the chores, asset
 * regenerations, spec churn and formatting passes that make up most of the
 * history.
 *
 * Breaking changes bypass this check (see generatePublicChangelog) — a breaking
 * `refactor!:` must always be announced.
 */
const PUBLIC_CHANGELOG_TYPES: ReadonlySet<string> = new Set(['feat', 'fix', 'perf'])

/** Rendered when a release contains no product-touching commits at all. */
const NO_PUBLIC_CHANGES_NOTE = '_No user-facing changes in this release._'

/** Raised when the exclusion table is malformed, or aimed at a breaking change. */
export class PublicChangelogExclusionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PublicChangelogExclusionError'
  }
}

/** A full git object name: 40 lowercase hex characters. */
const FULL_SHA_PATTERN = /^[0-9a-f]{40}$/

/**
 * Shortest abbreviation `git log --format=%h` can emit (git's floor is 7, and it
 * lengthens from there to stay unique).
 *
 * Load-bearing for the prefix match below: it is what stops a short test fixture
 * hash — or any hash that could not have come from `%h` — from prefix-matching a
 * real 40-character exclusion SHA and silently dropping an unrelated commit.
 *
 * Named `*_MIN_LENGTH` rather than `MIN_*` on purpose: the `MIN_*` prefix is
 * reserved in this repository for a POPULATION floor asserted via `assertFloor`
 * (a corpus that must not shrink below N). This is a per-string length guard
 * inside a pure predicate — wrapping it in `assertFloor` would crash the release
 * on the first ordinary 7-character hash — and a layout gate that scans for
 * un-asserted `MIN_*` floors would otherwise misreport this one.
 */
const ABBREVIATED_HASH_MIN_LENGTH = 7

/**
 * Reject a malformed exclusion table LOUDLY, before it can fail silently.
 *
 * The failure this guards is invisible by construction: a mistyped SHA matches
 * nothing, so the false line simply publishes again and the table reports no
 * problem at all. Shape is the only thing checkable here — whether the reason is
 * TRUE is a human judgement, which is why it is written down rather than parsed.
 */
export function validatePublicChangelogExclusions(
  entries: readonly PublicChangelogExclusion[]
): void {
  const seen = new Set<string>()

  for (const entry of entries) {
    if (!FULL_SHA_PATTERN.test(entry.sha)) {
      throw new PublicChangelogExclusionError(
        `Public changelog exclusion "${entry.sha}" is not a full 40-character ` +
          `lowercase SHA. An abbreviated or mistyped key matches nothing, which ` +
          `republishes the line the entry exists to suppress — so it is refused ` +
          `rather than ignored.`
      )
    }
    if (entry.reason.trim() === '') {
      throw new PublicChangelogExclusionError(
        `Public changelog exclusion ${entry.sha} carries no reason. The reason is ` +
          `the only review gate this mechanism has, so an entry without one cannot ` +
          `be audited and is refused.`
      )
    }
    if (seen.has(entry.sha)) {
      throw new PublicChangelogExclusionError(
        `Public changelog exclusion ${entry.sha} is listed twice. Two reasons for ` +
          `one suppression means at least one of them is stale.`
      )
    }
    const successorProblem = supersededByProblem(entry)
    if (successorProblem !== undefined) throw new PublicChangelogExclusionError(successorProblem)
    seen.add(entry.sha)
  }
}

/**
 * Whether an abbreviated commit hash names an excluded commit.
 *
 * Matched as a PREFIX of the recorded full SHA: the table stores full object
 * names while `ParsedCommit.hash` carries whatever `%h` abbreviated to. git
 * guarantees `%h` is unique within the repository, so a hash of at least
 * `ABBREVIATED_HASH_MIN_LENGTH` characters that prefixes a full SHA names that
 * commit and no other.
 */
export function isPubliclyExcluded(
  hash: string,
  exclusions: readonly PublicChangelogExclusion[] = PUBLIC_CHANGELOG_EXCLUSIONS
): boolean {
  if (hash.length < ABBREVIATED_HASH_MIN_LENGTH) return false
  return exclusions.some((entry) => entry.sha.startsWith(hash))
}

/**
 * Patterns that cause a commit to be filtered out entirely (no changelog, no bump).
 */
const SKIP_PATTERNS: readonly RegExp[] = [
  /^Merge /,
  /\[skip ci\]/i,
  /^release:/,
  /^\[TDD\]/,
  /^chore\(release\):/,
  /^Bump \S+ from \S+ to \S+/,
]

// ─── Pure Functions (exported for testing) ────────────────────────

/**
 * Parse a single raw commit line (hash + subject + body delimiter) into a structured commit.
 *
 * Expected format from git log:
 *   <hash> <subject>\n<body>
 */
export function parseCommit(raw: string): ParsedCommit | null {
  // Split into first line (hash + subject) and rest (body)
  const [firstLine, ...bodyLines] = raw.split('\n')
  if (!firstLine) return null

  const subject = firstLine.trim()
  const body = bodyLines.join('\n').trim()

  // Extract hash (first 7+ chars before space)
  const spaceIdx = subject.indexOf(' ')
  if (spaceIdx === -1) return null

  const hash = subject.slice(0, spaceIdx)
  const message = subject.slice(spaceIdx + 1)

  // Should any skip pattern match the message, filter the commit out entirely
  if (SKIP_PATTERNS.some((p) => p.test(message))) return null

  // Parse conventional commit: type(scope)!: description
  const conventionalMatch = message.match(/^(\w+)(?:\(([^)]*)\))?(!)?\s*:\s*(.+)$/)
  if (!conventionalMatch) {
    // Not a conventional commit — treat as unknown type, no bump
    return null
  }

  const [, type, scope, bang, description] = conventionalMatch

  // Breaking change: either ! after type/scope, or BREAKING CHANGE: in body
  const breaking = !!bang || /^BREAKING[ -]CHANGE\s*:/m.test(body)

  return {
    hash,
    type: type!.toLowerCase(),
    scope: scope ?? null,
    description: description!.trim(),
    breaking,
    body,
  }
}

/**
 * Determine the highest bump level from a list of parsed commits.
 * Returns null if no releasable commits found.
 */
export function determineBump(commits: readonly ParsedCommit[]): BumpLevel | null {
  let highest: BumpLevel | null = null

  for (const commit of commits) {
    if (commit.breaking) return 'major' // Short-circuit: can't go higher

    const typeInfo = RELEASABLE_TYPES.get(commit.type)
    if (!typeInfo) continue

    if (highest === null || typeInfo.bump === 'minor') {
      highest = typeInfo.bump
    }
  }

  return highest
}

/**
 * Bump a semver version string by the given level.
 *
 * ## Pre-1.0 (`0.y.z`) breaking changes bump the MINOR, not the major
 *
 * SemVer §4: "Major version zero (0.y.z) is for initial development. Anything
 * MAY change at any time. The public API SHOULD NOT be considered stable."
 * While `major` is 0 the version already advertises instability, so a breaking
 * change advances `0.15.2 → 0.16.0` rather than declaring `1.0.0`.
 *
 * This matters because reaching 1.0.0 is a PRODUCT statement — it announces a
 * stable public API — and a released version number cannot be withdrawn.
 * Promoting unconditionally meant a single `refactor!:` in any workstream could
 * declare Sovrium 1.0 as a side effect of routine cleanup.
 *
 * The breaking change is NOT hidden by this: `determineBump` still returns
 * `'major'`, and the changelog still renders its `BREAKING CHANGES` section, so
 * users are told exactly what broke. Only the arithmetic differs.
 *
 * Once Sovrium ships 1.0.0 deliberately, this branch stops applying and
 * breaking changes bump the major as normal.
 */
export function bumpVersion(current: string, level: BumpLevel): string {
  const [major, minor, patch] = current.split('.').map(Number) as [number, number, number]

  switch (level) {
    case 'major':
      return major === 0 ? `${major}.${minor + 1}.0` : `${major + 1}.0.0`
    case 'minor':
      return `${major}.${minor + 1}.0`
    case 'patch':
      return `${major}.${minor}.${patch + 1}`
  }
}

/**
 * Generate a markdown changelog from parsed commits.
 *
 * `previousRef` is a git REF (e.g. `v0.22.2`), not a bare version — it is the exact
 * point `commits` was taken from, so the compare link and the commit list are
 * guaranteed to describe the same range.
 */
export function generateChangelog(
  commits: readonly ParsedCommit[],
  version: string,
  previousRef: string,
  date: string
): string {
  const lines: string[] = []

  // Header with comparison link
  lines.push(
    `## [${version}](${PUBLIC_REPO_URL}/compare/${previousRef}...v${version}) (${date})`,
    ''
  )

  // Group breaking changes first
  const breakingCommits = commits.filter((c) => c.breaking)
  if (breakingCommits.length > 0) {
    lines.push('### BREAKING CHANGES', '')
    for (const c of breakingCommits) {
      lines.push(formatCommitLine(c))
    }
    lines.push('')
  }

  for (const [type, info] of RELEASABLE_TYPES) {
    const typeCommits = commits.filter((c) => c.type === type && !c.breaking)
    if (typeCommits.length === 0) continue

    lines.push(`### ${info.heading}`, '')
    for (const c of typeCommits) {
      lines.push(formatCommitLine(c))
    }
    lines.push('')
  }

  return lines.join('\n').trim() + '\n'
}

/** A character that can neither open nor close emphasis beside a delimiter run. */
const ALPHANUMERIC = /[\p{L}\p{N}]/u

/** Neighbour classes used by the flanking tests below. `edge` means start/end of string. */
type Neighbour = 'alnum' | 'space' | 'punct' | 'edge'

function classify(ch: string | undefined): Neighbour {
  if (ch === undefined) return 'edge'
  if (/\s/.test(ch)) return 'space'
  if (ALPHANUMERIC.test(ch)) return 'alnum'
  return 'punct'
}

/**
 * Mark every index of `s` that sits inside a code span (delimiters included).
 *
 * A code span is a backtick run of length N closed by the next run of exactly N
 * (CommonMark 6.1). An unmatched run is literal text, so it is left unprotected —
 * matching how a renderer treats it.
 */
function codeSpanMask(s: string): readonly boolean[] {
  const mask = new Array<boolean>(s.length).fill(false)
  const runs: Array<{ start: number; len: number }> = []
  for (let i = 0; i < s.length;) {
    if (s[i] !== '`') {
      i++
      continue
    }
    let j = i
    while (j < s.length && s[j] === '`') j++
    runs.push({ start: i, len: j - i })
    i = j
  }

  for (let ri = 0; ri < runs.length; ri++) {
    const open = runs[ri]!
    const closeIdx = runs.findIndex((r, k) => k > ri && r.len === open.len)
    if (closeIdx === -1) continue
    const close = runs[closeIdx]!
    for (let k = open.start; k < close.start + close.len; k++) mask[k] = true
    ri = closeIdx
  }
  return mask
}

/**
 * Neutralize emphasis delimiters in a changelog DESCRIPTION so the identifier the
 * commit subject named survives every renderer.
 *
 * Why this exists: a commit subject is plain text, but it is emitted into
 * markdown that three different engines then read — the formatter (which
 * REWRITES the file in place), the site's markdown-it, and GitHub's renderer
 * for the release notes. In `fix(config): refuse a config carrying a __proto__
 * key ...`, `__proto__` is strong emphasis: every reader would see a bold
 * "proto", and a formatter would rewrite it to `**proto**`, destroying the
 * identifier in the committed file.
 *
 * The rule is deliberately NARROW, because commit subjects here also carry markdown
 * their authors meant: 34 entries use backtick code spans, and one uses real bold
 * (`make the **Zones** line a validated pointer`). So only delimiter runs that CANNOT
 * be deliberate prose emphasis are escaped:
 *
 *  - Underscores: escaped unless the run is INTRAWORD. Per CommonMark 6.2 an
 *    underscore run between two alphanumerics can neither open nor close emphasis,
 *    which is exactly why `oauth_client_resource` and `ECO_PAGE_CACHE_MAX_MB` already
 *    render correctly — those are left byte-identical. `__proto__`, `_x_` and
 *    `__dirname` sit at a word boundary and are escaped.
 *  - Asterisks: escaped only when the run touches punctuation in the shape a glob or
 *    path has (`apps/**`, `apps/<app>/public`, `*.ts`, `*_PASS`, `ECO_*`). A run whose
 *    neighbours are only whitespace/alphanumerics is the shape of prose emphasis
 *    (`**Zones**`, `*word*`) and is left alone.
 *
 * Measured over all 12,097 conventional-commit subjects in this repo's history: 67
 * change, 8 of which were actively losing characters to a renderer. None of the 28
 * subjects using code spans changes, and none of the 201 whose underscores are
 * purely intraword changes.
 *
 * Escaping is character-local (`\*`, `\_`) rather than wrapping the token in a code
 * span: it needs no token-boundary guess, so it cannot swallow trailing punctuation,
 * and it renders the description exactly as the author typed it. Every form emitted
 * here is a Prettier fixed point.
 *
 * Deliberately NOT escaped: link syntax `[x](y)`, raw HTML, and `~~strike~~`. None has
 * ever occurred in a commit subject in this repo, and each would need its own
 * intent test.
 *
 * The `**scope**: ` prefix is NOT passed through here: `changelogScopes` and the
 * release-notes parser of the binary both read it as written.
 */
export function escapeChangelogDescription(description: string): string {
  if (!/[*_]/.test(description)) return description

  const mask = codeSpanMask(description)
  let out = ''

  for (let i = 0; i < description.length;) {
    const ch = description[i]!
    if ((ch !== '*' && ch !== '_') || mask[i]) {
      out += ch
      i++
      continue
    }

    // Consume the whole delimiter run; flanking is a property of the run, not the char.
    let j = i
    while (j < description.length && description[j] === ch && !mask[j]) j++
    const run = description.slice(i, j)
    const before = classify(description[i - 1])
    const after = classify(description[j])

    const escape =
      ch === '_'
        ? // Intraword underscores are inert in CommonMark — leave them exactly as typed.
          !(before === 'alnum' && after === 'alnum')
        : // Glob/path shape: punctuation on the left, or punctuation on the right of a
          // run that opens at a word boundary. Prose emphasis touches neither.
          before === 'punct' || (after === 'punct' && (before === 'space' || before === 'edge'))

    out += escape ? run.replace(/./g, (c) => `\\${c}`) : run
    i = j
  }

  return out
}

function formatCommitLine(c: ParsedCommit): string {
  const scopePart = c.scope ? `**${c.scope}**: ` : ''
  return `- ${scopePart}${escapeChangelogDescription(c.description)}`
}

/**
 * Whether a commit's changed files place it in the shipped product.
 *
 * A commit that touches BOTH product and non-product paths counts as product — it
 * carries a real engine change, so dropping it would hide a shipped fix from users.
 */
export function isProductCommit(files: readonly string[]): boolean {
  return files.some(
    (f) => PRODUCT_PATH_PREFIXES.some((prefix) => f.startsWith(prefix)) || PRODUCT_PATH_FILES.has(f)
  )
}

/**
 * Restrict a commit list to what belongs in the public changelog: it must have
 * touched a product path AND be a user-facing type (or be breaking).
 *
 * A commit absent from `changed` is NON-product: fail closed, it never leaks.
 *
 * Finally, an otherwise-eligible commit named in `PUBLIC_CHANGELOG_EXCLUSIONS`
 * (a line that would be FALSE) is dropped. That runs LAST, after eligibility, so
 * an exclusion aimed at a commit that never publishes stays inert, not raising.
 */
export function filterProductCommits(
  commits: readonly ParsedCommit[],
  changed: ReadonlyMap<string, readonly string[]>,
  exclusions: readonly PublicChangelogExclusion[] = PUBLIC_CHANGELOG_EXCLUSIONS
): readonly ParsedCommit[] {
  validatePublicChangelogExclusions(exclusions)
  const isPublic = (hash: string) => isProductCommit(changed.get(hash) ?? [])

  return commits.filter((c) => {
    const eligible = isPublic(c.hash) && (c.breaking || PUBLIC_CHANGELOG_TYPES.has(c.type))
    if (!eligible) return false

    if (!isPubliclyExcluded(c.hash, exclusions)) return true

    // A BREAKING change is the one thing a user must be told about, so excluding
    // one refuses at release time, in the safe direction, unless its row names a
    // breaking successor that publishes from this window (public-changelog-superseded.ts).
    if (c.breaking && !hasPublicBreakingSuccessor(c.hash, commits, exclusions, isPublic)) {
      throw new PublicChangelogExclusionError(
        `Commit ${c.hash} is a BREAKING change and cannot be excluded from the ` +
          `public changelog. Users must be told what broke: remove this exclusion, ` +
          `or name a later breaking commit of this window that publishes in supersededBy.`
      )
    }
    return false
  })
}

/**
 * Generate the public changelog. Identical to `generateChangelog` except that an
 * empty commit set still renders a version header plus an explicit note, so the
 * GitHub Release body built from this file is never blank — and that the result
 * goes through `scrubPublicChangelog`, which strips ids written for a reader
 * inside the repository (`(DEC-063)`, `APP-FORMS-109 — …`, `PG-03 …`). This is
 * the generator path for every consumer: the release job's prepend and the
 * dry-run preview.
 * An id the scrub cannot place is left in, and the prose pre-flight reports it.
 */
export function generatePublicChangelog(
  commits: readonly ParsedCommit[],
  version: string,
  previousRef: string,
  date: string
): string {
  if (commits.length === 0) {
    return (
      [
        `## [${version}](${PUBLIC_REPO_URL}/compare/${previousRef}...v${version}) (${date})`,
        '',
        NO_PUBLIC_CHANGES_NOTE,
      ]
        .join('\n')
        .trim() + '\n'
    )
  }

  return scrubPublicChangelog(generateChangelog(commits, version, previousRef, date))
}

// ─── Scope pre-flight ─────────────────────────────────────────────
//
// `--dry-run` compares the scopes of the section it just generated with
// `PUBLIC_SCOPES`, and exits 1 on an unknown one: it may be a private project
// or a customer's name. The release job runs it before anything is written, and
// `Public Changelog Scope Drift` runs the same comparison at every merge.

/**
 * The scope tokens a rendered changelog carries.
 *
 * Deliberately the SAME scope class as `SCOPED_BULLET` in the release-notes
 * parser the binary embeds (`src/domain/kernel/markdown/release-notes.ts`): what
 * a reader sees as a scope is what is checked here.
 */
export function changelogScopes(changelog: string): readonly string[] {
  return [...new Set([...changelog.matchAll(/^- \*\*([a-z0-9-]+)\*\*:/gm)].map(([, s]) => s))]
    .filter((scope): scope is string => scope !== undefined)
    .sort()
}

/**
 * Scopes of a generated changelog that `PUBLIC_SCOPES` does not hold.
 *
 * Empty means the release passes that gate. Non-empty is either a genuine new
 * engine area (add it to `PUBLIC_SCOPES`) or a commit that should never publish
 * under that name (re-scope it by engine area).
 */
export function unknownChangelogScopes(
  publicChangelog: string,
  allowlist: readonly string[]
): readonly string[] {
  const allowed = new Set(allowlist)
  return changelogScopes(publicChangelog).filter((scope) => !allowed.has(scope))
}

/**
 * Lines of a public changelog text that must not publish, and why.
 *
 * The text is irrevocable once cut: each section becomes a release body, and the
 * binary embeds the whole file and prints it (`sovrium changelog`) for as long as
 * the binary runs.
 *
 *   internal-reference   `hasInternalId` — a decision record, a user story, a
 *                        spec id or a self-hosted forge (`INTERNAL_REFERENCE`,
 *                        the pattern applied to the in-binary manual), plus
 *                        the changelog-only batch labels
 *                        (`PG-03`, `C-01`).
 *
 * Applied to the NEW section and to the whole committed `CHANGELOG.md`: a hit
 * anywhere is a regression.
 */
export function publicChangelogProseLeaks(
  publicChangelog: string
): readonly { readonly line: number; readonly text: string; readonly reason: string }[] {
  return publicChangelog
    .split('\n')
    .flatMap((text, index) =>
      hasInternalId(text) ? [{ line: index + 1, text, reason: 'internal-reference' }] : []
    )
}

/**
 * The whole-file prose pre-flight: every leak in the NEW section and in the
 * COMMITTED `CHANGELOG.md` it is about to be prepended to, each labelled
 * with where it sits. Empty means both are publishable.
 */
export function publicProsePreflightLeaks(
  newSection: string,
  committedFile: string
): readonly {
  readonly where: string
  readonly line: number
  readonly text: string
  readonly reason: string
}[] {
  const section = publicChangelogProseLeaks(newSection).map((leak) => ({
    ...leak,
    where: `new section line ${leak.line}`,
  }))
  const committed = publicChangelogProseLeaks(committedFile).map((leak) => ({
    ...leak,
    where: `CHANGELOG.md:${leak.line}`,
  }))
  return [...section, ...committed]
}

/**
 * Extract GitHub issue numbers from commit messages.
 * Matches: Closes #N, Fixes #N, Resolves #N (case-insensitive)
 * Searches both the description (first line) and body.
 */
export function extractIssueReferences(commits: readonly ParsedCommit[]): readonly number[] {
  // The number may not begin with 0. A GitHub issue is never `#0…`, but a hex
  // colour is: an unguarded `#(\d+)` matches the PROSE "--sv-bg resolves #001133,
  // the surface" and yields issue 1133, which CI would then try to close on
  // GitHub (a 404 that reds the job after the tag has been pushed).
  //
  // Deliberately still matches ANYWHERE in the line, not just at the start: GitHub
  // recognises a closing keyword mid-message, and `fix: correct the thing (closes
  // #3)` is a real form used here. Line-anchoring would silently stop closing them.
  const issuePattern = /(?:closes|fixes|resolves)\s+#([1-9]\d*)\b/gi
  const issues = new Set<number>()

  for (const commit of commits) {
    // Strip inline code spans before matching. A reference shown as an EXAMPLE is
    // quoted as code — `fix: correct the thing (closes #123)` — while a genuine
    // directive never is. Without this, a commit that merely DOCUMENTS the
    // convention becomes a live instruction to close someone's issue.
    //
    // A commit that discusses the mid-line form in its own body would otherwise
    // post "Closed by release v<x>" onto an unrelated issue.
    const text = `${commit.description}\n${commit.body}`.replace(/`[^`]*`/g, ' ')
    for (const match of text.matchAll(issuePattern)) {
      issues.add(Number(match[1]))
    }
  }

  return [...issues].sort((a, b) => a - b)
}

// ─── Git Integration ──────────────────────────────────────────────

export interface GitAdapter {
  /**
   * Nearest RELEASE tag reachable from HEAD, or null when none is reachable.
   * Implementations MUST restrict resolution to `RELEASE_TAG_GLOB` — an
   * unfiltered `git describe` is the defect this contract exists to prevent.
   */
  readonly getLatestTag: () => Promise<string | null>
  /**
   * Every release tag present in the repository, regardless of reachability from
   * HEAD. Used purely to tell "this project has never released" (legitimate null
   * baseline) apart from "releases exist but we cannot see them" (shallow clone,
   * unfetched tags, orphaned history) — which must fail rather than analyze all
   * of history as if it were the first release.
   */
  readonly listReleaseTags: () => Promise<readonly string[]>
  /**
   * The one root commit of HEAD when HEAD's history has nothing in common with
   * `tag`, otherwise null. The public repository began with a single root commit
   * beside the older tags, which stay where they were.
   */
  readonly getUnrelatedRoot: (tag: string) => Promise<string | null>
  readonly getLog: (from: string | null) => Promise<string>
  readonly getCurrentVersion: () => Promise<string>
  /**
   * Map of abbreviated commit hash → paths that commit changed, for the same range
   * as `getLog`. Batched into ONE git invocation rather than a `git show` per commit.
   */
  readonly getChangedFiles: (from: string | null) => Promise<ReadonlyMap<string, readonly string[]>>
  /** The release this tree carries across its root commit. Read on a fresh root only. */
  readonly getCarriedRelease?: () => Promise<CarriedRelease | null>
}

/**
 * Parse `git log --name-only` output delimited by NUL + hash markers into a
 * hash → paths map.
 *
 * Expected shape per record (leading %x00 makes the first field the hash):
 *   <hash>\n<path>\n<path>\n…
 */
export function parseChangedFiles(raw: string): ReadonlyMap<string, readonly string[]> {
  const result = new Map<string, readonly string[]>()

  for (const chunk of raw.split('\0')) {
    const lines = chunk
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)

    const [hash, ...paths] = lines
    if (!hash) continue

    // A merge or empty-tree commit yields no paths — record it so the hash is
    // known-but-empty rather than missing (both classify as non-product).
    result.set(hash, paths)
  }

  return result
}

/**
 * `git describe --match` / `git tag --list` — a local index read that answers
 * in well under a second on any real checkout. Not the same budget as a log
 * read below: these two never stream a release's worth of commit bodies.
 */
const GIT_QUERY_TIMEOUT_MS = 15_000

/**
 * Run a git command as argv through `CommandService` and return trimmed stdout.
 *
 * Argv rather than a shell string: `RELEASE_TAG_GLOB` and a git format string
 * both need to reach the child byte-for-byte, and an argv element is never
 * re-split or re-quoted the way a `/bin/sh -c` string would be. Failure
 * behaviour matches the previous `execSync`-based `run`: a non-zero exit
 * rejects the returned promise, and callers decide per call whether that is a
 * legitimate "none" (catch it) or a real failure (let it propagate).
 */
const runGit = (argv: readonly string[], timeout: number, cwd?: string): Promise<string> =>
  Effect.runPromise(
    spawn(argv, { timeout, ...(cwd ? { cwd } : {}) }).pipe(
      Effect.map((result) => result.stdout.trim()),
      Effect.provide(CommandServiceLive)
    )
  )

/**
 * The real, git-backed adapter.
 *
 * Exported (and `cwd`-parameterised) so the tag-resolution contract can be pinned
 * against a REAL throwaway git repository. A fake adapter cannot catch a missing
 * `--match` flag — that flag lives here, not in the pure logic — and a missing
 * `--match` is exactly the defect this module guards.
 */
export function createRealGitAdapter(cwd?: string): GitAdapter {
  const git = (argv: readonly string[], timeout: number): Promise<string> =>
    runGit(argv, timeout, cwd)
  const query = async (argv: readonly string[]): Promise<readonly string[]> =>
    (await git(argv, gitLogTimeoutMs())).split('\n').filter(Boolean)
  return {
    getLatestTag: async () => {
      try {
        // --match is NOT optional: see RELEASE_TAG_GLOB.
        return await git(
          ['git', 'describe', '--tags', '--abbrev=0', '--match', RELEASE_TAG_GLOB],
          GIT_QUERY_TIMEOUT_MS
        )
      } catch {
        // `git describe` exits non-zero when no matching tag is reachable. That is
        // a legitimate answer ("none"), not an error — resolveBaseline decides
        // whether "none" is acceptable here.
        return null
      }
    },
    listReleaseTags: async () => {
      try {
        const out = await git(['git', 'tag', '--list', RELEASE_TAG_GLOB], GIT_QUERY_TIMEOUT_MS)
        return out
          .split('\n')
          .map((t) => t.trim())
          .filter(Boolean)
      } catch {
        return []
      }
    },
    getUnrelatedRoot: async (tag: string) => {
      // A shallow clone's roots are only where the clone was cut.
      const [shallow] = await query(['git', 'rev-parse', '--is-shallow-repository'])
      if (shallow !== 'false') return null
      const [root, ...others] = await query(['git', 'rev-list', '--max-parents=0', 'HEAD'])
      if (root === undefined || others.length > 0) return null
      // Two histories that share a commit share the root of that commit.
      const tagRoots = await query(['git', 'rev-list', '--max-parents=0', tag])
      return tagRoots.includes(root) ? null : root
    },
    getLog: async (from: string | null) => {
      // Use %x00 as commit delimiter, %B for full body
      const range = from ? `${from}..HEAD` : 'HEAD'
      // Deliberately NOT wrapped in try/catch, unlike getLatestTag above — the
      // asymmetry is the point. A tag lookup can legitimately answer "none"; a log
      // read cannot. An unreadable range is a broken repository, never an empty
      // history, and swallowing it is exactly what once let a real failure
      // masquerade as "nothing to release". Let it throw: the CI gate already
      // aborts the release on a non-zero exit.
      return git(['git', 'log', range, '--format=%h %s%n%b%x00'], gitLogTimeoutMs())
    },
    getCurrentVersion: async () => {
      const pkgPath = join(process.cwd(), 'package.json')
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8')) as { version: string }
      return pkg.version
    },
    getChangedFiles: async (from: string | null) => {
      // Same range semantics as getLog. Leading %x00 delimits records so the hash
      // is always the first line of a chunk; --name-only appends the paths.
      const range = from ? `${from}..HEAD` : 'HEAD'
      // Also deliberately uncaught — see getLog. An empty Map here is worse than a
      // crash: isProductCommit would classify every commit as non-product and ship
      // an EMPTY public changelog over a real release.
      // --no-renames: rename detection reads blobs, which the release job's partial clone
      // lacks and `lib/git-env.ts` forbids fetching. A move then lists BOTH paths, so a file
      // leaving a product path makes its commit a product commit: the product lost a file.
      const argv = ['git', 'log', range, '--no-renames', '--name-only', '--format=%x00%h']
      return parseChangedFiles(await git(argv, gitLogTimeoutMs()))
    },
    getCarriedRelease: () => readCarriedRelease(cwd ?? process.cwd()),
  }
}

// ─── Release Baseline Resolution ──────────────────────────────────

/**
 * Raised when the release baseline cannot be established with confidence.
 *
 * This class exists because the failure it guards is SILENT by nature: a wrong
 * baseline still produces a plausible-looking changelog and a plausible-looking
 * version bump. Refusing to answer is strictly better than answering wrongly, so
 * every ambiguous state below throws instead of falling back.
 */
export class ReleaseBaselineError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ReleaseBaselineError'
  }
}

export interface ReleaseBaseline {
  /**
   * The git ref the commit range starts at, or null on a genuine first release.
   * This is the SINGLE source of truth for the analyzed range: both the git log
   * and the changelog's compare link are derived from it, so the two cannot
   * disagree.
   */
  readonly ref: string | null
  /** True when `ref` came from an explicit `--from`, which relaxes the checks below. */
  readonly explicit: boolean
  /** True when `ref` is the root commit of a history that holds no release yet. */
  readonly freshRoot?: true
}

/**
 * Establish the commit range's starting point, refusing to guess.
 *
 * Four states are accepted:
 *   1. An explicit `--from <ref>` — operator intent, taken verbatim.
 *   2. A reachable release tag matching RELEASE_TAG_PATTERN.
 *   3. No release tags anywhere in the repo — a genuine first release.
 *   4. A history with one root commit and nothing in common with the tag of the
 *      version package.json states. That root was pushed as the tree of that
 *      release, so the range starts at it and the version comes from
 *      package.json; a release still pending when the root was made comes with it
 *      (carried-release.ts). It stops applying at the first tag cut on that history.
 *
 * Everything else throws:
 *   - Release tags exist but none is reachable from HEAD (shallow clone, tags not
 *     fetched, orphaned branch). Analyzing all of history here would silently
 *     produce a changelog spanning the entire project.
 *   - The resolved tag matches the glob but not the strict semver pattern.
 *   - The resolved tag disagrees with package.json about what last shipped. These
 *     two are independent records of the same fact; when they diverge, one of them
 *     is wrong and this script cannot tell which.
 */
export async function resolveBaseline(git: GitAdapter, fromTag?: string): Promise<ReleaseBaseline> {
  if (fromTag) return { ref: fromTag, explicit: true }

  const tag = await git.getLatestTag()

  if (tag === null) {
    const existing = await git.listReleaseTags()
    if (existing.length > 0) {
      const published = `v${await git.getCurrentVersion()}`
      const root = existing.includes(published) ? await git.getUnrelatedRoot(published) : null
      if (root !== null) return { ref: root, explicit: false, freshRoot: true }
      throw new ReleaseBaselineError(
        `No release tag is reachable from HEAD, but ${existing.length} release tag(s) ` +
          `exist in this repository (latest seen: ${existing[existing.length - 1]}).\n` +
          `Refusing to analyze all of history as a first release — the changelog and ` +
          `version bump would both be wrong.\n` +
          `Likely causes: a shallow clone (use fetch-depth: 0), tags not fetched ` +
          `(git fetch --tags), or HEAD on a branch that predates the first release.\n` +
          `To override deliberately, pass --from <ref>.`
      )
    }
    // No release tags at all: genuine first release, analyze from the root commit.
    return { ref: null, explicit: false }
  }

  if (!RELEASE_TAG_PATTERN.test(tag)) {
    throw new ReleaseBaselineError(
      `Resolved release baseline "${tag}" matches the release glob ` +
        `'${RELEASE_TAG_GLOB}' but is not a release version (expected vMAJOR.MINOR.PATCH).\n` +
        `Refusing to use it as the release baseline. Delete or rename the tag, ` +
        `or pass --from <ref> explicitly.`
    )
  }

  return { ref: tag, explicit: false }
}

/**
 * Cross-check the two independent records of "what shipped last": the newest
 * reachable release tag, and package.json's version.
 *
 * Historically the changelog HEADER was built from package.json while its BODY was
 * built from the tag, so a divergence rendered a compare link over a range the body
 * did not cover — and nothing noticed. The header now derives from the tag, and
 * this check makes the remaining divergence (the bump arithmetic, which is still
 * computed from package.json) impossible to hit silently.
 */
export function assertBaselineMatchesPackage(baseline: ReleaseBaseline, version: string): void {
  if (baseline.explicit || baseline.freshRoot || baseline.ref === null) return

  if (baseline.ref !== `v${version}`) {
    throw new ReleaseBaselineError(
      `Release baseline mismatch: the newest reachable release tag is ` +
        `"${baseline.ref}" but package.json says "${version}" (expected tag "v${version}").\n` +
        `These are two records of the same fact and they disagree, so the commit ` +
        `range and the version arithmetic would be computed from different points.\n` +
        `Likely causes: package.json bumped without tagging, a release tag pushed ` +
        `without the version commit, or a missing tag fetch.\n` +
        `To override deliberately, pass --from <ref>.`
    )
  }
}

/** The release the root commit carries, if any: refused when it follows another release. */
async function carriedAcross(
  git: GitAdapter,
  baseline: ReleaseBaseline,
  version: string
): Promise<CarriedRelease | null> {
  if (!baseline.freshRoot) return null
  const carried = (await git.getCarriedRelease?.()) ?? null
  if (carried !== null && carried.from !== `v${version}`) {
    throw new ReleaseBaselineError(
      `The carried release starts at ${carried.from}, but package.json says "${version}".\n` +
        `Its notes belong to another release: write it again where its commits are ` +
        `(bun run release:carry), or remove it.`
    )
  }
  return carried
}

// ─── Main Analysis ────────────────────────────────────────────────

export function analyzeCommits(rawLog: string): readonly ParsedCommit[] {
  if (!rawLog.trim()) return []

  return rawLog
    .split('\0')
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map(parseCommit)
    .filter((c): c is ParsedCommit => c !== null)
}

export interface AnalyzeOptions {
  /** A release rehearsal: a patch release even when no commit is releasable. */
  readonly rehearse?: boolean
}

export async function analyze(
  git: GitAdapter,
  fromTag?: string,
  options: AnalyzeOptions = {}
): Promise<AnalysisResult> {
  const currentVersion = await git.getCurrentVersion()

  const baseline = await resolveBaseline(git, fromTag)
  assertBaselineMatchesPackage(baseline, currentVersion)
  const carried = await carriedAcross(git, baseline, currentVersion)

  const latestTag = baseline.ref
  // Independent single-threaded walks (./git-log-budget): side by side, not summed.
  const [rawLog, changedFiles] = await Promise.all([
    git.getLog(latestTag),
    git.getChangedFiles(latestTag),
  ])
  const commits = analyzeCommits(rawLog)

  // The bump is computed on the FULL commit set: filtering is presentation-only, so
  // a `feat:` outside the product paths still bumps the minor. Version numbers must
  // not shift because of a display rule.
  const bump =
    higherBump(determineBump(commits), carried?.bump ?? null) ?? (options.rehearse ? 'patch' : null)
  const closesIssues = [
    ...new Set([...extractIssueReferences(commits), ...(carried?.closesIssues ?? [])]),
  ].sort((a, b) => a - b)

  const productCommits = filterProductCommits(commits, changedFiles)
  const counts = {
    commitCount: commits.length + (carried?.commits ?? 0),
    publicCommitCount: productCommits.length + (carried?.publicCommits ?? 0),
    closesIssues,
    baselineRef: baseline.ref,
    carriedFrom: carried?.from ?? null,
  }

  if (!bump) {
    return {
      bump: null,
      currentVersion,
      newVersion: null,
      changelog: '',
      ...counts,
    }
  }

  const newVersion = bumpVersion(currentVersion, bump)
  const today = new Date().toISOString().split('T')[0]!

  // The compare link's left side is the ref the log was actually taken from — NOT
  // package.json — so the header can never advertise a range the body does not
  // cover. On a genuine first release there is no previous ref; fall back to the
  // package version so the link still renders.
  const previousRef = baseline.ref ?? `v${currentVersion}`
  const own = generatePublicChangelog(productCommits, newVersion, previousRef, today)

  // A carried release and the one before it share no history, so there is nothing to
  // compare: its heading links to the release page (`release-notes.ts` wants a link).
  const changelog =
    carried === null
      ? own
      : withCarriedSections(
          own.replace(
            `/compare/${previousRef}...v${newVersion})`,
            () => `/releases/tag/v${newVersion})`
          ),
          carried.sections
        )

  return {
    bump,
    currentVersion,
    newVersion,
    changelog,
    ...counts,
  }
}

// ─── CLI Entry Point ──────────────────────────────────────────────

/**
 * Print the scope pre-flight for a generated changelog.
 *
 * Returns false on an unknown scope, so the caller can exit non-zero — a
 * preview that reports a doomed release with a zero exit code is a preview
 * somebody skims past.
 */
function reportScopePreflight(changelog: string): boolean {
  const unknown = unknownChangelogScopes(changelog, PUBLIC_SCOPES)
  const total = changelogScopes(changelog).length

  if (unknown.length === 0) {
    console.log(
      `Scope pre-flight: ${total} distinct scope(s), all present in ` +
        `PUBLIC_SCOPES (${PUBLIC_SCOPES.length} names).`
    )
    return true
  }

  printStderr('')
  printStderr(
    `Scope pre-flight FAILED — ${unknown.length} of ${total} changelog scope(s) are not in PUBLIC_SCOPES:`
  )
  unknown.forEach((scope) => printStderr(`  ${scope}`))
  printStderr('')
  printStderr('  A genuine public engine area: add it to scripts/release/public-scopes.ts.')
  printStderr('  A private project or customer name: the commit should not publish under it.')
  printStderr('  Re-scope it by engine area, or exclude it via PUBLIC_CHANGELOG_EXCLUSIONS.')
  printStderr('')
  return false
}

/**
 * Print the public-prose pre-flight: the internal-reference pattern, before the
 * tag, over BOTH the new section and the committed `CHANGELOG.md` it will be
 * prepended to — the binary embeds the whole file, so a clean section on top of a
 * dirty history still publishes the history. Returns false when any line in
 * either must not publish.
 */
function reportProsePreflight(publicChangelog: string, committedPath: string): boolean {
  // Fail closed. A missing file must not read as "the history is clean".
  if (!existsSync(committedPath)) {
    printStderr(`Public prose pre-flight FAILED — ${committedPath} not found.`)
    return false
  }
  const committed = readFileSync(committedPath, 'utf-8')
  const leaks = publicProsePreflightLeaks(publicChangelog, committed)
  if (leaks.length === 0) {
    console.log(
      'Public prose pre-flight: no internal reference in the ' +
        `new section nor in the ${committed.split('\n').length} committed lines of ` +
        'CHANGELOG.md. This is what the release body and `sovrium changelog` will print.'
    )
    return true
  }
  printStderr('')
  printStderr('Public prose pre-flight FAILED — these lines must not publish:')
  printStderr('')
  leaks.forEach((leak) => printStderr(`  ${leak.where} [${leak.reason}]: ${leak.text}`))
  printStderr('')
  printStderr('  The release body is public and the binary embeds the whole file for good.')
  printStderr('  In the NEW section: reword the commit for a stranger (no DEC/GD/US/spec ids,')
  printStderr('  no batch labels, no customer name), or exclude it via')
  printStderr('  PUBLIC_CHANGELOG_EXCLUSIONS. In the COMMITTED file: reword that line, then run')
  printStderr('  `bun run build:changelog` so the copy the binary embeds follows.')
  printStderr('')
  return false
}

/**
 * Resolve where the JSON document should be written, if anywhere.
 *
 * `--output <path>` wins over `ANALYZE_OUTPUT_FILE`, so a caller that cannot
 * shape its own argv can still pick a destination through the environment while
 * an explicit flag overrides it.
 *
 * Two shapes deliberately resolve to "no file" rather than to a path:
 *
 *   - an EMPTY value in either position, because an unset CI variable
 *     interpolates to `''` and writing to `''` throws where doing nothing is the
 *     correct behaviour;
 *   - `--output` followed by another flag (or by nothing), because
 *     `--output --dry-run` means the operator forgot the path, and silently
 *     creating a file named `--dry-run` is worse than ignoring the flag.
 *
 * Returning `undefined` in both cases keeps the stdout contract: no destination
 * means the JSON goes to stdout exactly as it always has.
 */
export function resolveOutputPath(
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>> = process.env
): string | undefined {
  const flagIndex = args.indexOf('--output')
  const fromFlag = flagIndex === -1 ? undefined : args[flagIndex + 1]
  if (fromFlag !== undefined && fromFlag !== '' && !fromFlag.startsWith('--')) {
    return fromFlag
  }

  const fromEnv = env['ANALYZE_OUTPUT_FILE']
  return fromEnv !== undefined && fromEnv !== '' ? fromEnv : undefined
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const dryRun = args.includes('--dry-run')
  const fromIndex = args.indexOf('--from')
  const fromTag = fromIndex !== -1 && args[fromIndex + 1] ? args[fromIndex + 1] : undefined

  const git = createRealGitAdapter()

  let result: AnalysisResult
  try {
    result = await analyze(git, fromTag, { rehearse: args.includes('--rehearse') })
  } catch (error) {
    if (error instanceof ReleaseBaselineError) {
      // Fail LOUDLY and non-zero. A release that cannot establish its baseline must
      // stop the pipeline, never emit a plausible-looking JSON result that CI would
      // happily turn into a tag, a changelog, and a GitHub Release.
      printStderr('')
      printStderr('Release baseline could not be established')
      printStderr(error.message)
      printStderr('')
      process.exit(1)
    }
    throw error
  }

  // Written BEFORE the dry-run branch so `--dry-run --output x` produces both the
  // human-readable report and the machine-readable document, and so the file
  // exists even when the scope pre-flight below exits 1 — a failed pre-flight is
  // exactly when someone wants to read what was analyzed.
  const outputPath = resolveOutputPath(args)
  if (outputPath !== undefined) {
    // The trailing newline makes the file byte-identical to what `console.log`
    // put on stdout, so the two paths are interchangeable for any consumer and a
    // regression can be caught by a plain `cmp`. It also keeps the file a
    // well-formed text file; `jq` is indifferent either way.
    const document = `${JSON.stringify(result)}\n`
    writeFileSync(outputPath, document, 'utf8')
    // Bytes, not `String.length`: the changelog carries non-ASCII characters, so
    // UTF-16 code units would under-report exactly the number this flag exists to
    // keep an eye on.
    printStderr(`Analysis written to ${outputPath} (${Buffer.byteLength(document, 'utf8')} bytes)`)
  }

  if (dryRun) {
    console.log('')
    console.log('Commit Analysis')
    console.log(`  Current version: ${result.currentVersion}`)
    console.log(
      `  Baseline: ${result.baselineRef ?? '(none — first release, analyzing all history)'}` +
        `  →  range ${result.baselineRef ? `${result.baselineRef}..HEAD` : 'HEAD'}`
    )
    if (result.carriedFrom !== null) {
      console.log(`  Carried in the tree: the release pending since ${result.carriedFrom}`)
    }
    console.log(`  Commits analyzed: ${result.commitCount}`)
    console.log(
      `  Product commits:  ${result.publicCommitCount} (public) / ` +
        `${result.commitCount - result.publicCommitCount} internal-only`
    )
    console.log(`  Bump: ${result.bump ?? 'none (no releasable commits)'}`)
    if (result.newVersion) {
      console.log(`  New version: ${result.newVersion}`)
    }
    if (result.closesIssues.length > 0) {
      console.log(`  Closes GitHub issues: ${result.closesIssues.map((n) => `#${n}`).join(', ')}`)
    }
    console.log('')
    if (result.changelog) {
      console.log('Changelog:')
      console.log(result.changelog)
      const scopesPass = reportScopePreflight(result.changelog)
      const prosePasses = reportProsePreflight(
        result.changelog,
        join(import.meta.dir, '..', '..', 'CHANGELOG.md')
      )
      if (!scopesPass || !prosePasses) {
        process.exit(1)
      }
    } else {
      console.log('No changelog to generate.')
    }
    return
  }

  // JSON output for CI consumption. Suppressed when a destination was given: the
  // document is already in the file, and duplicating 342 KB into the job log
  // serves no reader.
  if (outputPath === undefined) {
    console.log(JSON.stringify(result))
  }
}

// Only run main when executed directly (not imported)
if (import.meta.main) {
  await main()
}
