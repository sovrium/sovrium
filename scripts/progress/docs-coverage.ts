/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * User Story → Docs Coverage (ADR-035 D9).
 *
 * The product contract chain already exists and is machine-readable:
 * `FEATURES.md` → `## US-` stories → acceptance-criteria tables naming spec
 * ids → `specs/**`. The manual plugs INTO that chain rather than beside it:
 * every story the product actually implements must be cited by exactly one
 * article, via `stories:` in a section manifest.
 *
 * ## Three severities, and the reason they differ
 *
 * **Error, today.** A `stories:` entry naming an id no `## US-` heading
 * defines, and the SAME id cited by two articles. Both are defects in the
 * manifest rather than gaps in the corpus: the first renders a Behaviour block
 * from nothing, the second publishes one story's criteria under two articles
 * and makes the coverage denominator lie. Neither has a backlog to drain, so
 * neither waits.
 *
 * **Ratcheted, report-only.** An implemented story cited by no article. There
 * are hundreds of these while the corpus is being written, and a gate that has
 * to be skipped teaches its reader to skip the next one. So the cited count is
 * frozen in `scripts/baselines/docs-story-coverage.json` and may only go UP.
 * The `--strict` flip is C5's, when every implemented story is cited.
 *
 * **Transitive.** A `FEATURES.md` row with Status `Covered` whose story is not
 * cited. Same severity as the row above and reported beside it, because the
 * feature table is the entry point a reader starts from: a `Covered` feature
 * with no article is the shape of the promise the manual exists to keep.
 *
 * ## What "implemented" means here
 *
 * A story is implemented when at least one acceptance criterion is ✅ — the
 * spec is AUTHORED and is not `test.fixme()`. `bun run progress` never runs
 * Playwright, so this is a presence signal, not a passing one. A story whose
 * every row is a placeholder is NOT in the denominator: the manual must not be
 * required to describe behaviour that does not exist yet.
 *
 * A story about one particular app is out of the denominator entirely: it
 * describes that app, not the platform the binary ships.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SECTIONS } from '@/docs/sections'
import { walkSync } from '../lib/drift/walk'
import { parseUserStorySections } from '../lib/user-story-criteria'
import { PERSONA_STORY_ROOTS } from '../lib/user-story-personas'
import { parseFeaturesMd } from './features-parser'

/**
 * The platform persona folders, from the one shared list, and nothing else.
 */
export const PLATFORM_STORY_ROOTS: readonly string[] = PERSONA_STORY_ROOTS

/** The ratchet's committed floor. */
const BASELINE_PATH = 'scripts/baselines/docs-story-coverage.json'

/**
 * A floor on the WALK, not on the findings.
 *
 * 500 is well under the ~960 headings the persona folders hold, and it catches the
 * failure this analysis is most exposed to: a renamed folder makes the walk
 * return nothing, every story vanishes from the denominator, and "0 uncited"
 * reads exactly like complete coverage.
 */
export const MIN_STORIES_WALKED = 500

/** One story as the coverage analysis sees it. */
export interface StoryRecord {
  readonly id: string
  readonly title: string
  readonly file: string
  /** At least one ✅ acceptance criterion. */
  readonly implemented: boolean
  /** The feature domain from `FEATURES.md`, when the story appears there. */
  readonly domain?: string
}

/** One finding. */
export interface CoverageIssue {
  /**
   * `error` and `warning` gate `--strict`; `suggestion` is counted and printed
   * and deliberately does not. The two ratcheted classes are suggestions while
   * the corpus is being written — see the header.
   */
  readonly severity: 'error' | 'warning' | 'suggestion'
  readonly code: 'UNKNOWN_STORY' | 'DUPLICATE_CITATION' | 'UNCITED_STORY' | 'UNCITED_COVERED_ROW'
  readonly message: string
}

/** What one run measured. */
export interface StoryCoverage {
  readonly walked: number
  readonly implemented: number
  readonly cited: number
  readonly fixmeOnly: number
  readonly articles: number
  readonly issues: readonly CoverageIssue[]
  /**
   * The ids an article cites, for the `Documented` column in SPEC-PROGRESS.md.
   *
   * A SET rather than a per-domain tally, deliberately. SPEC-PROGRESS.md groups
   * by the domain a story's own file declares, while `FEATURES.md` groups by
   * its table section, and the two do not always spell a domain the same way. A
   * tally keyed by one of them and rendered under the other prints an em dash
   * for every row — a column of nothing, which reads as "no story is
   * documented" rather than as a key mismatch. Handing back the ids lets the
   * renderer count them against the stories it already holds.
   */
  readonly citedIds: ReadonlySet<string>
}

/** Every `## US-` heading under the platform persona folders. */
export const readPlatformStories = (root: string): readonly StoryRecord[] =>
  PLATFORM_STORY_ROOTS.flatMap((storyRoot) => {
    const absolute = join(root, storyRoot)
    if (!existsSync(absolute)) return []
    return walkSync({ root: absolute, extensions: ['.md'] }).flatMap((file) =>
      parseUserStorySections(readFileSync(file, 'utf8')).map((section) => ({
        id: section.id,
        title: section.title,
        file: file.slice(root.length + 1),
        implemented: section.criteria.some((row) => row.complete),
      }))
    )
  })

/** Every `stories:` citation in the section manifests, article by article. */
export const readCitations = (): readonly { readonly slug: string; readonly id: string }[] =>
  SECTIONS.flatMap((section) =>
    section.articles.flatMap((article) => article.stories.map((id) => ({ slug: article.slug, id })))
  )

/** Run the analysis over a real tree. */
export const analyseStoryCoverage = (root: string): StoryCoverage => {
  const stories = readPlatformStories(root)
  const byId = new Map(stories.map((story) => [story.id, story] as const))
  const citations = readCitations()

  // An id cited by two articles publishes one story's criteria twice and makes
  // the denominator lie — an error today, because there is no backlog of them
  // to drain and the fix is a one-line manifest edit.
  const citedIds = new Map<string, string[]>()
  for (const citation of citations) {
    citedIds.set(citation.id, [...(citedIds.get(citation.id) ?? []), citation.slug])
  }

  const unknown = [...citedIds.keys()]
    .filter((id) => !byId.has(id))
    .toSorted()
    .map((id): CoverageIssue => ({
      severity: 'error',
      code: 'UNKNOWN_STORY',
      message:
        `\`stories:\` cites ${id}, which no \`## US-\` heading defines under ` +
        `${PLATFORM_STORY_ROOTS.join(', ')}. Its Behaviour block would render from nothing.`,
    }))

  const duplicates = [...citedIds.entries()]
    .filter(([, slugs]) => slugs.length > 1)
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([id, slugs]): CoverageIssue => ({
      severity: 'error',
      code: 'DUPLICATE_CITATION',
      message:
        `${id} is cited by ${slugs.length} articles (${slugs.toSorted().join(', ')}). ` +
        'A story belongs to exactly one article, or its criteria publish twice and the ' +
        'coverage denominator counts it once.',
    }))

  const implemented = stories.filter((story) => story.implemented)
  const uncited = implemented.filter((story) => !citedIds.has(story.id))
  const uncitedIssue: readonly CoverageIssue[] =
    uncited.length === 0
      ? []
      : [
          {
            severity: 'suggestion',
            code: 'UNCITED_STORY',
            message:
              `${uncited.length} implemented stor(y/ies) are cited by no article. ` +
              'Ratcheted, not gated: the cited count may only go UP while the corpus is ' +
              `being written. First: ${uncited
                .slice(0, 5)
                .map((story) => story.id)
                .join(', ')}.`,
          },
        ]

  // The transitive half. A `FEATURES.md` row is the entry point a reader starts
  // from, so a `Covered` feature with no article is the exact promise the
  // manual exists to keep, stated in the table and unkept in the corpus.
  const featuresPath = join(root, 'docs/user-stories/FEATURES.md')
  const features = existsSync(featuresPath)
    ? parseFeaturesMd(readFileSync(featuresPath, 'utf8')).entries
    : []
  const coveredRows = features.filter((entry) => entry.status === 'Covered')
  const uncoveredRows = coveredRows.filter((entry) => !citedIds.has(entry.usId))
  const coveredIssue: readonly CoverageIssue[] =
    uncoveredRows.length === 0
      ? []
      : [
          {
            severity: 'suggestion',
            code: 'UNCITED_COVERED_ROW',
            message:
              `${uncoveredRows.length} FEATURES.md row(s) with Status \`Covered\` name a story ` +
              'no article cites. Ratcheted with the row above. First: ' +
              `${uncoveredRows
                .slice(0, 5)
                .map((entry) => entry.usId)
                .join(', ')}.`,
          },
        ]

  return {
    walked: stories.length,
    implemented: implemented.length,
    cited: implemented.length - uncited.length,
    fixmeOnly: stories.length - implemented.length,
    articles: SECTIONS.reduce((total, section) => total + section.articles.length, 0),
    issues: [...unknown, ...duplicates, ...uncitedIssue, ...coveredIssue],
    citedIds: new Set(citedIds.keys()),
  }
}

// =============================================================================
// The ratchet
// =============================================================================

/** The committed baseline shape. */
export interface StoryCoverageBaseline {
  readonly cited: number
  readonly implemented: number
  readonly note: string
}

export const readStoryCoverageBaseline = (root: string): StoryCoverageBaseline | undefined => {
  const path = join(root, BASELINE_PATH)
  if (!existsSync(path)) return undefined
  return JSON.parse(readFileSync(path, 'utf8')) as StoryCoverageBaseline
}

export const writeStoryCoverageBaseline = (root: string, coverage: StoryCoverage): void =>
  writeFileSync(
    join(root, BASELINE_PATH),
    `${JSON.stringify(
      {
        cited: coverage.cited,
        implemented: coverage.implemented,
        note:
          'User Story -> Docs Coverage ratchet. `cited` may never DECREASE. Refreeze only ' +
          'when it has gone UP, and never to accommodate a deletion.',
      },
      null,
      2
    )}\n`
  )

/** Whether the cited count went DOWN. That is an ERROR, ratchet or not. */
export const citedRegression = (
  coverage: StoryCoverage,
  baseline: StoryCoverageBaseline | undefined
): CoverageIssue | undefined =>
  baseline !== undefined && coverage.cited < baseline.cited
    ? {
        severity: 'error',
        code: 'UNCITED_STORY',
        message:
          `Docs coverage went BACKWARDS: ${coverage.cited} cited against a baseline of ` +
          `${baseline.cited}. An article was deleted or a \`stories:\` entry dropped. Restore ` +
          'it, or refreeze deliberately once the count has gone up again.',
      }
    : undefined

/** The census line, printed on every run. */
export const formatStoryCoverageCensus = (
  coverage: StoryCoverage,
  baseline: StoryCoverageBaseline | undefined
): string =>
  `${coverage.walked} stor(y/ies) walked / ${coverage.implemented} implemented / ` +
  `${coverage.cited} cited / ${coverage.implemented - coverage.cited} uncited / ` +
  `${coverage.fixmeOnly} not-yet-authored, across ${coverage.articles} article(s)` +
  (baseline === undefined ? '' : `; ratchet floor ${baseline.cited}`)

/**
 * The `Documented` cell: how many of a domain's AUTHORED stories an article
 * cites.
 *
 * The denominator is the authored count rather than the story count, so the
 * cell answers the question the coverage contract asks — every IMPLEMENTED
 * story is documented — rather than demanding an article for a placeholder.
 */
export const documentedCell = (coverage: StoryCoverage, authoredIds: readonly string[]): string =>
  authoredIds.length === 0
    ? '—'
    : `${authoredIds.filter((id) => coverage.citedIds.has(id)).length}/${authoredIds.length}`
