/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `Regression Split Census` — Tier 2 (`bun run progress`), WARNING severity,
 * so `--strict` fails on it. One `@regression` test per spec file.
 *
 * The rule (`.claude/skills/regression-test-generator/SKILL.md` § "The split
 * marker"): a spec file has ONE `@regression` call site — every story of the
 * file is a `test.step()` inside it. A second (third, …) call site is allowed
 * only with a marker on the line directly above its `test(` call:
 *
 *   // REGRESSION-SPLIT: red-rollup APP-X-021, APP-X-022 — <why>
 *   // REGRESSION-SPLIT: suite-perf 127s — <why>
 *   // REGRESSION-SPLIT: dialect — <why>
 *
 * A file-level `// SUITE-PERF:` comment (the legacy form, four migration
 * files) covers every call site of its file.
 *
 * A CALL SITE is a line-anchored `test(` / `test.fixme(` / `test.skip(` whose
 * tag array holds `'@regression'` (`findTestCallSites`). An `eachDialect(…)`
 * block wraps ONE textual `test(`, so it counts once by construction.
 *
 * Findings, all warnings:
 *   - `unmarked`  — a 2nd+ call site with no valid marker, beyond the file's
 *     baselined count;
 *   - `fold-now`  — a `red-rollup` whose named ids all exist in the file and
 *     none is a `test.fixme`: the reason has ended, fold the sibling;
 *   - `rollup-id-absent` — a `red-rollup` naming an id the file does not have;
 *   - `bad-marker` — an unknown reason, or an empty reason detail or text;
 *   - `baseline` — a baselined file now above its count, a file absent from the
 *     baseline that has unmarked siblings, or a baselined file at 0 (prune it).
 *
 * The baseline (`scripts/baselines/regression-split-baseline.json`,
 * `{ "<spec path>": <unmarked sibling count> }`) is DRAIN-ONLY, on the
 * stale-red-claims precedent: a count may go down without touching it, may
 * never go up, a new file never enters it, and a file reaching 0 must leave it.
 * When it is empty the file is deleted and the rule enforces bare. Refreeze
 * with `bun run progress --refreeze-regression-split` (only ever to shrink it
 * after the fold branches merge).
 */

import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import { findTestCallSites, resolvableSpecIds, type TestCallSite } from './regression-call-sites'

export const REGRESSION_SPLIT_BASELINE = 'scripts/baselines/regression-split-baseline.json'

/** Floors on populations that do not shrink when the folds succeed. */
const MIN_SPEC_FILES = 900
const MIN_REGRESSION_SITES = 1000

const MARKER = /^\s*\/\/\s*REGRESSION-SPLIT:\s*(.*)$/
const LEGACY_HEADER = /^\s*\/\/\s*SUITE-PERF:/m
const ID = /^[A-Z]+-[A-Z0-9-]+-(?:\d{3}|REGRESSION(?:-\d+)?)$/

export type SplitFindingKind =
  'unmarked' | 'fold-now' | 'rollup-id-absent' | 'bad-marker' | 'baseline'

export interface SplitFinding {
  readonly file: string
  readonly line: number
  readonly kind: SplitFindingKind
  readonly message: string
}

export interface ParsedMarker {
  readonly reason: 'red-rollup' | 'suite-perf' | 'dialect'
  readonly ids: readonly string[]
}

/**
 * Parse a marker body (after `REGRESSION-SPLIT:`). Returns the problem as a
 * string when it is not valid. The text after ` — ` (or ` - `) is required.
 * @public
 */
export const parseMarker = (body: string): ParsedMarker | string => {
  const dash = body.search(/\s[—–-]\s/)
  if (dash < 0) return 'no " — <text>" after the reason'
  const head = body.slice(0, dash).trim()
  const text = body.slice(dash + 3).trim()
  if (text.length === 0) return 'empty text after " — "'
  const [reason, ...rest] = head.split(/\s+/)
  const detail = rest.join(' ').trim()
  switch (reason) {
    case 'red-rollup': {
      const ids = detail
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
      if (ids.length === 0) return '`red-rollup` names no id'
      const bad = ids.find((id) => !ID.test(id))
      return bad === undefined ? { reason, ids } : `\`red-rollup\` names "${bad}", not a spec id`
    }
    case 'suite-perf':
      return detail.length > 0 ? { reason, ids: [] } : '`suite-perf` states no measured duration'
    case 'dialect':
      return { reason, ids: [] }
    default:
      return `unknown reason "${reason ?? ''}" (red-rollup, suite-perf or dialect)`
  }
}

export interface FileCensus {
  readonly file: string
  readonly sites: number
  readonly marked: number
  readonly unmarked: number
  readonly findings: readonly SplitFinding[]
}

/** Pure: one spec file. @public */
export const censusFile = (file: string, content: string): FileCensus => {
  const all = findTestCallSites(content)
  const sites = all.filter((s) => s.regression)
  const findings: SplitFinding[] = []
  if (sites.length < 2) return { file, sites: sites.length, marked: 0, unmarked: 0, findings }

  const legacy = LEGACY_HEADER.test(content)
  const lines = content.split('\n')
  const ids = resolvableSpecIds(content)
  const fixmeIds = new Set(
    all.filter((s) => s.kind === 'fixme' && s.id !== undefined).map((s) => s.id as string)
  )
  let marked = 0
  let unmarked = 0
  for (const site of sites.slice(1)) {
    const above = lines[site.line - 2] ?? ''
    const m = MARKER.exec(above)
    if (m === null) {
      if (legacy) marked++
      else unmarked++
      continue
    }
    const parsed = parseMarker(m[1] ?? '')
    if (typeof parsed === 'string') {
      unmarked++
      findings.push({ file, line: site.line - 1, kind: 'bad-marker', message: parsed })
      continue
    }
    marked++
    if (parsed.reason === 'red-rollup')
      findings.push(...rollupFindings(file, site, parsed, ids, fixmeIds))
  }
  return { file, sites: sites.length, marked, unmarked, findings }
}

const rollupFindings = (
  file: string,
  site: TestCallSite,
  marker: ParsedMarker,
  ids: ReadonlySet<string>,
  fixmeIds: ReadonlySet<string>
): readonly SplitFinding[] => {
  const absent = marker.ids.filter((id) => !ids.has(id))
  if (absent.length > 0) {
    return [
      {
        file,
        line: site.line - 1,
        kind: 'rollup-id-absent',
        message: `red-rollup names ${absent.join(', ')}, absent from the file`,
      },
    ]
  }
  if (marker.ids.every((id) => !fixmeIds.has(id))) {
    return [
      {
        file,
        line: site.line - 1,
        kind: 'fold-now',
        message: `red-rollup ${marker.ids.join(', ')}: every named id is green — fold this sibling into the file's regression and delete the marker`,
      },
    ]
  }
  return []
}

export type SplitBaseline = Readonly<Record<string, number>>

/** Pure: compare the unmarked counts against the drain-only baseline. @public */
export const compareBaseline = (
  censuses: readonly FileCensus[],
  baseline: SplitBaseline | undefined
): readonly SplitFinding[] => {
  const out: SplitFinding[] = []
  const counts = new Map(censuses.map((c) => [c.file, c.unmarked]))
  for (const c of censuses) {
    if (c.unmarked === 0) continue
    const allowed = baseline?.[c.file]
    if (allowed === undefined) {
      out.push({
        file: c.file,
        line: 0,
        kind: 'unmarked',
        message: `${c.unmarked} @regression sibling(s) without a // REGRESSION-SPLIT: marker — fold them into the file's one regression test, or mark them`,
      })
    } else if (c.unmarked > allowed) {
      out.push({
        file: c.file,
        line: 0,
        kind: 'baseline',
        message: `${c.unmarked} unmarked @regression sibling(s), above the baselined ${allowed} — the baseline only drains`,
      })
    }
  }
  for (const [file, allowed] of Object.entries(baseline ?? {})) {
    if ((counts.get(file) ?? 0) === 0) {
      out.push({
        file,
        line: 0,
        kind: 'baseline',
        message: `baselined at ${allowed} but now 0 (or gone) — prune it: bun run progress --refreeze-regression-split`,
      })
    }
  }
  return out
}

export const readSplitBaseline = (root: string = REPO_ROOT): SplitBaseline | undefined => {
  const path = join(root, REGRESSION_SPLIT_BASELINE)
  if (!existsSync(path)) return undefined
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${REGRESSION_SPLIT_BASELINE} is not a { file: count } object`)
  }
  for (const [file, count] of Object.entries(parsed)) {
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) {
      throw new Error(
        `${REGRESSION_SPLIT_BASELINE}: "${file}" has count ${String(count)}, not a positive integer`
      )
    }
  }
  return parsed as SplitBaseline
}

/**
 * Freeze today's unmarked counts. Only ever SHRINKS an existing baseline: an
 * entry may fall or leave, never rise or arrive — refreezing cannot launder a
 * new violation. Deletes the file when nothing is left.
 * @public
 */
export const refreezeSplitBaseline = (
  censuses: readonly FileCensus[],
  existing: SplitBaseline | undefined,
  root: string = REPO_ROOT
): number => {
  const next: Record<string, number> = {}
  for (const c of censuses) {
    if (c.unmarked === 0) continue
    const cap = existing === undefined ? c.unmarked : existing[c.file]
    if (cap === undefined) continue
    next[c.file] = Math.min(c.unmarked, cap)
  }
  const path = join(root, REGRESSION_SPLIT_BASELINE)
  const keys = Object.keys(next).sort()
  if (keys.length === 0) {
    rmSync(path, { force: true })
    return 0
  }
  const sorted = Object.fromEntries(keys.map((k) => [k, next[k]]))
  writeFileSync(path, `${JSON.stringify(sorted, null, 2)}\n`)
  return keys.length
}

const CANARIES: readonly Canary<string>[] = [
  {
    name: 'an unmarked second regression',
    input: `test('A-B-REGRESSION: a', { tag: ['@regression'] }, async () => {})\ntest('A-B-REGRESSION-2: b', { tag: ['@regression'] }, async () => {})\n`,
    expect: 'flag',
    why: 'a second @regression call site is no longer seen, so the rule has stopped counting splits.',
  },
  {
    name: 'a red-rollup whose ids are all green',
    input: `test('A-B-001: x', { tag: ['@spec'] }, async () => {})\ntest('A-B-REGRESSION: a', { tag: ['@regression'] }, async () => {})\n// REGRESSION-SPLIT: red-rollup A-B-001 — waiting for 001\ntest('A-B-REGRESSION-2: b', { tag: ['@regression'] }, async () => {})\n`,
    expect: 'flag',
    why: 'a red-rollup outliving its reason is no longer reported as fold-now.',
  },
  {
    name: 'an empty-reason marker',
    // The marker line is `// REGRESSION-SPLIT:  — ` + nothing: built from
    // parts so no source line ends in whitespace (terminal language, T35 #11).
    input: [
      "test('A-B-REGRESSION: a', { tag: ['@regression'] }, async () => {})",
      ['// REGRESSION-SPLIT:', '—', ''].join('  '),
      "test('A-B-REGRESSION-2: b', { tag: ['@regression'] }, async () => {})",
      '',
    ].join('\n'),
    expect: 'flag',
    why: 'an empty marker is accepted, so any sibling can be excused by a blank comment.',
  },
  {
    name: 'a single regression',
    input: `test('A-B-REGRESSION: a', { tag: ['@regression'] }, async () => {})\n`,
    expect: 'silent',
    why: 'the one allowed regression is reported, so every spec file would fail.',
  },
  {
    name: 'one eachDialect block',
    input: `eachDialect('x', (dialect) => {\n  test('A-B-REGRESSION: a', { tag: ['@regression'] }, async () => {})\n})\n`,
    expect: 'silent',
    why: 'an eachDialect block is counted per dialect, not once.',
  },
  {
    name: 'a marked suite-perf split',
    input: `test('A-B-REGRESSION: a', { tag: ['@regression'] }, async () => {})\n// REGRESSION-SPLIT: suite-perf 127s — one test would run past 120 s\ntest('A-B-REGRESSION-2: b', { tag: ['@regression'] }, async () => {})\n`,
    expect: 'silent',
    why: 'a valid marker is not honoured, so the rule can never be satisfied.',
  },
  {
    name: 'the legacy SUITE-PERF header',
    input: `// SUITE-PERF: split on 2026-05-15 for runtime\ntest('A-B-REGRESSION: a', { tag: ['@regression'] }, async () => {})\ntest('A-B-REGRESSION-2: b', { tag: ['@regression'] }, async () => {})\n`,
    expect: 'silent',
    why: 'the legacy header no longer covers its file.',
  },
]

/** Same predicate the scan uses: does this file yield any finding with no baseline? */
const flags = (content: string): boolean => {
  const c = censusFile('canary.spec.ts', content)
  return c.findings.length > 0 || compareBaseline([c], undefined).length > 0
}

export interface RegressionSplitResult {
  readonly censuses: readonly FileCensus[]
  readonly findings: readonly SplitFinding[]
  readonly census: string
  readonly baselined: number
}

/**
 * Walk `specs/`, census every spec file, compare with the baseline. Throws on
 * a dead canary or a blind walk — a broken instrument never reports clean.
 * @public
 */
export const runRegressionSplitCensus = (root: string = REPO_ROOT): RegressionSplitResult => {
  runCanaries('regression-split-census', CANARIES, flags)
  const files = walkSync({ root: join(root, 'specs'), extensions: ['.ts'] })
    .filter((p) => p.endsWith('.spec.ts'))
    .map((p) => ({ rel: relative(root, p).split('\\').join('/'), abs: p }))
  const censuses = files.map((f) => censusFile(f.rel, readFileSync(f.abs, 'utf8')))
  const sites = censuses.reduce((a, c) => a + c.sites, 0)
  if (files.length < MIN_SPEC_FILES || sites < MIN_REGRESSION_SITES) {
    throw new Error(
      `Regression Split Census walked ${files.length} spec file(s) and ${sites} @regression call site(s), ` +
        `under the floors of ${MIN_SPEC_FILES} and ${MIN_REGRESSION_SITES}: the walk or the call-site ` +
        'reader has gone blind, and a blind census reports a clean tree.'
    )
  }
  const baseline = readSplitBaseline(root)
  const findings = [...censuses.flatMap((c) => c.findings), ...compareBaseline(censuses, baseline)]
  const multi = censuses.filter((c) => c.sites > 1)
  const marked = censuses.reduce((a, c) => a + c.marked, 0)
  const baselined = Object.values(baseline ?? {}).reduce((a, n) => a + n, 0)
  return {
    censuses,
    findings,
    baselined,
    census:
      `${multi.length} files with >1 regression, ${sites} call sites, ${marked} marked, ` +
      `${baselined} baselined (${Object.keys(baseline ?? {}).length} file(s)); ` +
      `walked ${files.length} spec file(s); ${canaryCensus(CANARIES)}`,
  }
}
