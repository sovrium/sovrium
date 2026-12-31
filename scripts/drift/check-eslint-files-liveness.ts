#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * ESLint Files Liveness — does every `files:` entry of the flat config still
 * name something ESLint lints, and does every raised `max-lines` still need
 * raising?
 *
 * ## Why a gate rather than a lint rule
 *
 * An ESLint `files:` glob that matches nothing raises nothing, ever. It is an
 * exemption over the empty set: no rule reports it, `--max-warnings 0` cannot
 * see it, and `Boundary Pattern Liveness` reads `boundaries.config.ts` only. So
 * an exact-path override survives every split, rename and `git mv` that
 * invalidates it, and the day a file re-appears at that path it inherits a
 * relaxation written for a different file.
 *
 * The second half is the mirror image. An exact-path `max-lines` override that
 * raises a file above the layout law's ceiling (`CEILINGS` in
 * `eslint/layout-policy.ts`) after the file has shrunk back under it is LIVE —
 * it matches a file — and still a relaxation nobody is using. `Layout Drift`'s
 * `file-over-ceiling` does not report it: it speaks only when a file is OVER.
 *
 * ## The four assertions
 *
 * | id | Asks | Enforcing? |
 * |---|---|---|
 * | `exact-path-missing` | every literal path (after brace expansion) names a linted file | yes |
 * | `max-lines-override-unneeded` | an exact path raised above its law ceiling is still over it | yes |
 * | `block-matches-nothing` | every block with `files:` reaches at least one linted file | yes |
 * | `glob-matches-nothing` | every wildcard `files:` pattern matches at least one linted file | report-only |
 *
 * **Why a dead block fails and a dead wildcard does not.** A block no linted
 * file reaches is an override over the empty set: every rule in it is a claim
 * about files that do not exist. `glob-matches-nothing` is report-only BY
 * DESIGN: a wildcard on a RESTRICTIVE rule is a guard armed for the first file
 * of its kind (`scripts/**\/index.ts` under the barrel cap says so in its own
 * comment; `specs/**\/*.tsx` keeps a runner-boundary rule waiting for a `.tsx`
 * spec), and deleting it would disarm the guard rather than remove a lie. Such
 * a wildcard always sits beside a live entry in its block, or the block itself
 * fails. Only a block or a literal path makes a claim about the tree, so only
 * those fail the build.
 *
 * Dead EXTENSION alternatives (`**\/*.{ts,mts,cts}` with no `.mts` file) are
 * counted in the census and never listed: they are the same prospective guard
 * at finer grain.
 *
 * ## What "linted" means here
 *
 * The corpus is every file under the repository root (minus `node_modules`,
 * `vendor`, `dist`, `coverage`, `.git`, dot directories and Tauri's `target`),
 * minus the GLOBAL ignores of the flat config. A pattern whose only matches
 * are globally ignored is dead — ESLint never lints them — and an exact path
 * there is reported as "on disk but globally ignored" so the fix is obvious.
 *
 * Matching is `minimatch` with `{ dot: true }`, which is what
 * `@eslint/config-array` itself uses, so a pattern means here what it means to
 * ESLint. Two approximations, stated: a global ignore is applied to a file
 * when it matches the file or (with a trailing `/`) any ancestor directory; and
 * a negated global ignore is refused outright rather than approximated.
 *
 * ## Reading the config
 *
 * It IMPORTS `eslint.config.ts` — the array ESLint actually runs — and
 * attributes each block back to its `eslint/*.config.ts` module by object
 * identity, because the root config spreads the modules' arrays without
 * copying their elements. A block no module claims is labelled as the root's
 * own. Parse when a literal is COMPLETE, import when it is AGGREGATED: the
 * size-limits blocks compute `files` from `PINNED` and `max` from `CEILINGS`.
 *
 * ## `max-lines-override-unneeded`, precisely
 *
 * For every block whose `max-lines` is off or above the law's ceiling for one
 * of its LITERAL paths, that path's code lines (`countCodeLines`, the
 * `skipBlankLines` + `skipComments` basis both mechanisms use) are compared to
 * the ceiling. At or under it, the override is unneeded: lower it to the
 * ceiling, or delete it if the surrounding default already fits. Generated and
 * pinned paths carry no ceiling and are skipped; a wildcard override is policy,
 * not a path, and is out of scope (see "not covered" in the census).
 *
 * Invoked by:
 *   - `bun run scripts/drift/check-eslint-files-liveness.ts [--table]`
 *   - `bun run quality` (via the Global Drift Check; skip with
 *     `--skip-eslint-files-liveness`)
 *
 * Exit codes: 0 clean, 1 at least one enforcing finding.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Minimatch, braceExpand } from 'minimatch'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { ceilingForPath, isGeneratedPath } from '../../eslint/layout-policy'
import { canaryCensus, runCanaries } from '../lib/drift/canaries'
import { countCodeLines } from '../lib/drift/code-lines'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, listDirSync, toRepoRelative, walkSync } from '../lib/drift/walk'
import type { Canary } from '../lib/drift/canaries'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-eslint-files-liveness'
const TAG = 'eslint-files-liveness'

export const FIX_COMMAND = 'bun run scripts/drift/check-eslint-files-liveness.ts --table'

/**
 * Floors on populations that do NOT shrink when this gate succeeds.
 *
 * The literal-path count is deliberately unfloored: every override this gate
 * retires lowers it, and a floor on a population that shrinks on success fails
 * the day the work is done. The config's MODULES, its wildcard patterns and the
 * linted corpus only shrink if the reader went blind.
 */
const MIN_MODULES = 20
const MIN_PATTERNS = 80
const MIN_LINTED_FILES = 3000
const MIN_GLOBAL_IGNORES = 5

// =============================================================================
// Shapes
// =============================================================================

/** A `max-lines` setting reduced to what the comparison needs. */
export type MaxLines = number | 'off'

/** One flat-config block with a `files:` key, as this check reads it. */
export interface FilesBlock {
  /** `eslint/<module>.config.ts#<index>` — where to go to fix it. */
  readonly source: string
  /** Each entry is one pattern, or an array of patterns that must ALL match. */
  readonly files: readonly (string | readonly string[])[]
  readonly ignores: readonly string[]
  readonly maxLines?: MaxLines
}

/** Everything the pure detector needs. No I/O below this line. */
export interface LivenessInput {
  readonly blocks: readonly FilesBlock[]
  /** Repo-relative paths ESLint would lint: on disk, not globally ignored. */
  readonly linted: readonly string[]
  /** Repo-relative paths on disk, globally ignored or not. */
  readonly onDisk: ReadonlySet<string>
  /** Code lines per literal path named by a `max-lines` block. */
  readonly codeLines: ReadonlyMap<string, number>
  /** The law's ceiling for a path, `undefined` when it carries none. */
  readonly ceilingOf: (path: string) => number | undefined
}

export type LivenessRule =
  | 'exact-path-missing'
  | 'max-lines-override-unneeded'
  | 'block-matches-nothing'
  | 'glob-matches-nothing'

export const ENFORCING_RULES: ReadonlySet<LivenessRule> = new Set<LivenessRule>([
  'exact-path-missing',
  'max-lines-override-unneeded',
  'block-matches-nothing',
])

export interface LivenessFinding {
  readonly rule: LivenessRule
  readonly source: string
  readonly subject: string
  readonly detail: string
}

/** Counts for the census, computed alongside the findings. */
export interface LivenessStats {
  readonly patterns: number
  readonly literals: number
  readonly deadAlternatives: number
  readonly maxLinesLiterals: number
}

// =============================================================================
// Pure core
// =============================================================================

const MAGIC = /[*?[\]]|[@!+]\(/

/** A literal path names one file; anything with glob magic names a set. */
export const isLiteral = (pattern: string): boolean => !MAGIC.test(pattern)

const matchers = new Map<string, Minimatch>()
const matcherFor = (pattern: string): Minimatch => {
  const cached = matchers.get(pattern)
  if (cached !== undefined) return cached
  const created = new Minimatch(pattern.replace(/^\.\//, ''), { dot: true })
  matchers.set(pattern, created)
  return created
}

/** ESLint's own test: does `path` match this `files` entry? */
const entryMatches = (entry: string | readonly string[], path: string): boolean =>
  typeof entry === 'string'
    ? matcherFor(entry).match(path)
    : entry.every((pattern) => matcherFor(pattern).match(path))

const ignoredBy = (ignores: readonly string[], path: string): boolean =>
  ignores.some((pattern) => matcherFor(pattern).match(path))

const anyMatch = (pattern: string, linted: readonly string[], literal: ReadonlySet<string>) =>
  isLiteral(pattern) ? literal.has(pattern) : linted.some((path) => matcherFor(pattern).match(path))

const flatPatterns = (block: FilesBlock): readonly string[] =>
  block.files.flatMap((entry) => (typeof entry === 'string' ? [entry] : entry))

const exceedsCeiling = (setting: MaxLines, ceiling: number): boolean =>
  setting === 'off' || setting > ceiling

export const detectLiveness = (
  input: LivenessInput
): { readonly findings: readonly LivenessFinding[]; readonly stats: LivenessStats } => {
  const findings: LivenessFinding[] = []
  const lintedSet = new Set(input.linted)
  let patterns = 0
  let literals = 0
  let deadAlternatives = 0
  let maxLinesLiterals = 0

  for (const block of input.blocks) {
    // block-matches-nothing — the whole override applies to no linted file.
    const reaches = input.linted.some(
      (path) =>
        block.files.some((entry) => entryMatches(entry, path)) && !ignoredBy(block.ignores, path)
    )
    if (!reaches) {
      findings.push({
        rule: 'block-matches-nothing',
        source: block.source,
        subject: flatPatterns(block).join(', '),
        detail:
          'no linted file matches any `files:` entry of this block, so every rule in it applies ' +
          'to the empty set. Delete the block, or re-point it at the files it was written for.',
      })
    }

    for (const pattern of flatPatterns(block)) {
      patterns += 1
      const alternatives = braceExpand(pattern)
      const literalAlts = alternatives.filter(isLiteral)
      literals += literalAlts.length

      // exact-path-missing — per literal alternative, so a dead member of a
      // brace enumeration cannot hide behind a live sibling.
      for (const path of literalAlts) {
        if (lintedSet.has(path)) continue
        findings.push({
          rule: 'exact-path-missing',
          source: block.source,
          subject: path,
          detail: input.onDisk.has(path)
            ? 'is on disk but globally ignored, so ESLint never lints it and this entry ' +
              'exempts nothing. Delete the entry.'
            : 'names no file. An exact-path override does not follow a split or a `git mv`; ' +
              'delete the entry, or re-point it at where the file went (and re-justify it there).',
        })
      }

      const wildAlts = alternatives.filter((alternative) => !isLiteral(alternative))
      // A dead block already names its patterns; listing them again is noise.
      if (wildAlts.length === 0 || !reaches) continue
      const dead = wildAlts.filter((alt) => !anyMatch(alt, input.linted, lintedSet))
      if (dead.length < wildAlts.length) {
        deadAlternatives += dead.length
        continue
      }
      findings.push({
        rule: 'glob-matches-nothing',
        source: block.source,
        subject: pattern,
        detail:
          'matches no linted file — a guard armed for a file that does not exist yet, or a lie.',
      })
    }

    // max-lines-override-unneeded — literal paths only.
    if (block.maxLines === undefined) continue
    for (const path of flatPatterns(block).flatMap((pattern) => braceExpand(pattern))) {
      if (!isLiteral(path) || !lintedSet.has(path)) continue
      const ceiling = input.ceilingOf(path)
      if (ceiling === undefined || !exceedsCeiling(block.maxLines, ceiling)) continue
      maxLinesLiterals += 1
      const lines = input.codeLines.get(path)
      if (lines === undefined || lines > ceiling) continue
      findings.push({
        rule: 'max-lines-override-unneeded',
        source: block.source,
        subject: path,
        detail:
          `raises \`max-lines\` to ${block.maxLines} but the file is ${lines} code lines, under ` +
          `the layout ceiling of ${ceiling}. Lower the override to ${ceiling}, or delete it if ` +
          'the surrounding default already fits — a relaxation nobody uses reads exactly like ' +
          'one somebody needs.',
      })
    }
  }

  return { findings, stats: { patterns, literals, deadAlternatives, maxLinesLiterals } }
}

export const enforcingFindings = (
  findings: readonly LivenessFinding[]
): readonly LivenessFinding[] => findings.filter((finding) => ENFORCING_RULES.has(finding.rule))

// =============================================================================
// Canaries
// =============================================================================

const LIVE = 'src/live/thing.ts'
const BIG = 'src/live/big.ts'

const baseline = (overrides: Partial<LivenessInput> = {}): LivenessInput => ({
  blocks: [{ source: 'probe#0', files: ['src/live/**/*.ts', LIVE], ignores: [] }],
  linted: [LIVE, BIG],
  onDisk: new Set([LIVE, BIG, 'templates/x.ts']),
  codeLines: new Map([
    [LIVE, 10],
    [BIG, 450],
  ]),
  ceilingOf: () => 400,
  ...overrides,
})

const block = (over: Partial<FilesBlock>): FilesBlock => ({
  source: 'probe#1',
  files: [LIVE],
  ignores: [],
  ...over,
})

export const CANARIES: readonly Canary<LivenessInput>[] = [
  {
    name: 'a clean config',
    input: baseline(),
    expect: 'silent',
    why: 'the detector flags a correct config, so every reading it produces is noise',
  },
  {
    name: 'an exact path naming a file that is gone',
    input: baseline({ blocks: [block({ files: [LIVE, 'src/live/split-away.ts'] })] }),
    expect: 'flag',
    why: 'the exact case this gate exists for — an override outliving the file it names',
  },
  {
    name: 'a dead member of a brace enumeration',
    input: baseline({ blocks: [block({ files: ['src/live/{thing,gone}.ts'] })] }),
    expect: 'flag',
    why: 'brace expansion stopped being applied, so a dead literal hides behind a live sibling',
  },
  {
    name: 'an exact path on disk but globally ignored',
    input: baseline({ blocks: [block({ files: [LIVE, 'templates/x.ts'] })] }),
    expect: 'flag',
    why: 'the corpus stopped excluding global ignores, so a path ESLint never lints reads live',
  },
  {
    name: 'a max-lines raise on a file that fits under the law',
    input: baseline({ blocks: [block({ files: [LIVE], maxLines: 600 })] }),
    expect: 'flag',
    why: 'the reconciliation with CEILINGS no longer runs, so an unused relaxation reads as load',
  },
  {
    name: 'max-lines off on a file that fits under the law',
    input: baseline({ blocks: [block({ files: [LIVE], maxLines: 'off' })] }),
    expect: 'flag',
    why: '`off` must count as above every ceiling, or turning a rule off escapes the check',
  },
  {
    name: 'a load-bearing max-lines raise',
    input: baseline({ blocks: [block({ files: [BIG], maxLines: 500 })] }),
    expect: 'silent',
    why: 'a file still over its ceiling NEEDS the override; flagging it would push a deletion that fails lint',
  },
  {
    name: 'a dead wildcard beside a live entry',
    input: baseline({ blocks: [block({ files: [LIVE, 'src/live/**/*.tsx'] })] }),
    expect: 'silent',
    why: 'a dead wildcard is report-only by design; failing on it would disarm prospective guards',
  },
  {
    name: 'a block no linted file reaches',
    input: baseline({ blocks: [block({ files: ['src/live/**/*.tsx'] })] }),
    expect: 'flag',
    why: 'every rule in the block applies to the empty set; the block-level check stopped enforcing',
  },
]

/** The predicate every canary goes through — the REAL detector. */
export const classify = (input: LivenessInput): boolean =>
  enforcingFindings(detectLiveness(input).findings).length > 0

// =============================================================================
// Report
// =============================================================================

export const formatReport = (
  findings: readonly LivenessFinding[],
  input: LivenessInput,
  table: boolean
): string => {
  const enforcing = enforcingFindings(findings)
  const reportOnly = findings.filter((finding) => !ENFORCING_RULES.has(finding.rule))
  const lines: string[] = []

  if (enforcing.length === 0) {
    lines.push(
      `Every literal ESLint \`files:\` entry is live and every raised \`max-lines\` is load-bearing: ` +
        `${input.blocks.length} block(s) over ${input.linted.length} linted file(s).`
    )
  } else {
    lines.push(`ESLint config has ${enforcing.length} dead or unneeded override entr(ies).`, '')
    for (const finding of enforcing) {
      lines.push(`  ${finding.rule}  ${finding.subject}  (${finding.source})`)
      lines.push(`    ${finding.detail}`)
    }
    lines.push('', '  Fix in the named eslint/ module, then re-run:', `    ${FIX_COMMAND}`)
  }

  if (reportOnly.length > 0) {
    lines.push('', `  REPORT-ONLY — ${reportOnly.length} finding(s), gating nothing:`)
    for (const finding of reportOnly) {
      lines.push(`    ${finding.rule}  ${finding.subject}  (${finding.source})`)
      if (table) lines.push(`      ${finding.detail}`)
    }
  }
  return lines.join('\n')
}

// =============================================================================
// I/O shell
// =============================================================================

interface RawBlock {
  readonly files?: readonly unknown[]
  readonly ignores?: readonly unknown[]
  readonly basePath?: string
  readonly rules?: Readonly<Record<string, unknown>>
  readonly [key: string]: unknown
}

const isGlobalIgnore = (raw: RawBlock): boolean =>
  raw.files === undefined &&
  raw.ignores !== undefined &&
  Object.keys(raw).every((key) => key === 'ignores' || key === 'name')

/** `max-lines` as set by this block, or `undefined` when the block leaves it alone. */
export const readMaxLines = (value: unknown): MaxLines | undefined => {
  if (value === undefined) return undefined
  const [severity, options] = Array.isArray(value) ? value : [value, undefined]
  if (severity === 0 || severity === 'off') return 'off'
  if (typeof options === 'number') return options
  if (typeof options === 'object' && options !== null && 'max' in options) {
    const { max } = options as { readonly max: unknown }
    if (typeof max === 'number') return max
  }
  // ESLint's own default for `max-lines` is 300.
  return 300
}

const strings = (values: readonly unknown[] | undefined, where: string): readonly string[] =>
  (values ?? []).map((value) => {
    if (typeof value !== 'string') {
      throw new TypeError(`${CHECK}: ${where} holds a non-string matcher; extend the reader first.`)
    }
    return value
  })

/** Attribute every block of the root config to the module that declared it. */
export const readBlocks = async (): Promise<{
  readonly blocks: readonly FilesBlock[]
  readonly globalIgnores: readonly string[]
  readonly modules: number
}> => {
  const origin = new Map<unknown, string>()
  const modulePaths = listDirSync({ root: join(REPO_ROOT, 'eslint'), extensions: ['.config.ts'] })
  for (const absolute of modulePaths) {
    const module = (await import(absolute)) as { readonly default?: readonly unknown[] }
    const label = toRepoRelative(absolute)
    for (const [index, raw] of (module.default ?? []).entries()) {
      if (!origin.has(raw)) origin.set(raw, `${label}#${index}`)
    }
  }

  const blocks: FilesBlock[] = []
  const globalIgnores: string[] = []
  // Imported by a COMPUTED path on purpose: a static import would pull every
  // `eslint/` module — including the rule sources `tsconfig.json` deliberately
  // leaves out of the program — into the repository typecheck.
  const root = (await import(join(REPO_ROOT, 'eslint.config.ts'))) as {
    readonly default: readonly RawBlock[]
  }
  for (const [index, raw] of root.default.entries()) {
    const source = origin.get(raw) ?? `eslint.config.ts#${index}`
    if (isGlobalIgnore(raw)) {
      globalIgnores.push(...strings(raw.ignores, source))
      continue
    }
    if (raw.files === undefined) continue
    const prefix = raw.basePath === undefined ? '' : `${raw.basePath.replace(/\/$/, '')}/`
    const files = raw.files.map((entry) =>
      Array.isArray(entry)
        ? strings(entry, source).map((p) => prefix + p)
        : prefix + strings([entry], source)[0]
    )
    blocks.push({
      source,
      files,
      ignores: strings(raw.ignores, source).map((p) => prefix + p),
      maxLines: readMaxLines(raw.rules?.['max-lines']),
    })
  }

  const negated = globalIgnores.filter((pattern) => pattern.startsWith('!'))
  if (negated.length > 0) {
    throw new Error(
      `${CHECK}: negated global ignore(s) ${negated.join(', ')} — the corpus filter does not ` +
        'model re-inclusion. Extend `isGloballyIgnored` before relying on this gate.'
    )
  }
  return { blocks, globalIgnores, modules: modulePaths.length }
}

/** A file is globally ignored when a pattern matches it or any ancestor directory. */
export const isGloballyIgnored = (globalIgnores: readonly string[], path: string): boolean => {
  if (ignoredBy(globalIgnores, path)) return true
  const segments = path.split('/')
  for (let depth = 1; depth < segments.length; depth += 1) {
    const dir = segments.slice(0, depth).join('/')
    if (ignoredBy(globalIgnores, dir) || ignoredBy(globalIgnores, `${dir}/`)) return true
  }
  return false
}

export const runEslintFilesLiveness = async (
  options: {
    readonly table?: boolean
    /** Test seam: extra blocks appended to the real config, for the injection proof. */
    readonly extraBlocks?: readonly FilesBlock[]
  } = {}
): Promise<DriftOutcome> => {
  const read = await readBlocks()
  const { globalIgnores, modules } = read
  const blocks = [...read.blocks, ...(options.extraBlocks ?? [])]
  const onDiskList = walkSync({ root: REPO_ROOT, excludeDirs: ['target'] }).map(toRepoRelative)
  const linted = onDiskList.filter((path) => !isGloballyIgnored(globalIgnores, path))
  const lintedSet = new Set(linted)

  const codeLines = new Map<string, number>()
  for (const block of blocks) {
    if (block.maxLines === undefined) continue
    for (const path of flatPatterns(block).flatMap((pattern) => braceExpand(pattern))) {
      if (!isLiteral(path) || !lintedSet.has(path) || codeLines.has(path)) continue
      codeLines.set(path, countCodeLines(readFileSync(join(REPO_ROOT, path), 'utf8')))
    }
  }

  const input: LivenessInput = {
    blocks,
    linted,
    onDisk: new Set(onDiskList),
    codeLines,
    ceilingOf: (path) =>
      ceilingForPath(path, {
        isGenerated: isGeneratedPath(path),
        isTest: /\.(test|spec)\.[cm]?[jt]sx?$/.test(path),
      }),
  }
  const { findings, stats } = detectLiveness(input)

  assertFloors([
    {
      check: CHECK,
      name: 'eslint/*.config.ts module(s)',
      actual: modules,
      min: MIN_MODULES,
      why: 'The module listing went blind, so every block is attributed to the root and the report names no file to fix.',
    },
    {
      check: CHECK,
      name: '`files:` pattern(s) across the flat config',
      actual: stats.patterns,
      min: MIN_PATTERNS,
      why: 'The config was not read: an import resolving to an empty array reports zero dead patterns.',
    },
    {
      check: CHECK,
      name: 'linted file(s) in the corpus',
      actual: linted.length,
      min: MIN_LINTED_FILES,
      why: 'The walk or the global-ignore filter went blind, which turns every pattern dead — or, with a broken filter, every pattern live.',
    },
    {
      check: CHECK,
      name: 'global ignore pattern(s)',
      actual: globalIgnores.length,
      min: MIN_GLOBAL_IGNORES,
      why: 'The global-ignore block was not recognised, so paths ESLint never lints read as live.',
    },
  ])

  runCanaries(CHECK, CANARIES, classify)

  const count = (rule: LivenessRule): number => findings.filter((f) => f.rule === rule).length
  censusLine(TAG, [
    `${blocks.length} block(s), ${stats.patterns} files pattern(s), ${stats.literals} literal path(s) over ${linted.length} linted file(s)`,
    `${stats.maxLinesLiterals} literal max-lines raise(s) above the law, ${count('max-lines-override-unneeded')} unneeded`,
    `${count('exact-path-missing')} dead literal(s), ${count('block-matches-nothing')} dead block(s) (ENFORCING)`,
    `${count('glob-matches-nothing')} dead wildcard(s) (report-only), ${stats.deadAlternatives} dead extension alternative(s) (counted, never listed)`,
    canaryCensus(CANARIES),
    'not covered: dead `ignores:` entries, wildcard max-lines overrides looser than the law, and rules other than max-lines whose relaxation a file has outgrown',
  ])

  return {
    ok: enforcingFindings(findings).length === 0,
    report: formatReport(findings, input, options.table === true),
  }
}

const main = async (argv: readonly string[]): Promise<number> => {
  const outcome = await runEslintFilesLiveness({ table: argv.includes('--table') })
  if (outcome.ok) {
    console.log(outcome.report)
    return 0
  }
  printStderr(outcome.report)
  return 1
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)))
}
