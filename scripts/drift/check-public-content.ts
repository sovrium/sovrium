#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Public Content — nothing private, personal or archival is in the tracked tree.
 *
 * Every commit of this repository is public the moment it lands, and pull
 * requests come from people who cannot know what is private here. This reads
 * every tracked file (`git ls-files`, so hidden folders and root dotfiles are in,
 * and nothing untracked is) and refuses, rule by rule, what
 * `scripts/lib/drift/public-content-rules.ts` lists: private hosts and
 * repositories, home paths, mailboxes and phone numbers that may be a real
 * person's, archives and dated records, recordings and keys, unpublished
 * advisory ids, image metadata, links only their author can open, company numbers
 * that check, plan labels, sentences or paths about what left the tree, and notes
 * of an assistant's memory given as a source.
 *
 * ## The ratchet
 *
 * `scripts/baselines/public-content.json` holds, per rule, the count of findings
 * of each file, frozen while the tree is being cleaned. It fails both ways: a
 * file above its count is new content to remove; a file below it is a baseline
 * that no longer says what the tree holds, lowered in the same commit. Counts
 * are per file so that two people cleaning different folders do not edit the same
 * line, and so a failure names the file.
 *
 * A rule that reached zero is on `HELD_AT_ZERO` (`public-content-publishable.ts`):
 * the baseline can hold no row for it, `--remint-baseline` included. The day a
 * rule reaches zero the gate fails until it is on that list.
 *
 * `--publishable` is the condition of a public push: no finding of any rule and
 * an empty baseline, on a tree with nothing uncommitted. It prints what is left
 * by owner.
 *
 * A file a PATH rule refuses (agent memory, an archive, a dated record, a denied
 * file type) counts once and its text is not read: the whole file has to go.
 *
 * A finding prints its place, never the text it matched: the output is a public log.
 *
 * Usage:
 *   bun run scripts/drift/check-public-content.ts                     # check against the baseline
 *   bun run scripts/drift/check-public-content.ts --explain <rule>    # one rule: its fix, its files and lines
 *   bun run public:check                                              # --publishable: may this tree be pushed?
 *   bun run scripts/drift/check-public-content.ts --update-baseline   # lower it (refused when a rule's total rose; a rule with no row yet gets its first)
 *   bun run scripts/drift/check-public-content.ts --remint-baseline   # rewrite it, rises included (integration only)
 *
 * `SOVRIUM_PUBLIC_CONTENT_PATTERNS_FILE=<path>` adds patterns kept outside the
 * repository, one regular expression per line, `#` for a comment. They match
 * whatever the case, have no baseline, and are reported by number, never quoted.
 *
 * Skip flag: `--skip-public-content`.
 */

import { existsSync, readFileSync, readlinkSync } from 'node:fs'
import { join } from 'node:path'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  BASELINE_UPDATE_FLAG,
  baselineUpdateRequested,
  readBaseline,
  writeBaseline,
} from '../lib/drift/baseline'
import { canaryCensus, runCanaries } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import {
  classifyProbe,
  imageHasFinding,
  PUBLIC_CONTENT_CANARIES,
} from '../lib/drift/public-content-canaries'
import {
  classifyMode,
  HELD_AT_ZERO,
  MODE_CANARIES,
  publishableReport,
  zeroRuleProblems,
} from '../lib/drift/public-content-publishable'
import {
  allowsOf,
  isRasterImage,
  isRuleId,
  PATH_ALLOWANCES,
  pathRule,
  PUBLIC_CONTENT_RULES,
  RULE_IDS,
  scanText,
  type RuleId,
} from '../lib/drift/public-content-rules'
import { REPO_ROOT } from '../lib/drift/walk'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-public-content'
const COMMAND = 'bun run scripts/drift/check-public-content.ts'
const REMINT_FLAG = '--remint-baseline'
const PUBLISHABLE_FLAG = '--publishable'
export const PATTERNS_FILE_ENV = 'SOVRIUM_PUBLIC_CONTENT_PATTERNS_FILE'
export const BASELINE_PATH = join(REPO_ROOT, 'scripts', 'baselines', 'public-content.json')

// ---------------------------------------------------------------------------
// The tracked tree
// ---------------------------------------------------------------------------

export interface TrackedFile {
  readonly path: string
  readonly symlink: boolean
}

const EXCLUDED = [':(exclude)scripts/baselines/public-content.json']

/** `git ls-files -s -z`: `<mode> <blob> <stage>\t<path>`. A conflicted path is listed once. Pure. */
export const parseTracked = (stdout: string): readonly TrackedFile[] => {
  const byPath = new Map(
    stdout.split('\0').flatMap((entry): readonly (readonly [string, TrackedFile])[] => {
      const tab = entry.indexOf('\t')
      if (tab === -1) return []
      const path = entry.slice(tab + 1)
      return [[path, { path, symlink: entry.startsWith('120000') }]]
    })
  )
  return [...byPath.values()]
}

/**
 * Left out: this gate's own baseline, which repeats the names of files already counted.
 */
const listTracked = (): Promise<readonly TrackedFile[]> =>
  Effect.runPromise(
    spawn(['git', 'ls-files', '-s', '-z', '--', '.', ...EXCLUDED], {
      cwd: REPO_ROOT,
      timeout: 30_000,
    }).pipe(
      Effect.map((result) => parseTracked(result.stdout)),
      Effect.provide(CommandServiceLive)
    )
  )

/** Tracked files that differ from the commit: a push sends the commit, not these. */
const uncommitted = (): Promise<readonly string[]> =>
  Effect.runPromise(
    spawn(['git', 'status', '--porcelain', '--untracked-files=no'], {
      cwd: REPO_ROOT,
      timeout: 30_000,
    }).pipe(
      Effect.map((result) => result.stdout.split('\n').filter((line) => line !== '')),
      Effect.provide(CommandServiceLive)
    )
  )

// ---------------------------------------------------------------------------
// Census
// ---------------------------------------------------------------------------

/** Rule → file → the lines it was found on (0 for the path, or the file as a whole). */
export type Census = ReadonlyMap<RuleId, ReadonlyMap<string, readonly number[]>>

interface Reading {
  readonly census: Census
  readonly textFiles: number
  readonly images: number
  readonly binaries: number
  readonly deniedByPath: number
  /** `path:line: extra pattern #n`. */
  readonly extra: readonly string[]
}

/** A tracked file as bytes; `undefined` when it is deleted here and not committed yet. */
const readTracked = (file: TrackedFile): Buffer | undefined => {
  const absolute = join(REPO_ROOT, file.path)
  if (file.symlink) {
    try {
      return Buffer.from(readlinkSync(absolute))
    } catch {
      return undefined
    }
  }
  return existsSync(absolute) ? readFileSync(absolute) : undefined
}

const isBinary = (bytes: Buffer): boolean => bytes.subarray(0, 8000).includes(0)

const extraFindings = (
  path: string,
  text: string,
  patterns: readonly RegExp[]
): readonly string[] =>
  patterns.length === 0
    ? []
    : [path, ...text.split('\n')].flatMap((content, line) =>
        patterns.flatMap((pattern, index) =>
          pattern.test(content)
            ? [`${line === 0 ? 'a file path' : `${path}:${line}`}: extra pattern #${index + 1}`]
            : []
        )
      )

const takeReading = (files: readonly TrackedFile[], patterns: readonly RegExp[]): Reading => {
  const census = new Map<RuleId, Map<string, number[]>>()
  const extra: string[] = []
  const add = (rule: RuleId, path: string, line: number): void => {
    const byFile = census.get(rule) ?? new Map<string, number[]>()
    byFile.set(path, [...(byFile.get(path) ?? []), line])
    census.set(rule, byFile)
  }
  let [textFiles, images, binaries, deniedByPath] = [0, 0, 0, 0]
  for (const file of files) {
    const bytes = readTracked(file)
    if (bytes === undefined) continue
    const denied = pathRule(file.path)
    if (denied !== undefined) {
      add(denied, file.path, 0)
      deniedByPath += 1
      continue
    }
    if (isRasterImage(file.path)) {
      images += 1
      if (imageHasFinding(bytes)) add('media-metadata', file.path, 0)
    }
    const binary = isBinary(bytes)
    if (binary) binaries += 1
    else textFiles += 1
    const text = binary ? '' : bytes.toString('utf8')
    for (const finding of scanText(file.path, text)) add(finding.rule, file.path, finding.line)
    extra.push(...extraFindings(file.path, text, patterns))
  }
  return { census, textFiles, images, binaries, deniedByPath, extra }
}

export type Counts = Readonly<Record<string, Readonly<Record<string, number>>>>

export const countsOf = (census: Census): Counts =>
  Object.fromEntries(
    [...census].map(([rule, byFile]) => [
      rule,
      Object.fromEntries([...byFile].map(([path, lines]) => [path, lines.length])),
    ])
  )

export const totalOf = (counts: Counts, rule: string): number =>
  Object.values(counts[rule] ?? {}).reduce((sum, count) => sum + count, 0)

// ---------------------------------------------------------------------------
// Ratchet
// ---------------------------------------------------------------------------

const BaselineShape = Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Int))

export interface Move {
  readonly rule: string
  readonly path: string
  readonly frozen: number
  readonly now: number
}

/** Every (rule, file) whose count differs from the baseline. Pure. */
export const compareToBaseline = (now: Counts, frozen: Counts): readonly Move[] =>
  [...new Set([...Object.keys(now), ...Object.keys(frozen)])].flatMap((rule) =>
    [...new Set([...Object.keys(now[rule] ?? {}), ...Object.keys(frozen[rule] ?? {})])]
      .map((path) => ({
        rule,
        path,
        frozen: frozen[rule]?.[path] ?? 0,
        now: now[rule]?.[path] ?? 0,
      }))
      .filter((move) => move.now !== move.frozen)
  )

/** The rules whose TOTAL rose: a moved file is no rise, new content is. Pure. */
export const risenRules = (now: Counts, frozen: Counts): readonly string[] =>
  Object.keys(now).filter((rule) => totalOf(now, rule) > totalOf(frozen, rule))

/**
 * The risen rules that were just written: no row in the baseline, and not on the
 * zero list, which every rule that drained is on. Their first count is what the
 * tree held when the rule arrived, not a rise. Pure.
 */
export const newRules = (
  risen: readonly string[],
  frozen: Counts,
  held: ReadonlySet<string> = HELD_AT_ZERO
): readonly string[] => risen.filter((rule) => !(rule in frozen) && !held.has(rule))

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

const MAX_LISTED = 25
const MAX_LINES = 8

const capped = <T>(
  items: readonly T[],
  render: (item: T) => string,
  rule: string
): readonly string[] => [
  ...items.slice(0, MAX_LISTED).map(render),
  ...(items.length > MAX_LISTED
    ? [`    … and ${items.length - MAX_LISTED} more: ${COMMAND} --explain ${rule}`]
    : []),
]

const linesOf = (lines: readonly number[], max = MAX_LINES): string => {
  const inText = [...new Set(lines.filter((line) => line > 0))]
  if (inText.length === 0) return ''
  const more = inText.length > max ? ', …' : ''
  return ` (line ${inText.slice(0, max).join(', ')}${more})`
}

const fixOf = (rule: string): string =>
  isRuleId(rule)
    ? `    Refused: ${PUBLIC_CONTENT_RULES[rule].refuses}.\n    Fix: ${PUBLIC_CONTENT_RULES[rule].fix}`
    : '    This rule no longer exists: lower the baseline to drop its rows.'

const groupByRule = (moves: readonly Move[]): readonly (readonly [string, readonly Move[]])[] => [
  ...Map.groupBy(moves, (move) => move.rule),
]

const riseReport = (rises: readonly Move[], census: Census): readonly string[] => [
  'New private, personal or archival content. Everything committed here is public.',
  ...groupByRule(rises).flatMap(([rule, moves]) => [
    '',
    `  ${rule}`,
    ...capped(
      moves,
      (move) =>
        `    ${move.path}: ${move.frozen} -> ${move.now}` +
        linesOf((isRuleId(rule) ? census.get(rule)?.get(move.path) : undefined) ?? []),
      rule
    ),
    fixOf(rule),
  ]),
  '',
  '  A line listed above may be an older finding of the same file: the count says how many are new.',
  `  A file you only MOVED: ${COMMAND} ${BASELINE_UPDATE_FLAG}. The baseline is never raised otherwise.`,
]

const fallReport = (falls: readonly Move[]): readonly string[] => [
  `The baseline is stale: ${falls.length} file(s) hold less than it says. Lower it in the same commit:`,
  `  ${COMMAND} ${BASELINE_UPDATE_FLAG}`,
  '',
  ...groupByRule(falls).map(
    ([rule, moves]) =>
      `  ${rule}: ${moves.length} file(s), ${moves.reduce((sum, m) => sum + m.frozen - m.now, 0)} finding(s) gone`
  ),
]

/** The first `depth` folders of a path. */
const folderOf = (path: string, depth = 3): string =>
  path.split('/').slice(0, -1).slice(0, depth).join('/') || '(root)'

/** `--explain <rule>`: what it refuses, what it lets through, then folders and files. */
export const explainRule = (rule: RuleId, census: Census): string => {
  const spec = PUBLIC_CONTENT_RULES[rule]
  const allows = allowsOf(rule)
  const files = [...(census.get(rule) ?? new Map<string, readonly number[]>())].toSorted(
    ([a], [b]) => (a < b ? -1 : 1)
  )
  const folders = [...Map.groupBy(files, ([path]) => folderOf(path))]
    .map(([folder, group]) => [folder, group.reduce((sum, [, l]) => sum + l.length, 0)] as const)
    .toSorted((a, b) => b[1] - a[1])
  return [
    `${rule}: ${totalOf(countsOf(census), rule)} finding(s) in ${files.length} file(s)`,
    `  Refused: ${spec.refuses}.`,
    `  Fix: ${spec.fix}`,
    ...(allows.length > 0 ? ['  Let through:', ...allows.map((a) => `    ${a}`)] : []),
    '',
    ...folders.map(([folder, count]) => `  ${String(count).padStart(6)}  ${folder}`),
    '',
    ...files.map(([path, lines]) => `${path}${linesOf(lines, Infinity)}`),
  ].join('\n')
}

// ---------------------------------------------------------------------------
// Extension point: patterns kept outside the repository
// ---------------------------------------------------------------------------

/** One regular expression per line. Throws on an unreadable, empty or invalid list. */
export const readExtraPatterns = (file: string | undefined): readonly RegExp[] => {
  if (file === undefined || file === '') return []
  const patterns = readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
  if (patterns.length === 0)
    throw new Error(`${CHECK}: ${PATTERNS_FILE_ENV} names a list with no pattern in it.`)
  return patterns.map((source, index) => {
    try {
      // eslint-disable-next-line sovrium/no-dynamic-regexp -- operator-supplied by design: whoever runs the gate writes the list, on their own machine
      return new RegExp(source, 'iu')
    } catch {
      // Not quoted: the list is private, and so is a mistyped line of it.
      throw new Error(`${CHECK}: pattern #${index + 1} of ${PATTERNS_FILE_ENV} is not valid.`)
    }
  })
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

/** Floors on the files and on the images of the tree. */
const MIN_FILES = 10_000
const MIN_TEXT_FILES = 8000
const MIN_IMAGES = 50

const readBaselineCounts = (): Counts =>
  readBaseline(BASELINE_PATH, BaselineShape, {
    check: CHECK,
    updateCommand: `${COMMAND} ${REMINT_FLAG}`,
  })

const verdict = (failures: readonly (readonly string[])[], clean: string): DriftOutcome => {
  const shown = failures.filter((lines) => lines.length > 0)
  return shown.length === 0
    ? { ok: true, report: clean }
    : { ok: false, report: shown.map((lines) => lines.join('\n')).join('\n\n') }
}

const writeCounts = (now: Counts, remint: boolean): DriftOutcome => {
  const back = [...HELD_AT_ZERO].filter((rule) => totalOf(now, rule) > 0)
  if (back.length > 0) {
    return {
      ok: false,
      report: `Refusing to write the baseline: ${back.join(', ')} held at zero, and no row brings a finding back. Remove the content: ${COMMAND} names it.`,
    }
  }
  // With no baseline at all every rule would read as new, so none does.
  const baselined = existsSync(BASELINE_PATH)
  const frozen = baselined ? readBaselineCounts() : {}
  const rose = risenRules(now, frozen)
  const arrived = new Set(baselined ? newRules(rose, frozen) : [])
  const risen = rose.map(
    (rule) =>
      `  ${rule}: ${totalOf(frozen, rule)} -> ${totalOf(now, rule)}${arrived.has(rule) ? ' (a new rule, first count)' : ''}`
  )
  if (rose.some((rule) => !arrived.has(rule)) && !remint) {
    return {
      ok: false,
      report: [
        'Refusing to write the baseline: it only goes down, and these totals rose:',
        ...risen,
        '',
        `  ${COMMAND} names the files.`,
      ].join('\n'),
    }
  }
  writeBaseline(BASELINE_PATH, now)
  return {
    ok: true,
    report: ['Wrote scripts/baselines/public-content.json.', ...risen].join('\n'),
  }
}

/** An allowance over no file reads as protection and protects nothing. */
const staleAllowances = (files: readonly TrackedFile[]): readonly string[] =>
  PATH_ALLOWANCES.filter((row) => !files.some((file) => file.path.startsWith(row.prefix))).map(
    (row) => `  ${row.prefix} is allowed and holds no tracked file: remove its row.`
  )

export const runPublicContent = async (argv: readonly string[] = []): Promise<DriftOutcome> => {
  runCanaries(CHECK, PUBLIC_CONTENT_CANARIES, classifyProbe)
  runCanaries(`${CHECK} (modes)`, MODE_CANARIES, classifyMode)
  const patterns = readExtraPatterns(process.env[PATTERNS_FILE_ENV])

  const files = await listTracked()
  const { census, textFiles, images, binaries, deniedByPath, extra } = takeReading(files, patterns)
  assertFloors([
    {
      check: CHECK,
      name: 'tracked file(s)',
      actual: files.length,
      min: MIN_FILES,
      why: '`git ls-files` lost the tree, so "nothing private" would mean "nothing listed".',
    },
    {
      check: CHECK,
      name: 'text file(s) read',
      actual: textFiles,
      min: MIN_TEXT_FILES,
      why: 'The files are listed but read as binary, absent or refused by path.',
    },
    {
      check: CHECK,
      name: 'raster image(s) read',
      actual: images,
      min: MIN_IMAGES,
      why: 'No image reached the metadata reader, so its rule holds over nothing.',
    },
  ])

  const now = countsOf(census)
  const explain = argv.indexOf('--explain')
  if (explain !== -1) {
    const rule = argv[explain + 1] ?? ''
    return isRuleId(rule)
      ? { ok: true, report: explainRule(rule, census) }
      : { ok: false, report: `--explain takes one of: ${RULE_IDS.join(', ')}` }
  }
  const remint = argv.includes(REMINT_FLAG)
  if (remint || baselineUpdateRequested(argv)) return writeCounts(now, remint)

  censusLine(CHECK, [
    `${files.length} tracked file(s): ${textFiles} read as text, ${binaries} binary (${images} image(s) among them, read for metadata), ${deniedByPath} refused by path and not read`,
    RULE_IDS.map((rule) => `${rule} ${totalOf(now, rule)}`).join(', '),
    `${HELD_AT_ZERO.size} of ${RULE_IDS.length} rule(s) held at zero`,
    `${canaryCensus(PUBLIC_CONTENT_CANARIES)}, ${MODE_CANARIES.length} on the two modes`,
    ...(patterns.length > 0 ? [`${patterns.length} extra pattern(s)`] : []),
    'not covered: this baseline, untracked files, what a picture or a recording shows, document properties of a PDF or a spreadsheet, names of people and companies',
  ])

  const allowances = staleAllowances(files)
  const always = [
    allowances.length > 0 ? ['Stale allowance:', ...allowances] : [],
    extra.length > 0
      ? [`${extra.length} match(es) of the extra patterns:`, ...extra.map((e) => `  ${e}`)]
      : [],
  ]
  const frozen = readBaselineCounts()
  if (argv.includes(PUBLISHABLE_FLAG)) {
    const dirty = await uncommitted()
    return verdict(
      [
        publishableReport(census, frozen),
        dirty.length > 0
          ? [
              `${dirty.length} uncommitted change(s): a push sends the commit, so commit, then ask again.`,
            ]
          : [],
        ...always,
      ],
      `Publishable: ${files.length} tracked file(s), no finding of any rule, empty baseline.` +
        (patterns.length > 0
          ? ''
          : ` ${PATTERNS_FILE_ENV} is not set, so names of people and companies were not looked for.`)
    )
  }
  const zero = zeroRuleProblems(census, frozen)
  const moves = compareToBaseline(now, frozen)
  const rises = moves.filter((move) => move.now > move.frozen)
  const falls = moves.filter((move) => move.now < move.frozen)
  const held = RULE_IDS.reduce((sum, rule) => sum + totalOf(now, rule), 0)
  return verdict(
    [
      rises.length > 0 ? riseReport(rises, census) : [],
      falls.length > 0 ? fallReport(falls) : [],
      zero.length > 0 ? ['Rules held at zero:', ...zero] : [],
      ...always,
    ],
    `Public Content: ${files.length} tracked file(s), nothing new. ${held} finding(s) left in the baseline.`
  )
}

const FLAGS = new Set(['--explain', PUBLISHABLE_FLAG, BASELINE_UPDATE_FLAG, REMINT_FLAG])

/** A mistyped `--publishable` must not read as a passing one. Pure. */
export const unknownArguments = (argv: readonly string[]): readonly string[] =>
  argv.filter((arg, index) => !FLAGS.has(arg) && argv[index - 1] !== '--explain')

if (import.meta.main) {
  try {
    const unknown = unknownArguments(process.argv.slice(2))
    if (unknown.length > 0) {
      throw new Error(`unknown argument ${unknown.join(', ')}. Known: ${[...FLAGS].join(', ')}.`)
    }
    const outcome = await runPublicContent(process.argv.slice(2))
    if (outcome.ok) console.log(outcome.report)
    else printStderr(outcome.report)
    process.exit(outcome.ok ? 0 : 1)
  } catch (error: unknown) {
    printStderr(`${CHECK} failed: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(2)
  }
}
