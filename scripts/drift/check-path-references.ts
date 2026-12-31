#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Path Reference Drift — a `src/…` or `scripts/…` path named in live prose
 * points at a file that does not exist.
 *
 * ## Why this gate exists
 *
 * Most paths the documentation names are backticked tokens in prose, and
 * `Docs Link Drift` sees only markdown links.
 *
 * A reader of `docs/architecture/` is reading a map, and a dead road sends them
 * to write a file into a directory that does not exist, or to look for a module
 * where it is not.
 *
 * ## Why a BASELINE rather than a clean gate or a report
 *
 * Known dead references are frozen in {@link BASELINE_PATH} and a NEW one
 * fails.
 *
 * The baseline is DRAIN-ONLY, and that is the load-bearing half: a run that
 * finds a baselined entry RESOLVING also fails, with a prune command. Without
 * that, a repaired reference leaves a stale entry behind, and the stale entry
 * is a licence for the same path to break again silently. `eslint-suppressions`
 * and `spec-source-baseline.json` both work this way for the same reason.
 *
 * ## What IS scanned, beyond markdown
 *
 * `specs/**` comment prose. A spec carries two kinds of writing about the tree:
 * its `Source:` header, which is a machine-readable pointer owned by
 * `check-spec-source-header-drift.ts` and its own baseline, and everything else
 * — the GIVEN/WHEN/THEN commentary, the paragraph saying where the behaviour
 * lives. Header lines are excluded here so the two gates do not baseline the
 * same reference twice.
 *
 * ## What is deliberately NOT scanned
 *
 *   - **Fenced code blocks.** A fence shows a path in an EXAMPLE — a command
 *     someone would run, a tree someone would create. Requiring those to
 *     resolve would fail every tutorial that shows a file being made, and would
 *     import the placeholder paths that agent instructions are made of
 *     (`src/path/to/changed-file.ts`, `src/domain/models/app/feature.ts`), none
 *     of which could ever drain.
 *   - **`<!-- generated:begin … -->` blocks.** A rendering of data that lives
 *     elsewhere, checked at ITS source. The rulebook's suffix table renders
 *     `DIRECTORY_POLICY`, whose `(target)` rows name directories that do not
 *     exist.
 *   - **`Status: Superseded` documents**, declared in the document's own header.
 *   - **Dated records**, as `scripts/lib/drift/dated-records.ts` defines them —
 *     every `audits/` and `reviews/` directory, the decision records, agent
 *     memory, the decisions ledger, dated filenames and the changelogs. That
 *     predicate is SHARED with any path-rewriting codemod, and the sharing is
 *     the point: the rewriter's copy decides what gets CHANGED and this one
 *     decides what gets CHECKED, so anything in the difference between two
 *     copies is changed without ever being checked.
 *
 * A document the rewriter refuses to touch can only be repaired by hand, and
 * repairing a dated record falsifies it. In the corpus, its baseline entries
 * could never drain.
 *
 * Invoked by:
 *   - `bun run scripts/drift/check-path-references.ts`
 *   - `… --suggest` — for each broken path, the unique-basename match elsewhere
 *   - `… --update-baseline` — refreeze (also accepts `--write-baseline`)
 *   - `bun run quality` → `check-drift.ts` (skip with `--skip-path-references`)
 *
 * Exit codes: 0 no unbaselined breakage, 1 otherwise.
 */

import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { Glob } from 'bun'
import * as Schema from 'effect/Schema'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { isPublicProsePath } from '../lib/docs-corpus'
import {
  BASELINE_UPDATE_FLAG,
  baselineUpdateRequested,
  readBaseline,
  writeBaseline,
} from '../lib/drift/baseline'
import { runCanaries } from '../lib/drift/canaries'
import { isDatedRecord } from '../lib/drift/dated-records'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { commentText } from '../lib/drift/spec-comments'
import { REPO_ROOT, toRepoRelative, walkSync } from '../lib/drift/walk'
import { CANARIES, SPEC_CANARIES } from './check-path-references-canaries'
import { findSourcePaths } from './check-spec-source-header-drift'
import type { DriftOutcome } from '../lib/drift-types'

/**
 * Where the frozen breakages live.
 *
 * `scripts/baselines/` is the target home for every committed baseline, and
 * this is the first file in it. The five that exist today move there with the
 * rest of the `scripts/` layout; putting the NEW one straight into the right
 * place is one fewer path to rewrite then.
 */
export const BASELINE_PATH = join(REPO_ROOT, 'scripts', 'baselines', 'path-reference-baseline.json')

export const FIX_COMMAND = 'bun run scripts/drift/check-path-references.ts --suggest'

// =============================================================================
// Corpus
// =============================================================================

/**
 * A document that says it has been superseded is describing a tree that is gone.
 *
 * Applied to the TEXT rather than to the path, because supersession is a
 * property a document declares about itself: there is no directory it moves
 * into, and an ADR keeps its number when it is replaced. Only the first lines
 * are scanned — the banner sits in the header, and a body that merely discusses
 * supersession is not superseded.
 */
/**
 * A document that declares, in its own header, that it describes a PAST state.
 *
 * The vocabulary is `Supersed…`, `CLOSED` and `Plan only`: the paths of such a
 * document cannot be repaired, because they name a tree that is gone or that was
 * never built.
 *
 * The test is the document's own claim about itself, not a guess from its
 * content, and it reads only the header — which is what keeps it from
 * swallowing live prose that happens to discuss a closed thing.
 */
const HISTORICAL_BANNER =
  /^(?:>\s*)?\*{0,2}(?:Status|Statut|Mode)\*{0,2}:\s*\*{0,2}(?:Supersed|CLOSED|Closed|Plan only)|^>?\s*Superseded by/im

const SUPERSESSION_BANNER_LINES = 30

/** Whether a document's header declares it a record of a past state. */
export const isSuperseded = (source: string): boolean =>
  HISTORICAL_BANNER.test(source.split('\n').slice(0, SUPERSESSION_BANNER_LINES).join('\n'))

/**
 * Every markdown file whose paths must resolve.
 *
 * Under `src/` that is the PUBLIC PROSE — `isPublicProsePath`, shared with the
 * mirror canary and the doc gates: a co-located `*.docs.md` fragment, a
 * cross-cutting `src/docs/**` article (ADR-035), and an Agent Skill's
 * `SKILL.md` or reference (A2). All of them are prose about `src/` and
 * `scripts/` paths, written in the same commits as the code, and all of them
 * ship where the reader has no repository to check a path against. Narrow on
 * purpose rather than "every `.md` under `src/`": an app's own notes name app
 * concepts rather than source files, and a skill's `evals/` are fixtures.
 */
export const collectDocs = (): readonly string[] => {
  const roots = [join(REPO_ROOT, 'docs'), join(REPO_ROOT, '.claude')]
  const walked = roots.flatMap((root) => walkSync({ root, extensions: ['.md'] }))
  // `src/` is walked and then FILTERED rather than given a root of its own,
  // because the two shapes are scattered through the tree instead of gathered
  // under one directory: the whole point of a fragment is that it sits beside
  // the code it documents.
  const inSource = walkSync({ root: join(REPO_ROOT, 'src'), extensions: ['.md'] }).filter(
    (absolute) => isPublicProsePath(toRepoRelative(absolute))
  )
  const top = ['AGENTS.md', 'CLAUDE.md', 'CONTRIBUTING.md', 'README.md']
    .map((name) => join(REPO_ROOT, name))
    .filter(existsSync)
  return [...walked, ...inSource, ...top].filter(
    (absolute) => !isDatedRecord(toRepoRelative(absolute))
  )
}

/**
 * Every spec source whose comment prose must resolve.
 *
 * `.ts` rather than `.spec.ts`: the fixtures and helpers under `specs/` carry
 * the same kind of prose about the same tree, and a path in `specs/fixtures/`
 * rots exactly as fast.
 */
export const collectSpecs = (): readonly string[] =>
  walkSync({ root: join(REPO_ROOT, 'specs'), extensions: ['.ts'] }).filter(
    (absolute) => !isDatedRecord(toRepoRelative(absolute))
  )

// =============================================================================
// Extraction
// =============================================================================

export interface PathRef {
  readonly file: string
  readonly line: number
  readonly path: string
}

/**
 * A line that could open or close a fenced code block (CommonMark §4.5).
 *
 * Three or more backticks or tildes, indented at most three spaces, capturing
 * the run and whatever follows it — the "info string".
 */
const FENCE_MARKER = /^ {0,3}(`{3,}|~{3,})(.*)$/

interface OpenFence {
  readonly character: string
  readonly length: number
}

/**
 * Whether each line of a document sits inside a fenced code block.
 *
 * ## Why this is not `/^\s*(?:```|~~~)/` with a boolean toggle
 *
 * The failure mode of a fence misparse is that text becomes INVISIBLE, and no
 * output shows it.
 *
 * A naive toggle counts every marker-looking line, so a fence that legitimately
 * CONTAINS a marker-looking line — a ```` ```` ````-delimited block showing a
 * ```` ``` ```` example, or an indented block quoting one — flips the state an
 * extra time and inverts everything after it: the gate would report "every live
 * path reference resolves" over a file it had only half read.
 *
 * CommonMark's actual rule: a closing fence must use the SAME
 * character, be at least as long as the opener, and carry no info string.
 */
export const fenceMask = (source: string): readonly boolean[] => {
  const mask: boolean[] = []
  let open: OpenFence | undefined

  for (const raw of source.split('\n')) {
    const match = FENCE_MARKER.exec(raw)
    if (match !== null) {
      const run = match[1] ?? ''
      const character = run[0] ?? ''
      const info = match[2] ?? ''
      if (open === undefined) {
        // A backtick fence's info string may not itself contain a backtick,
        // which is what keeps `` `a` and `b` `` in prose from opening one.
        if (character === '~' || !info.includes('`')) {
          open = { character, length: run.length }
          mask.push(true)
          continue
        }
      } else if (character === open.character && run.length >= open.length && info.trim() === '') {
        open = undefined
        mask.push(true)
        continue
      }
    }
    mask.push(open !== undefined)
  }

  return mask
}

/**
 * A block a generator owns, delimited by `<!-- generated:begin … -->`.
 *
 * Skipped for the same reason a fenced block is, one step removed: the block is
 * a RENDERING of data that lives somewhere else, and the authority is the data.
 * The rulebook's suffix table renders `DIRECTORY_POLICY`, whose rows are already
 * checked at source by `eslint/layout.test.ts`; a row marked `(target)` names a
 * directory that does not exist, so checking the rendering means reporting the
 * destination as a defect. Checking a derived copy adds no coverage and
 * subtracts precision.
 */
/**
 * The marker must BE the line, not be mentioned by it.
 *
 * These were unanchored, and a document that documents the convention therefore
 * switched extraction off at the sentence describing it and never switched it
 * back on. Found while writing the `quality-gates.md` paragraph for this gate:
 * the sentence listing `<!-- generated:begin -->` among the exclusions silenced
 * every reference in the rest of that file, and the gate stayed green because a
 * reference it never reads cannot be broken.
 *
 * It is the same failure as the fence toggle one paragraph up — prose naming a
 * delimiter read as the delimiter — and it deserves the same fix rather than a
 * note. Every real marker in this corpus sits alone on its own line.
 */
const GENERATED_BEGIN = /^\s*<!--\s*generated:begin[^>]*-->\s*$/
const GENERATED_END = /^\s*<!--\s*generated:end[^>]*-->\s*$/
const BACKTICKED = /`([^`\n]+)`/g
const MD_LINK = /\]\(([^)\s]+)\)/g

/**
 * Trim a path token down to what must exist on disk.
 *
 * Every one of these strips is a measured false positive from the first draft:
 * a `:78-122` line range, a trailing slash on a directory, a comma or a closing
 * parenthesis the sentence supplied rather than the path.
 */
const normalise = (token: string): string =>
  token
    .replace(/#.*$/, '')
    .replace(/:\d+(?:-\d+)?$/, '')
    .replace(/[.,;:)\]]+$/, '')
    .replace(/\/$/, '')

/**
 * A token that could be a path, anchored on a real top-level directory.
 *
 * The CHARSET is load-bearing, not decoration — it is the same one
 * `check-spec-source-header-drift.ts` settled on for the same corpus. Anchoring
 * alone is not enough: this gate's own paragraph in `quality-gates.md` writes
 * `src/…` and `scripts/…` with an ELLIPSIS to mean "a path of this shape", and
 * an unconstrained charset read that as a two-segment path and reported it. A
 * rule that flags the sentence describing it is a rule nobody will keep.
 */
const PATH_TOKEN = /^(?:src|scripts)\/[A-Za-z0-9_@*./{},-]*$/

/**
 * Shapes that are path-SHAPED and name no file, by the author's intent.
 *
 * Both are extensions of the decision the `PATH_TOKEN` note above records — the
 * gate already refuses `src/…` written with a UNICODE ellipsis, and these are
 * the same statement in two other notations:
 *
 *   - `...` — the ASCII ellipsis. `src/presentation/render/...` means "a path
 *     of this shape", and nothing else can be meant by a triple dot inside a
 *     path.
 *   - `path/to/` — the universal placeholder idiom, as in
 *     `src/path/to/file.ts`. It is a segment PAIR rather than either word
 *     alone, so a real `src/x/path/to-something.ts` is untouched.
 */
const PLACEHOLDER_TOKEN = /\.{3}|(?:^|\/)path\/to(?:\/|$)/

const isCandidate = (token: string): boolean =>
  PATH_TOKEN.test(token) && token.length > 5 && !PLACEHOLDER_TOKEN.test(token)

/**
 * A LAYER-RELATIVE source file, written without its `src/` prefix.
 *
 * Prose that has already named the tree often drops the prefix: ADR-065 lists
 * module-level state as `presentation/api/automations/run-cancellation.ts`,
 * `presentation/api/runtime/idempotency.ts`, and so on. `PATH_TOKEN` is anchored
 * on `src/`, so this pattern reads those.
 *
 * Deliberately narrow, because a bare `domain/…` is ordinary English far more
 * often than `src/…` is: the FIRST segment must be one of the four layers and
 * the token must END in a source extension. A directory written this way
 * (`application/use-cases/`) stays unread: those are mostly sentence
 * fragments. The reference is recorded as `src/<token>`, which is the form the
 * baseline, `--suggest` and the resolver all speak.
 *
 * Markdown only. Spec comment prose reads BARE tokens, and a bare
 * `domain/models/…` inside a longer run is a substring of the `src/` form
 * already read there.
 */
const LAYER_RELATIVE_TOKEN =
  /^(?:presentation|application|domain|infrastructure)\/[A-Za-z0-9_@./-]+\.(?:ts|tsx)$/

const layerRelativeCandidate = (token: string): string | undefined =>
  LAYER_RELATIVE_TOKEN.test(token) && !PLACEHOLDER_TOKEN.test(token) ? `src/${token}` : undefined

/**
 * Expand a `{a,b}` brace group into one token per alternative.
 *
 * A group with NO comma is a TEMPLATE PLACEHOLDER, not an alternation, and
 * expanding it is how this gate came to report four paths nobody ever wrote.
 * `docs/architecture/file-naming-conventions.md` documents its patterns as
 * `src/domain/models/{feature}/`, `src/application/use-cases/{phase}/` and
 * `src/infrastructure/{service-type}/` — the `{...}` is the variable, exactly as
 * `<feature>` would be — and this function expanded each into a single literal
 * alternative, producing `src/domain/models/feature` and asking it to exist.
 *
 * The whole token is dropped rather than the braces stripped: a path with a
 * placeholder in it names no file by construction, so there is nothing to check
 * and reporting it can only teach the reader to ignore the gate.
 */
const expandBraces = (token: string): readonly string[] => {
  const match = /^(.*)\{([^}]+)\}(.*)$/.exec(token)
  if (match === null) return [token]
  const [, head = '', inner = '', tail = ''] = match
  if (!inner.includes(',')) return []
  return inner
    .split(',')
    .flatMap((alternative) => expandBraces(`${head}${alternative.trim()}${tail}`))
}

/**
 * Every `src/…` / `scripts/…` path named in one document, outside fences.
 *
 * PURE, so the canaries drive the real extractor rather than a copy. The fence
 * state is a running toggle rather than a regex over the whole text, because a
 * fence can contain backticks and a whole-text regex cannot tell which side of
 * one it is on.
 */
export const findPathRefs = (file: string, source: string): readonly PathRef[] => {
  const refs: PathRef[] = []
  const fenced = fenceMask(source)
  let inGenerated = false
  source.split('\n').forEach((raw, index) => {
    if (GENERATED_BEGIN.test(raw)) inGenerated = true
    else if (GENERATED_END.test(raw)) inGenerated = false
    if (inGenerated) return
    if (fenced[index] === true) return
    const tokens = [
      ...[...raw.matchAll(BACKTICKED)].map((m) => m[1] ?? ''),
      ...[...raw.matchAll(MD_LINK)].map((m) => m[1] ?? ''),
    ]
    for (const token of tokens) {
      for (const expanded of expandBraces(normalise(token))) {
        const path = isCandidate(expanded) ? expanded : layerRelativeCandidate(expanded)
        if (path !== undefined) refs.push({ file, line: index + 1, path })
      }
    }
  })
  return refs
}

/**
 * A bare path-shaped run of characters, for COMMENT prose.
 *
 * Markdown needs a backtick or a link to tell a path from a sentence, because
 * prose is full of slashes. A TypeScript comment does not: `src/…` at the start
 * of a token inside a comment is a pointer, every time, and the measured corpus
 * writes them bare more often than backticked —
 * `(src/domain/kernel/identity/mime-types.ts)` in a parenthesis is the house
 * style. Requiring backticks there would have read 15 of the 105 dead
 * references and called it coverage.
 */
const BARE_TOKEN = /[A-Za-z0-9_@*./{},-]+/g

/**
 * Every `src/…` / `scripts/…` path named in a spec's comment prose.
 *
 * `skipLines` carries the `Source:` header lines, which belong to
 * `check-spec-source-header-drift.ts`. Without it the two gates baseline the
 * same 90 references twice and a repair has to be made in two places to drain.
 */
export const findSpecPathRefs = (
  file: string,
  source: string,
  skipLines: ReadonlySet<number> = new Set()
): readonly PathRef[] => {
  const refs: PathRef[] = []
  for (const comment of commentText(source)) {
    if (skipLines.has(comment.line)) continue
    for (const match of comment.text.matchAll(BARE_TOKEN)) {
      for (const expanded of expandBraces(normalise(match[0]))) {
        if (isCandidate(expanded)) refs.push({ file, line: comment.line, path: expanded })
      }
    }
  }
  return refs
}

/** A path resolves if it is a file, a directory, or a glob matching anything. */
export const pathResolves = (path: string, citedFrom?: string): boolean => {
  const exists = (base: string): boolean => {
    if (path.includes('*')) {
      for (const _ of new Glob(path).scanSync({ cwd: base, onlyFiles: false })) return true
      return false
    }
    return existsSync(join(base, path))
  }
  if (exists(REPO_ROOT)) return true
  // A markdown link is DOCUMENT-RELATIVE by definition, and a document may have
  // a `scripts/` (or `src/`, `docs/`…) folder of its own BESIDE it.
  //
  // The test is what a READER would do: follow the link. If either resolution
  // lands on something real, the map is not wrong. It cannot mask a genuine
  // break, because the sibling directory would have to exist under the document
  // AND carry the same path.
  return citedFrom !== undefined && exists(join(REPO_ROOT, dirname(citedFrom)))
}

// =============================================================================
// Baseline
// =============================================================================

/** `{ "docs/x.md": ["src/gone.ts"] }` — exact paths, never counts. */
const BaselineShape = Schema.Record(Schema.String, Schema.Array(Schema.String))

type Baseline = Readonly<Record<string, readonly string[]>>

const toBaseline = (broken: readonly PathRef[]): Baseline =>
  Object.fromEntries(
    [...new Set(broken.map((ref) => ref.file))]
      .sort()
      .map((file) => [
        file,
        [...new Set(broken.filter((ref) => ref.file === file).map((ref) => ref.path))].sort(),
      ])
  )

// =============================================================================
// Report
// =============================================================================

/** For a broken path, the file elsewhere in the tree with the same basename. */
export const suggestFor = (path: string, known: ReadonlyMap<string, readonly string[]>): string => {
  const matches = known.get(basename(path)) ?? []
  if (matches.length === 0) return 'no file with that basename exists — it was deleted, not moved'
  if (matches.length === 1) return `moved to ${matches[0]}`
  return `${matches.length} candidates: ${matches.slice(0, 3).join(', ')}`
}

export const formatReport = (unbaselined: readonly PathRef[], stale: readonly string[]): string => {
  const lines: string[] = [
    'Path Reference Drift — live documentation names a path that does not exist.',
    '',
    '  A document is a map. A dead road in it sends the next reader, human or agent,',
    '  to look for a module where it is not — or to write one where it must not go.',
    '',
  ]
  for (const ref of unbaselined.slice(0, 30)) {
    lines.push(`  ${ref.file}:${ref.line}`)
    lines.push(`    ${ref.path}   <- does not exist`)
  }
  if (unbaselined.length > 30) lines.push(`  … and ${unbaselined.length - 30} more`)

  if (stale.length > 0) {
    lines.push(
      '',
      `  ${stale.length} baselined reference(s) now RESOLVE. A repaired entry must leave the`,
      '  baseline, or it is a standing licence for the same path to break again unnoticed:',
      ...stale.slice(0, 10).map((entry) => `    ${entry}`)
    )
  }

  lines.push(
    '',
    `  Where did it go?      ${FIX_COMMAND}`,
    `  Refreeze (review the diff first):  bun run scripts/drift/check-path-references.ts ${BASELINE_UPDATE_FLAG}`
  )
  return lines.join('\n')
}

// =============================================================================
// Orchestrator entry point
// =============================================================================

/**
 * The corpus floor, over markdown AND specs together.
 *
 * It sits deliberately ABOVE either half on its own — 1,013 markdown files,
 * 1,119 spec files, 2,132 together — because that is the only way ONE number
 * can catch EITHER walk dying. A floor of 600 (what this was, when the corpus
 * was markdown alone) would have been cleared by the markdown half while the
 * entire specs walk returned nothing.
 */
const MIN_CORPUS_FILES = 1700

/** Combined: 5,715 today. */
const MIN_PATH_REFS = 4500

/**
 * The spec half alone, and it needs its own floor precisely because the
 * combined one cannot guard it: markdown contributes 5,282 references unaided,
 * so `MIN_PATH_REFS` stays green with the spec extractor returning zero. A
 * floor the larger half satisfies by itself is not a floor on the smaller one.
 * 433 today.
 */
const MIN_SPEC_REFS = 300

export const runPathReferenceDrift = (options: {
  readonly rewriteBaseline?: boolean
  readonly suggest?: boolean
}): DriftOutcome => {
  runCanaries(
    'check-path-references',
    CANARIES,
    (input) => findPathRefs(input.file, input.text).length > 0
  )
  runCanaries(
    'check-path-references (spec comments)',
    SPEC_CANARIES,
    (input) => findSpecPathRefs(input.file, input.text).length > 0
  )

  const docs = collectDocs()
  const specFiles = collectSpecs()
  assertFloor({
    check: 'check-path-references',
    name: 'file(s) in the live corpus (markdown + specs)',
    actual: docs.length + specFiles.length,
    min: MIN_CORPUS_FILES,
    why: 'an empty corpus resolves every reference it never read, which is a perfect green.',
  })

  const sources = docs.map((absolute) => [absolute, readFileSync(absolute, 'utf8')] as const)
  const superseded = sources.filter(([, text]) => isSuperseded(text))
  const docRefs = sources
    .filter(([, text]) => !isSuperseded(text))
    .flatMap(([absolute, text]) => findPathRefs(toRepoRelative(absolute), text))

  const specRefs = specFiles.flatMap((absolute) => {
    const relative = toRepoRelative(absolute)
    const text = readFileSync(absolute, 'utf8')
    // The `Source:` header belongs to `check-spec-source-header-drift.ts`, with
    // its own baseline. 90 of the 105 dead spec references sit on those lines;
    // reading them here would freeze each one in two baselines at once, so a
    // repair would have to be made twice to drain.
    const headerLines = new Set(findSourcePaths(relative, text).map((ref) => ref.line))
    return findSpecPathRefs(relative, text, headerLines)
  })
  assertFloor({
    check: 'check-path-references',
    name: 'path reference(s) extracted from spec comment prose',
    actual: specRefs.length,
    min: MIN_SPEC_REFS,
    why: 'the comment scanner stopped reading, and markdown alone clears the combined floor.',
  })

  const refs = [...docRefs, ...specRefs]
  assertFloor({
    check: 'check-path-references',
    name: 'path reference(s) extracted',
    actual: refs.length,
    min: MIN_PATH_REFS,
    why: 'the extractor stopped matching, so every reference is trivially clean.',
  })

  const broken = refs.filter((ref) => !pathResolves(ref.path, ref.file))

  if (options.rewriteBaseline === true) {
    writeBaseline(BASELINE_PATH, toBaseline(broken))
    return {
      ok: true,
      report: `Wrote the baseline: ${broken.length} broken reference(s) across ${new Set(broken.map((r) => r.file)).size} file(s).`,
    }
  }

  const baseline = readBaseline(BASELINE_PATH, BaselineShape, {
    check: 'check-path-references',
    updateCommand: `bun run scripts/drift/check-path-references.ts ${BASELINE_UPDATE_FLAG}`,
  })
  const size = Object.values(baseline).reduce((total, paths) => total + paths.length, 0)
  const isBaselined = (ref: PathRef): boolean => (baseline[ref.file] ?? []).includes(ref.path)
  const unbaselined = broken.filter((ref) => !isBaselined(ref))

  // Drain-only: a frozen entry that now RESOLVES must be pruned, or the stale
  // entry silently re-licenses the path it used to excuse.
  const brokenNow = new Set(broken.map((ref) => `${ref.file}::${ref.path}`))
  const stale = Object.entries(baseline).flatMap(([file, paths]) =>
    paths.filter((path) => !brokenNow.has(`${file}::${path}`)).map((path) => `${file} -> ${path}`)
  )

  if (options.suggest === true) {
    const known = new Map<string, readonly string[]>()
    for (const root of ['src', 'scripts']) {
      for (const absolute of walkSync({ root: join(REPO_ROOT, root) })) {
        const name = basename(absolute)
        known.set(name, [...(known.get(name) ?? []), toRepoRelative(absolute)])
      }
    }
    const suggestions = [...new Set(broken.map((ref) => ref.path))]
      .sort()
      .map((path) => `  ${path}\n    ${suggestFor(path, known)}`)
    printStderr(`Suggestions for ${suggestions.length} broken path(s):\n${suggestions.join('\n')}`)
  }

  censusLine('path-refs', [
    `read ${docs.length} markdown file(s), ${superseded.length} of them superseded and skipped`,
    `plus ${specFiles.length} spec source(s), for comment prose outside their Source: header`,
    `extracted ${refs.length} path reference(s) (${docRefs.length} prose, ${specRefs.length} spec comment)`,
    `${broken.length} broken, ${unbaselined.length} of them NEW; baseline holds ${size}`,
    `${stale.length} baselined entr(y/ies) now resolve`,
    'not covered: layer-relative directories and spec-comment layer-relative tokens (only `<layer>/….ts(x)` in markdown is read), fenced code blocks, generated blocks, superseded documents, spec Source: headers (own gate), dated records and vendored third-party prose (scripts/lib/drift/dated-records.ts)',
  ])

  const ok = unbaselined.length === 0 && stale.length === 0
  return { ok, report: ok ? '' : formatReport(unbaselined, stale) }
}

const main = (argv: readonly string[]): number => {
  const outcome = runPathReferenceDrift({
    rewriteBaseline: baselineUpdateRequested(argv),
    suggest: argv.includes('--suggest'),
  })
  printStderr(outcome.report === '' ? 'Every live path reference resolves.' : outcome.report)
  return outcome.ok ? 0 : 1
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)))
}
