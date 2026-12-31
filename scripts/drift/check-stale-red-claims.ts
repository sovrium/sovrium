#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Stale RED Claim Drift — prose that says a test is pinned when it is not.
 *
 * ONE ASSERTION
 * -------------
 * A comment that says "these tests ARE `test.fixme()`" inside a file holding
 * zero `test.fixme(` calls is a SYNTACTIC CONTRADICTION. The sentence names an
 * API call, the file does not make it, and the two cannot both be true. That is
 * decidable without reading intent, which is the entire reason this check
 * exists in this shape and not a wider one.
 *
 * WHY A CHECK
 * ------------------------
 * Turning a spec GREEN removes its `.fixme` marker. The marker is one token; the
 * paragraph three hundred lines above it that explains WHY the spec is red is
 * prose, and nothing links them. So the marker goes and the paragraph stays, and
 * the next reader finds a header stating that a shipped feature is
 * unimplemented. The baseline is empty, and this check holds it there.
 *
 * THE DETECTOR IS LINE-ANCHORED, AND THAT IS LOAD-BEARING
 * ------------------------------------------------------
 * `grep -rl 'test\.fixme('` also matches files that merely talk about it. Every
 * question here is asked with the anchored form `^\s*test\.fixme\(` — the
 * spelling CLAUDE.md itself specifies — because the unanchored one cannot tell
 * a call from a sentence about a call, which is precisely the confusion this
 * check exists to resolve.
 *
 * WHY A TEMPLATE SET AND NOT "ANY MENTION"
 * ----------------------------------------
 * "A comment mentions `.fixme` while the file has none" would flag CORRECT
 * prose too:
 *
 *   negation        `specs/admin/dashboard/login.spec.ts` — "not planning stubs
 *                   (there are zero `.fixme` markers)". True, and flagged.
 *   counterfactual  `specs/links/short-links.spec.ts` — "a `.fixme()` here would
 *                   hide a real regression." A reason NOT to pin, and flagged.
 *
 * Detecting the negation and exempting it misfiles in BOTH directions: a
 * polarity window around each mention suppresses genuine claims ("Every test
 * here is `test.fixme()`" two clauses after "no records table to PATCH") and
 * admits historical ones.
 *
 * So there is NO exemption rule here. Instead the check recognises a closed set
 * of PRESENT-TENSE POSITIVE templates — the phrasings this repository authors
 * when it pins a spec. A negation does not match a positive template, so it is
 * never seen rather than seen-and-excused, and no interpretation happens.
 * RECALL IS NOT MEASURED AND CANNOT BE — a stale claim phrased outside these
 * templates is invisible, and there is no way to size that set.
 *
 * The templates are also CALIBRATED rather than invented: they also fire on
 * files that DO hold real `test.fixme(` calls, where the same sentences are
 * TRUE. A template that only ever matched stale prose would be
 * indistinguishable from one that matched a typo.
 *
 * ENFORCING, VIA A COMMITTED BASELINE
 * -----------------------------------
 * Unlike `Spec Oracle Drift` and `Island Props Forwarding`, the population here
 * is not partly legitimate — every finding is a defect. So report-only would be
 * the wrong shape: it would print real defects forever and fix none.
 * {@link BASELINE_PATH} freezes the known findings, a new one fails
 * immediately, and a baseline entry whose file is now clean ALSO fails — so the
 * backlog ratchets down and cannot silently refill.
 *
 * WHAT FAILS WHEN THERE IS NOTHING TO FIND
 * ----------------------------------------
 * CORPUS floors and six canaries. A detector that quietly stops matching would
 * otherwise report a clean corpus, which is the worst outcome a drift check can
 * produce.
 *
 * The floors sit on the two directory WALKS — {@link MIN_SPEC_FILES} and
 * {@link MIN_USER_STORY_FILES}. Nothing else is floored, and the rule is
 * general:
 *
 *   NEVER FLOOR A POPULATION THAT SHRINKS WHEN THE CHECK SUCCEEDS.
 *
 * The number of files holding a real `test.fixme(`, or whose PROSE mentions
 * `.fixme`, is such a population: reaching zero is HEALTHY.
 *
 * That comment extraction works at all is what the canaries below prove, on
 * every run, against fixtures this file ships: `present-tense claim, no marker`
 * fails if extraction or the templates return nothing, and
 * `string literal, not a comment` fails if extraction degrades into a
 * whole-file text scan. Both are deterministic, neither depends on how much
 * stale prose the repository happens to hold, and neither can be defeated by
 * draining it.
 *
 * The walks are the residue the canaries cannot reach. `collectFiles` goes
 * through `scripts/lib/drift/walk.ts`, which THROWS on an unreadable root
 * rather than swallowing the failure and returning `[]` — but a walk can still
 * under-count without throwing (a moved directory that still exists, a
 * mismatched extension), so the floors below stay. A file count does not move
 * when a finding is fixed — correcting a sentence does not delete the file —
 * so it is the one instrument here that is safe to floor.
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { type Canary, runCanaries as runKitCanaries } from '../lib/drift/canaries'
import { isDatedRecord } from '../lib/drift/dated-records'
import { assertFloors } from '../lib/drift/floors'
import { walkSync } from '../lib/drift/walk'
import { scopeNote } from '../lib/tool-output'
import { fail, parseModule } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

const REPO_ROOT = join(import.meta.dir, '..', '..')
const SPECS_DIR = join(REPO_ROOT, 'specs')
const USER_STORIES_DIR = join(REPO_ROOT, 'docs', 'user-stories')

/** Committed frozen findings. Lives beside the check that writes it. */
export const BASELINE_PATH = join(
  import.meta.dir,
  '..',
  'baselines',
  'stale-red-claims-baseline.json'
)

/** Regenerate the baseline after draining findings. */
const UPDATE_COMMAND = 'bun run scripts/drift/check-stale-red-claims.ts --update-baseline'

// =============================================================================
// Floors — a broken WALK must never read as a clean corpus
// =============================================================================

/**
 * Corpus sizes, well under the real counts, so ordinary churn does not trip
 * them but a walk that returns nothing does.
 *
 * These are the ONLY two floors, and both sit on a population that does not move
 * when a finding is fixed. Anything that shrinks as this check succeeds — the
 * findings, the baseline, the files whose prose mentions the marker — belongs to
 * a canary, never to a floor; see the header.
 *
 * Re-measure before changing one. A floor invented rather than observed cannot
 * catch anything.
 */
const MIN_SPEC_FILES = 700
const MIN_USER_STORY_FILES = 425

/** Printed on EVERY run, pass or fail. A limit nobody reads is not a limit. */
const SCOPE_NOTES: readonly string[] = [
  'this catches ONE syntactic contradiction (prose naming `.fixme` in a file that never calls it) NOT stale RED prose in general; a header saying "this feature is unimplemented" without naming the marker is invisible here, and always will be',
  'RECALL IS UNMEASURED and unmeasurable: findings come from a closed set of present-tense positive templates (see TEMPLATES), so a stale claim phrased any other way is missed, and there is no way to size how many that is',
  'a claim is checked against the FILE, never against the specific test it describes — a comment that rightly pins one sibling in a file whose OTHER test carries the only `test.fixme(` reads as satisfied',
  'the docs side is restricted to a user story declaring EXACTLY ONE spec file; 4 of the 11 measured docs candidates link 2, 7, 11 and 19 spec files, where nothing says which one the sentence meant, so they are deliberately not covered',
  '`docs/user-stories/decisions.md`, `audits/**` and `reviews/**` are excluded outright — they are dated records whose old wording is the point, the same class that forced `Design Copy Citation Drift` to narrow',
  'presence of a `test.fixme(` call is not CORRECTNESS: a file whose prose and markers agree may still describe the wrong behaviour, which no gate here can see',
]

// =============================================================================
// Vocabulary
// =============================================================================

/**
 * A `test.fixme(...)` CALL — line-anchored, per CLAUDE.md.
 *
 * The unanchored form matches this very sentence. That is not a nitpick: it is
 * the difference between 10 files and 68.
 */
const ANCHORED_FIXME = /^[ \t]*test\.fixme\s*\(/m

/** Whether a source file actually pins at least one test. */
export const hasAnchoredFixme = (source: string): boolean => ANCHORED_FIXME.test(source)

/**
 * The marker as PROSE writes it: `.fixme`, `test.fixme`, either with `()`.
 *
 * The `test` prefix is matched explicitly rather than made optional, because an
 * optional prefix lets the engine slide past a rejected position and re-match at
 * the dot — silently defeating every tense guard below.
 */
const MARKER = '(?:\\btest\\.fixme|(?<!\\btest)\\.fixme)(?:\\(\\))?'

/**
 * Past-tense copulas immediately before the marker.
 *
 * This is NOT the polarity heuristic rejected in the header. That one scans a
 * window and guesses at meaning. This is a single adjacent token: "these tests
 * WERE `test.fixme()` until X landed" is grammatically past, full stop, and
 * "Authored RED AS `test.fixme()`, then flipped" names the authoring event
 * rather than the current state. Nothing is inferred beyond the word touching
 * the marker.
 */
const NOT_PAST = '(?<!\\bwere\\s)(?<!\\bwas\\s)(?<!\\bbeen\\s)(?<!\\bas\\s)'

/**
 * Present-tense positive claims that a `.fixme` marker is IN THIS FILE.
 *
 * Every entry was read off the tree, not imagined. `id` appears in the report so
 * a finding says which sentence shape tripped it.
 */
const TEMPLATES: readonly { readonly id: string; readonly pattern: RegExp }[] = [
  {
    // "These are `test.fixme()`" / "Every test here is `test.fixme()`" /
    // "All four are `.fixme()`" / "these specs are authored as `test.fixme()`".
    // The copula must TOUCH the marker: "These are RED (not `test.fixme()`)"
    // puts `RED` in between and does not match, which is the whole point.
    id: 'copula',
    pattern: new RegExp(
      `\\b(?:these|those|all|every|each|they|it|tests?|specs?)\\b[^.;—]{0,60}?\\b(?:is|are)\\s+(?:authored\\s+as\\s+|an?\\s+)?${MARKER}`,
      'i'
    ),
  },
  // "Tests are .fixme()-gated so the TDD pipeline picks them up."
  { id: 'gated', pattern: new RegExp(`${MARKER}-gated`, 'i') },
  {
    // "RED (`.fixme()`)" / "All RED (`test.fixme`)" / "RED via `test.fixme()`".
    // `Authored RED via …` is excluded: it names how the spec was written, and
    // the one file using it goes on to say the markers have since been removed.
    id: 'red-label',
    pattern: new RegExp(`(?<!\\bauthored\\s)\\bRED\\b[^.;]{0,20}?(?:\\(|via\\s+)${MARKER}`, 'i'),
  },
  // The section-banner form: "REGRESSION-2 (@regression, `test.fixme`) — …".
  { id: 'banner', pattern: new RegExp(`\\(@\\w+,\\s*${MARKER}\\)`, 'i') },
  // "`test.fixme()` per the Sovrium convention (testing-strategy/04)."
  { id: 'convention', pattern: new RegExp(`${NOT_PAST}${MARKER}\\s+per\\s+the`, 'i') },
  // "`.fixme()` until the records read path is dialect-aware."
  { id: 'until', pattern: new RegExp(`${NOT_PAST}${MARKER}\\s+until\\b`, 'i') },
]

// =============================================================================
// Text handling
// =============================================================================

/**
 * A comment reduced to one line of plain prose.
 *
 * Backticks are STRIPPED rather than made optional in every pattern: an optional
 * delimiter is one more place the engine can slide past a tense guard, and the
 * repo spells the same marker four ways (`` `.fixme()` ``, `.fixme()`,
 * `` `test.fixme` ``, `test.fixme()`) across files.
 */
export const normalizeCommentText = (body: string): string =>
  body
    .split('\n')
    .map((line) => line.replace(/^\s*(\/\*\*?|\/\/|\*\/|\*)\s?/, '').replace(/\*\/\s*$/, ''))
    .join(' ')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/** Every positive claim a normalized comment makes, as `{ template, span }`. */
export const positiveFixmeClaims = (
  normalized: string
): readonly { readonly template: string; readonly span: string }[] =>
  TEMPLATES.flatMap((template) => {
    const match = template.pattern.exec(normalized)
    if (match === null) return []
    const from = Math.max(0, match.index - 55)
    const to = Math.min(normalized.length, match.index + match[0].length + 35)
    return [{ template: template.id, span: normalized.slice(from, to).trim() }]
  })

/**
 * Every comment in a TypeScript source, with its 1-based start line.
 *
 * Walked over `getChildren()` down to the leaf tokens rather than
 * `forEachChild`, because `forEachChild` skips punctuation and would miss a
 * comment sitting immediately before a closing brace. Measured: the two walks
 * disagree on exactly one file in `specs/`, and the token walk is the one that
 * sees it. A comment missed here under-reports; it never invents a finding.
 */
export const commentsOf = (
  filePath: string,
  source: string
): readonly { readonly line: number; readonly text: string }[] => {
  const sourceFile = parseModule(filePath, source)
  const ranges = new Map<number, ts.CommentRange>()
  const visit = (node: ts.Node): void => {
    const children = node.getChildren(sourceFile)
    if (children.length === 0) {
      for (const range of ts.getLeadingCommentRanges(source, node.getFullStart()) ?? []) {
        ranges.set(range.pos, range)
      }
      return
    }
    for (const child of children) visit(child)
  }
  visit(sourceFile)
  return [...ranges.values()]
    .sort((a, b) => a.pos - b.pos)
    .map((range) => ({
      line: sourceFile.getLineAndCharacterOfPosition(range.pos).line + 1,
      text: source.slice(range.pos, range.end),
    }))
}

// =============================================================================
// Corpus
// =============================================================================

const collectFiles = (dir: string, suffix: string): readonly string[] =>
  walkSync({ root: dir, extensions: [suffix] })

/** Existing `specs/**\/*.spec.ts` paths a markdown file names. */
export const declaredSpecPaths = (
  markdown: string,
  exists: (relativePath: string) => boolean
): readonly string[] =>
  [...new Set([...markdown.matchAll(/specs\/[A-Za-z0-9._/-]+\.spec\.ts/g)].map((m) => m[0]))]
    .filter(exists)
    .sort()

// =============================================================================
// Findings
// =============================================================================

export interface StaleClaim {
  readonly file: string
  readonly line: number
  readonly template: string
  readonly span: string
  /** For a user story: the single spec file its claim was checked against. */
  readonly against?: string
}

/** Spec files whose comments claim a marker the file does not carry. */
const scanSpecs = (): {
  readonly claims: readonly StaleClaim[]
  readonly fileCount: number
  readonly mentioning: number
} => {
  const files = collectFiles(SPECS_DIR, '.spec.ts')
  const claims: StaleClaim[] = []
  let mentioning = 0

  for (const file of files) {
    const source = readFileSync(file, 'utf8')
    if (!source.includes('.fixme')) continue
    const comments = commentsOf(file, source).filter((c) => c.text.includes('.fixme'))
    if (comments.length === 0) continue
    mentioning += 1
    if (hasAnchoredFixme(source)) continue

    const relativePath = relative(REPO_ROOT, file)
    for (const comment of comments) {
      for (const claim of positiveFixmeClaims(normalizeCommentText(comment.text))) {
        claims.push({ file: relativePath, line: comment.line, ...claim })
      }
    }
  }
  return { claims, fileCount: files.length, mentioning }
}

/** User stories whose prose claims a marker their one linked spec lacks. */
const scanUserStories = (): {
  readonly claims: readonly StaleClaim[]
  readonly fileCount: number
  readonly mentioning: number
} => {
  const files = collectFiles(USER_STORIES_DIR, '.md')
  const claims: StaleClaim[] = []
  let mentioning = 0

  for (const file of files) {
    const relativePath = relative(REPO_ROOT, file)
    const markdown = readFileSync(file, 'utf8')
    if (!markdown.includes('.fixme')) continue
    mentioning += 1
    // Dated records preserve old wording: `decisions.md` is an append-only log, and an
    // entry reading "specs written and `.fixme()`" was TRUE the day it was written.
    if (isDatedRecord(relativePath)) continue

    // Exactly one linked spec, or the claim cannot be bound to a file.
    const specs = declaredSpecPaths(markdown, (p) => existsSync(join(REPO_ROOT, p)))
    const only = specs.length === 1 ? specs[0] : undefined
    if (only === undefined) continue
    if (hasAnchoredFixme(readFileSync(join(REPO_ROOT, only), 'utf8'))) continue

    // Markdown has no comment syntax to strip; normalize the prose the same way
    // so the templates see identical input on both sides.
    const lines = markdown.split('\n')
    for (const [index, line] of lines.entries()) {
      if (!line.includes('.fixme')) continue
      const normalized = normalizeCommentText(line)
      for (const claim of positiveFixmeClaims(normalized)) {
        claims.push({ file: relativePath, line: index + 1, against: only, ...claim })
      }
    }
  }
  return { claims, fileCount: files.length, mentioning }
}

// =============================================================================
// Canaries — a broken classifier must not read as a clean tree
// =============================================================================

const CANARIES: readonly Canary<string>[] = [
  {
    name: 'present-tense claim, no marker',
    expect: 'flag',
    why: "the classifier no longer recognises the repo's own pinning phrasing; every clean result is meaningless",
    input: [
      '/**',
      ' * These are `test.fixme()`: the schema accepts it but no renderer reads it.',
      ' */',
      "test('APP-X-001: should do the thing', async () => {})",
    ].join('\n'),
  },
  {
    name: 'present-tense claim WITH a real marker',
    expect: 'silent',
    why: 'the anchored `test.fixme(` matcher has stopped matching, so every truthful claim in the suite now reads as stale',
    input: [
      '/**',
      ' * These are `test.fixme()`: the schema accepts it but no renderer reads it.',
      ' */',
      "test.fixme('APP-X-001: should do the thing', async () => {})",
    ].join('\n'),
  },
  {
    name: 'negation',
    expect: 'silent',
    why: 'a comment that rightly reports the ABSENCE of a marker is being flagged; the check now punishes accurate prose',
    input: [
      '// It RUNS — no `.fixme()`. This block said the opposite until 2026-08-28.',
      "test('APP-X-002: should do the thing', async () => {})",
    ].join('\n'),
  },
  {
    name: 'counterfactual',
    expect: 'silent',
    why: 'a comment arguing AGAINST pinning is being flagged as a claim that it is pinned',
    input: [
      '// `validate` already rejects these configs and a `.fixme()` here would',
      '// hide a real regression.',
      "test('APP-X-003: should do the thing', async () => {})",
    ].join('\n'),
  },
  {
    name: 'past tense',
    expect: 'silent',
    why: 'the adjacent-copula guard has stopped working; historical notes are being read as live claims',
    input: [
      '// NOTE: these tests were `test.fixme()` until the binding runtime landed.',
      "test('APP-X-004: should do the thing', async () => {})",
    ].join('\n'),
  },
  {
    name: 'string literal, not a comment',
    expect: 'silent',
    why: 'comment extraction has degraded into a whole-file text scan, and string literals are now read as prose',
    input: [
      "test('APP-X-005: should report these are `test.fixme()`', async () => {",
      "  expect(banner).toBe('All RED (`test.fixme`): pending')",
      '})',
    ].join('\n'),
  },
]

/** Would this source be flagged as a stale RED claim? Same predicate the corpus scan uses. */
const isFlaggedByClassifier = (source: string): boolean =>
  !hasAnchoredFixme(source) &&
  commentsOf('canary.spec.ts', source)
    .filter((c) => c.text.includes('.fixme'))
    .some((c) => positiveFixmeClaims(normalizeCommentText(c.text)).length > 0)

const runCanaries = (): void =>
  runKitCanaries('check-stale-red-claims', CANARIES, isFlaggedByClassifier)

// =============================================================================
// Baseline
// =============================================================================

export type Baseline = Readonly<Record<string, { readonly claims: number }>>

const readBaseline = (): Baseline => {
  if (!existsSync(BASELINE_PATH)) {
    return fail(
      `check-stale-red-claims: ${relative(REPO_ROOT, BASELINE_PATH)} is missing. ` +
        `Without it every pre-existing finding would fail the gate at once. ` +
        `Restore it from git, or regenerate with \`${UPDATE_COMMAND}\`.`
    )
  }
  const parsed: unknown = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'))
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return fail(
      `check-stale-red-claims: ${relative(REPO_ROOT, BASELINE_PATH)} is not a JSON object.`
    )
  }
  return parsed as Baseline
}

const writeBaseline = (counts: ReadonlyMap<string, number>): void => {
  const sorted = [...counts.entries()].sort(([a], [b]) => a.localeCompare(b))
  const body = Object.fromEntries(sorted.map(([file, claims]) => [file, { claims }]))
  writeFileSync(BASELINE_PATH, `${JSON.stringify(body, null, 2)}\n`)
}

/** Findings per file, for baseline comparison. */
const countByFile = (claims: readonly StaleClaim[]): ReadonlyMap<string, number> => {
  const counts = new Map<string, number>()
  for (const claim of claims) counts.set(claim.file, (counts.get(claim.file) ?? 0) + 1)
  return counts
}

export interface BaselineDiff {
  /** Files with findings that the baseline does not cover at all. */
  readonly added: readonly string[]
  /** Files that grew past their frozen count. */
  readonly grown: readonly { readonly file: string; readonly was: number; readonly now: number }[]
  /** Baseline entries that are now clean — the backlog ratchet. */
  readonly stale: readonly string[]
}

export const diffAgainstBaseline = (
  counts: ReadonlyMap<string, number>,
  baseline: Baseline
): BaselineDiff => ({
  added: [...counts.keys()].filter((file) => baseline[file] === undefined).sort(),
  grown: [...counts.entries()]
    .flatMap(([file, now]) => {
      const was = baseline[file]?.claims
      return was !== undefined && now > was ? [{ file, was, now }] : []
    })
    .sort((a, b) => a.file.localeCompare(b.file)),
  stale: Object.keys(baseline)
    .filter((file) => !counts.has(file))
    .sort(),
})

// =============================================================================
// Orchestrator entry point
// =============================================================================

const formatReport = (claims: readonly StaleClaim[], diff: BaselineDiff): string => {
  const byFile = new Map<string, StaleClaim[]>()
  for (const claim of claims) {
    const bucket = byFile.get(claim.file) ?? []
    bucket.push(claim)
    byFile.set(claim.file, bucket)
  }

  const lines: string[] = [
    'Stale RED Claim Drift — prose says a test is pinned; the file does not pin it.',
    '',
  ]

  for (const file of [...diff.added, ...diff.grown.map((g) => g.file)]) {
    const grew = diff.grown.find((g) => g.file === file)
    lines.push(`  ${file}${grew ? `  (${grew.was} frozen, ${grew.now} now)` : ''}`)
    for (const claim of byFile.get(file) ?? []) {
      lines.push(`    L${claim.line} [${claim.template}] …${claim.span}…`)
      if (claim.against !== undefined) lines.push(`      checked against ${claim.against}`)
    }
    lines.push(
      '      Either restore the `test.fixme(` marker, or rewrite the sentence to say what is true now.'
    )
    lines.push('')
  }

  if (diff.stale.length > 0) {
    lines.push(
      `  ${diff.stale.length} baseline entr(y/ies) are now CLEAN. The backlog ratchets down —`,
      `  drop them so the finding cannot silently come back:`,
      ''
    )
    for (const file of diff.stale) lines.push(`    ${file}`)
    lines.push('')
  }

  lines.push(`  Fixed them all? Refreeze with:  ${UPDATE_COMMAND}`)
  return lines.join('\n')
}

export function runStaleRedClaimsDrift(update = false): DriftOutcome {
  runCanaries()

  const specs = scanSpecs()
  const stories = scanUserStories()

  assertFloors([
    {
      check: 'check-stale-red-claims',
      name: 'spec file(s) walked',
      actual: specs.fileCount,
      min: MIN_SPEC_FILES,
      why: 'The specs/ walk is broken — a zero-finding run over an empty corpus reads as success and must not.',
    },
    {
      check: 'check-stale-red-claims',
      name: 'user-story markdown file(s) walked',
      actual: stories.fileCount,
      min: MIN_USER_STORY_FILES,
      why: 'The docs/user-stories walk is broken — a zero-finding run over an empty corpus reads as success and must not.',
    },
  ])

  const claims = [...specs.claims, ...stories.claims]
  const counts = countByFile(claims)

  if (update) {
    writeBaseline(counts)
    return {
      ok: true,
      report:
        `Stale RED Claim Drift — baseline refrozen at ${claims.length} claim(s) across ` +
        `${counts.size} file(s): ${relative(REPO_ROOT, BASELINE_PATH)}`,
    }
  }

  const diff = diffAgainstBaseline(counts, readBaseline())
  const ok = diff.added.length === 0 && diff.grown.length === 0 && diff.stale.length === 0

  scopeNote(
    'stale-red-claims',
    `  Stale RED Claim Drift scope — walked ${specs.fileCount} spec file(s) ` +
      `(${specs.mentioning} mentioning \`.fixme\` in a comment) and ${stories.fileCount} ` +
      `user-story file(s) (${stories.mentioning} mentioning it); ${claims.length} stale claim(s) ` +
      `across ${counts.size} file(s), ${Object.keys(readBaseline()).length} frozen in the ` +
      `baseline. Emptiness guarantee: the two WALKS are floored at ${MIN_SPEC_FILES}/` +
      `${MIN_USER_STORY_FILES} files, and the classifier is proved on every run by ` +
      `${CANARIES.length} fixtures this check ships; the two mentioning counts are REPORTED and ` +
      `never floored — they shrink as this check succeeds. ` +
      `Not covered: ${SCOPE_NOTES.join('; ')}.`
  )

  return { ok, report: ok ? '' : formatReport(claims, diff) }
}

// =============================================================================
// Standalone CLI shim
// =============================================================================

if (import.meta.main) {
  try {
    const outcome = runStaleRedClaimsDrift(process.argv.includes('--update-baseline'))
    if (!outcome.ok) {
      printStderr(outcome.report)
      process.exit(1)
    }
    console.log(outcome.report === '' ? '✓ Stale RED Claim Drift — no new claims' : outcome.report)
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-stale-red-claims failed: ${message}`)
    process.exit(2)
  }
}
