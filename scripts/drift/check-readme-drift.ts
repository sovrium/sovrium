#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * README Drift Check
 *
 * `README.md` is the public front door: the first thing a stranger reads, and the
 * one document here whose every sentence is a product claim.
 *
 * Each claim with a machine-readable source of truth is held here against that
 * source:
 *
 *   1. template-slug      every `--template <slug>` names a key of
 *                         `src/templates/catalog.json` (`sovrium init` has no aliases).
 *   2. bun-run-script     every `bun run <name>` (and the `bun <a>:<b>` shorthand)
 *                         names a `package.json` script.
 *   3. runtime-version    every `Bun <ver>` / `TypeScript <ver>` is a component-wise
 *                         prefix of the pin (`packageManager`, the `typescript` dependency).
 *   4. suite-count        every count of spec files, end-to-end / `@spec` /
 *                         `@regression` tests, user stories, spec IDs or fixme
 *                         placeholders agrees with `SPEC-PROGRESS.md`. An exact
 *                         figure must be EQUAL; "more than N" / "over N" / "at
 *                         least N" must hold; "about N" / "~N" must be within 10 %.
 *                         A count with NO generated source (unit-test files, test
 *                         cases) is refused outright: nothing could keep it true.
 *   5. licence-wording    no "open source" / "open-source" / "logiciel libre" /
 *                         "code ouvert", with NO exception — the public wording is
 *                         "source-available".
 *   6. licence-terms      no Change Date and no successor licence (Apache): the
 *                         README may name the Business Source License 1.1 and link
 *                         LICENSE.md, but the licence's future terms are a
 *                         legal matter stated in LICENSE.md alone.
 *   7. editor-promise     no promised visual config editor, anywhere; an AI config
 *                         or chat editor only where its sentence does not place it
 *                         on the server, at /_admin, in the browser or over HTTP
 *                         (ADR-092: it is the desktop app's). A NEGATED mention in
 *                         the same sentence passes either kind.
 *   8. security-change-date `SECURITY.md` may say the licence converts on its
 *                         Change Date, but every sentence naming the Change Date
 *                         links LICENSE.md and carries NO year or date: a copied
 *                         date drifts, citing the one source cannot.
 *
 * Why lower bounds are the recommended form for counts: an exact figure fails
 * this gate the day `bun run progress` regenerates `SPEC-PROGRESS.md` after a
 * new spec lands, i.e. it fails on SUCCESS. "More than 12,000 tests" stays true
 * as the suite grows and fails only if it shrinks below the claim — which is
 * exactly when the README has become false.
 *
 * Failure discipline: a source that cannot be read (README, catalog,
 * package.json, a SPEC-PROGRESS metric) is a FAILURE, never a pass.
 *
 * Invoked by:
 *   - `bun run scripts/drift/check-readme-drift.ts` (standalone)
 *   - `bun run scripts/quality/check-drift.ts` (registry; also how CI runs it)
 *   - `bun run quality` (via the Global Drift Check gate)
 *
 * Skip flag: `--skip-readme`
 * Exit code: 0 when every claim holds, 1 otherwise.
 */

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { CATALOG_PATH as TEMPLATE_CATALOG_PATH } from '../lib/template-root'
import type { DriftOutcome } from '../lib/drift-types'

const ROOT = resolve(import.meta.dir, '..', '..')

export const README_PATH = 'README.md'
export const CATALOG_PATH = TEMPLATE_CATALOG_PATH
export const PACKAGE_JSON_PATH = 'package.json'
export const SPEC_PROGRESS_PATH = 'SPEC-PROGRESS.md'
export const SECURITY_PATH = 'SECURITY.md'

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

export type SuiteMetric =
  'specFiles' | 'totalTests' | 'specTests' | 'regressionTests' | 'userStories' | 'specIds' | 'fixme'

export type SuiteMetrics = Readonly<Record<SuiteMetric, number>>

export interface ReadmeInputs {
  readonly readme: string
  readonly templateSlugs: ReadonlySet<string>
  readonly scripts: ReadonlySet<string>
  readonly bunVersion: string
  readonly typescriptVersion: string
  readonly metrics: SuiteMetrics
}

export interface Finding {
  readonly rule:
    | 'template-slug'
    | 'bun-run-script'
    | 'runtime-version'
    | 'suite-count'
    | 'licence-wording'
    | 'licence-terms'
    | 'editor-promise'
    | 'security-change-date'
  /** The file the finding is in; `README.md` when absent. */
  readonly file?: string
  readonly line: number
  readonly message: string
}

// -----------------------------------------------------------------------------
// Source readers (pure)
// -----------------------------------------------------------------------------

type Read<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string }

const ok = <T>(value: T): Read<T> => ({ ok: true, value })
const fail = <T>(reason: string): Read<T> => ({ ok: false, reason })

export const readTemplateSlugs = (catalogJson: string): Read<ReadonlySet<string>> => {
  try {
    const parsed: unknown = JSON.parse(catalogJson)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return fail(`${CATALOG_PATH} is not a JSON object keyed by slug`)
    }
    const slugs = Object.keys(parsed)
    return slugs.length === 0 ? fail(`${CATALOG_PATH} lists no template`) : ok(new Set(slugs))
  } catch (error) {
    return fail(`${CATALOG_PATH} does not parse: ${String(error)}`)
  }
}

export interface PackagePins {
  readonly scripts: ReadonlySet<string>
  readonly bunVersion: string
  readonly typescriptVersion: string
}

export const readPackagePins = (packageJson: string): Read<PackagePins> => {
  try {
    const pkg = JSON.parse(packageJson) as {
      readonly packageManager?: unknown
      readonly scripts?: Record<string, unknown>
      readonly dependencies?: Record<string, unknown>
      readonly devDependencies?: Record<string, unknown>
    }
    const bun =
      typeof pkg.packageManager === 'string'
        ? /^bun@(\d+\.\d+\.\d+)/.exec(pkg.packageManager)
        : null
    if (!bun?.[1]) return fail('package.json has no `packageManager: "bun@X.Y.Z"`')
    // `typescript` is a runtime DEPENDENCY here (the binary embeds its lib files);
    // fall back to devDependencies so a move between the two does not blind the check.
    const tsRange = pkg.dependencies?.['typescript'] ?? pkg.devDependencies?.['typescript']
    const ts = typeof tsRange === 'string' ? /(\d+\.\d+\.\d+)/.exec(tsRange) : null
    if (!ts?.[1]) return fail('package.json has no readable `typescript` dependency')
    const scripts = Object.keys(pkg.scripts ?? {})
    if (scripts.length === 0) return fail('package.json declares no scripts')
    return ok({ scripts: new Set(scripts), bunVersion: bun[1], typescriptVersion: ts[1] })
  } catch (error) {
    return fail(`package.json does not parse: ${String(error)}`)
  }
}

/** The `SPEC-PROGRESS.md` table row label for each metric (bold markers stripped). */
const METRIC_ROWS: Readonly<Record<SuiteMetric, string>> = {
  specFiles: 'Total Files',
  totalTests: 'Total Tests',
  specTests: '@spec Tests',
  regressionTests: '@regression Tests',
  userStories: 'Total User Stories',
  specIds: 'Total Spec IDs',
  fixme: 'Fixme',
}

const tableCells = (line: string): readonly string[] =>
  line
    .split('|')
    .slice(1, -1)
    .map((cell) => cell.replace(/\*\*/g, '').trim())

export const readSuiteMetrics = (specProgress: string): Read<SuiteMetrics> => {
  const rows = specProgress
    .split('\n')
    .filter((line) => line.trim().startsWith('|'))
    .map(tableCells)
  const found = Object.entries(METRIC_ROWS).map(([metric, label]) => {
    // `⏸️ Fixme` carries an emoji prefix, so match the label as the cell's END.
    const row = rows.find((cells) => cells[0] !== undefined && cells[0].endsWith(label))
    const value = row?.[1] !== undefined ? Number(row[1].replace(/,/g, '')) : Number.NaN
    return { metric, label, value }
  })
  const missing = found.filter((f) => !Number.isInteger(f.value))
  if (missing.length > 0) {
    return fail(
      `SPEC-PROGRESS.md has no readable row for: ${missing.map((m) => `"${m.label}"`).join(', ')}`
    )
  }
  return ok(Object.fromEntries(found.map((f) => [f.metric, f.value])) as SuiteMetrics)
}

// -----------------------------------------------------------------------------
// Claim detectors (pure)
// -----------------------------------------------------------------------------

const lineOf = (text: string, index: number): number => text.slice(0, index).split('\n').length

const allMatches = (text: string, pattern: RegExp): readonly RegExpExecArray[] => [
  ...text.matchAll(
    new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`)
  ),
]

export const detectTemplateSlugs = (
  readme: string,
  slugs: ReadonlySet<string>
): readonly Finding[] =>
  allMatches(readme, /--template[ =]+([a-z0-9][a-z0-9-]*)/)
    .filter((m) => m[1] !== undefined && !slugs.has(m[1]))
    .map((m) => ({
      rule: 'template-slug',
      line: lineOf(readme, m.index),
      message: `\`--template ${m[1]}\` names no template in ${CATALOG_PATH} (available: ${[...slugs].sort().join(', ')})`,
    }))

export const detectScripts = (readme: string, scripts: ReadonlySet<string>): readonly Finding[] => {
  const viaRun = allMatches(readme, /\bbun run ([a-z][\w:./-]*)/)
    // `bun run src/cli/index.ts` / `bun run scripts/x.ts` run a FILE, not a script.
    .filter((m) => m[1] !== undefined && !m[1].includes('/') && !/\.(ts|tsx|js|mjs)$/.test(m[1]))
  const shorthand = allMatches(readme, /\bbun ([a-z][\w-]*:[\w:-]+)/)
  return [...viaRun, ...shorthand]
    .filter((m) => m[1] !== undefined && !scripts.has(m[1].replace(/[.:]+$/, '')))
    .map((m) => ({
      rule: 'bun-run-script',
      line: lineOf(readme, m.index),
      message: `\`${m[0]}\` names no script in ${PACKAGE_JSON_PATH}`,
    }))
}

/** True when `claimed` (e.g. `1.4`) is a component-wise prefix of `pinned` (`1.4.2`). */
export const isVersionPrefix = (claimed: string, pinned: string): boolean => {
  const c = claimed.split('.')
  const p = pinned.split('.')
  return c.length <= p.length && c.every((part, i) => part === p[i])
}

export const detectRuntimeVersions = (
  readme: string,
  bunVersion: string,
  typescriptVersion: string
): readonly Finding[] => {
  const probes = [
    {
      name: 'Bun',
      pattern: /\bBun[\s_-]v?(\d+(?:\.\d+){1,2})/,
      pinned: bunVersion,
      source: 'packageManager',
    },
    {
      name: 'TypeScript',
      pattern: /\bTypeScript[\s_-]v?(\d+(?:\.\d+){1,2})/,
      pinned: typescriptVersion,
      source: 'dependencies.typescript',
    },
  ] as const
  return probes.flatMap((probe) =>
    allMatches(readme, probe.pattern)
      .filter((m) => m[1] !== undefined && !isVersionPrefix(m[1], probe.pinned))
      .map((m) => ({
        rule: 'runtime-version' as const,
        line: lineOf(readme, m.index),
        message: `${probe.name} ${m[1]} does not match the pinned ${probe.pinned} (${PACKAGE_JSON_PATH} ${probe.source})`,
      }))
  )
}

/** README noun phrase → the metric that sources it, or `null` for an unsourced count. */
const COUNT_NOUNS: readonly { readonly pattern: string; readonly metric: SuiteMetric | null }[] = [
  { pattern: '(?:Playwright\\s+)?spec\\s+files?', metric: 'specFiles' },
  { pattern: '(?:end-to-end|E2E)\\s+tests?', metric: 'totalTests' },
  { pattern: '`?@spec`?\\s+tests?', metric: 'specTests' },
  { pattern: '`?@regression`?\\s+tests?', metric: 'regressionTests' },
  { pattern: 'user\\s+stories', metric: 'userStories' },
  { pattern: 'spec\\s+IDs?', metric: 'specIds' },
  { pattern: '(?:tracked\\s+)?(?:`?test\\.fixme\\(\\)`?\\s+)?placeholders?', metric: 'fixme' },
  { pattern: 'unit[\\s-]+test(?:\\s+files?|s)?', metric: null },
  { pattern: 'test\\s+cases?', metric: null },
]

type Qualifier = 'exact' | 'floor-strict' | 'floor' | 'approx'

const qualifierOf = (raw: string | undefined): Qualifier => {
  const q = (raw ?? '').trim().toLowerCase()
  if (q === 'more than' || q === 'over') return 'floor-strict'
  if (q === 'at least') return 'floor'
  if (q === 'about' || q === 'around' || q === 'roughly' || q === 'approximately' || q === '~') {
    return 'approx'
  }
  return 'exact'
}

const parseCount = (raw: string): number => {
  const k = /k$/i.test(raw)
  const n = Number(raw.replace(/[,k]/gi, ''))
  return k ? Math.round(n * 1000) : n
}

export const claimHolds = (qualifier: Qualifier, claimed: number, actual: number): boolean => {
  switch (qualifier) {
    case 'exact':
      return claimed === actual
    case 'floor-strict':
      return actual > claimed
    case 'floor':
      return actual >= claimed
    case 'approx':
      return Math.abs(actual - claimed) <= actual * 0.1
  }
}

const QUALIFIER = '(more than|over|at least|about|around|roughly|approximately|~)?\\s*'
const NUMBER = '(\\d[\\d,]*(?:\\.\\d+)?k?)'

export const detectSuiteCounts = (readme: string, metrics: SuiteMetrics): readonly Finding[] => {
  // Prose form: "more than 1,000 spec files".
  const prose = COUNT_NOUNS.flatMap(({ pattern, metric }) =>
    allMatches(readme, new RegExp(`${QUALIFIER}${NUMBER}\\s+${pattern}\\b`, 'gi')).map((m) => ({
      metric,
      qualifier: qualifierOf(m[1]),
      claimed: parseCount(m[2] ?? ''),
      text: m[0].trim(),
      index: m.index,
    }))
  )
  // Table form: "| Spec files | 908 |".
  const table = readme.split('\n').flatMap((line, i) => {
    if (!line.trim().startsWith('|')) return []
    const cells = tableCells(line)
    const label = cells[0] ?? ''
    const value = /^\s*(more than|over|at least|about|~)?\s*(\d[\d,]*k?)\b/i.exec(cells[1] ?? '')
    const noun = COUNT_NOUNS.find(({ pattern }) => new RegExp(`^${pattern}$`, 'i').test(label))
    if (!noun || !value?.[2]) return []
    const index = readme.split('\n').slice(0, i).join('\n').length + (i > 0 ? 1 : 0)
    return [
      {
        metric: noun.metric,
        qualifier: qualifierOf(value[1]),
        claimed: parseCount(value[2]),
        text: `${label} | ${cells[1] ?? ''}`,
        index,
      },
    ]
  })
  return [...prose, ...table].flatMap((claim): readonly Finding[] => {
    const line = lineOf(readme, claim.index)
    if (claim.metric === null) {
      return [
        {
          rule: 'suite-count',
          line,
          message: `"${claim.text}" — no generated source carries this count, so nothing can keep it true; drop it`,
        },
      ]
    }
    const actual = metrics[claim.metric]
    if (claimHolds(claim.qualifier, claim.claimed, actual)) return []
    return [
      {
        rule: 'suite-count',
        line,
        message: `"${claim.text}" — ${SPEC_PROGRESS_PATH} says ${actual} (${METRIC_ROWS[claim.metric]}); prefer a lower bound ("more than N") that stays true as the suite grows`,
      },
    ]
  })
}

/** Sentence boundary search for hard-wrapped Markdown: one newline is NOT a boundary. */
const sentenceStart = (text: string, index: number): number => {
  const boundaries = [...text.slice(0, index).matchAll(/[.!?](?=\s)|\n\s*\n/g)]
  const last = boundaries.at(-1)
  return last ? last.index + last[0].length : 0
}

export const detectLicenceWording = (readme: string): readonly Finding[] =>
  allMatches(readme, /open[\s-]source|logiciel[\s-]+libre|code[\s-]+ouvert/i).map((m) => ({
    rule: 'licence-wording',
    line: lineOf(readme, m.index),
    message: `"${m[0]}" — Sovrium is under the Business Source License 1.1; the public wording is "source-available", with no exception`,
  }))

export const detectLicenceTerms = (readme: string): readonly Finding[] =>
  allMatches(readme, /change[\s-]+date|\bapache\b/i).map((m) => ({
    rule: 'licence-terms',
    line: lineOf(readme, m.index),
    message: `"${m[0]}" — the README names the licence and links LICENSE.md; the Change Date and the licence that follows it are stated in LICENSE.md only`,
  }))

/** The sentence around `index`, for hard-wrapped Markdown. */
const sentenceAt = (text: string, index: number): string => {
  const start = sentenceStart(text, index)
  const end = /[.!?](?=\s)|\n\s*\n/.exec(text.slice(index))
  return text.slice(start, end === null ? text.length : index + end.index + 1)
}

export const detectSecurityChangeDate = (security: string): readonly Finding[] =>
  allMatches(security, /change[\s-]+date/i).flatMap((m) => {
    const sentence = sentenceAt(security, m.index)
    const problems = [
      ...(/\b(?:19|20)\d{2}\b/.test(sentence) ? ['states a year or date'] : []),
      ...(sentence.includes('LICENSE.md') ? [] : ['does not link LICENSE.md']),
    ]
    return problems.length === 0
      ? []
      : [
          {
            rule: 'security-change-date' as const,
            file: SECURITY_PATH,
            line: lineOf(security, m.index),
            message: `the Change Date sentence ${problems.join(' and ')} — cite "the Change Date stated in [LICENSE.md](LICENSE.md)" and copy no date`,
          },
        ]
  })

/** "never ships a visual or AI config editor" is the opposite of a promise. */
const NEGATION = /\b(?:never|no|not|without)\b/i

/**
 * A visual config editor, or an AI config / chat editor. `visual/AI config editor`
 * is one mention and counts as visual.
 */
const EDITOR_MENTION =
  /\b(?:visual|AI)(?:\s*(?:\/|or|and)\s*(?:visual|AI))?\s+(?:(?:config(?:uration)?|chat)\s+){1,2}editor/gi

/**
 * Where an AI editor may NOT live (ADR-092 D1): the self-hosted server, its
 * operator console at `/_admin`, a browser page an instance serves, or anything
 * over HTTP. The desktop app is where it lives, so a sentence placing it there
 * passes.
 */
const SERVER_PLACE =
  /\/_admin|\b(?:admin\s+)?console\b|\bserver\b|\bover\s+HTTP\b|\bin\s+(?:the|your)\s+browser\b|\bself-hosted\s+(?:instance|server|binary|app)\b/i

/**
 * ADR-092: a VISUAL config editor is promised nowhere, whatever the sentence
 * says around it. An AI config or chat editor is the desktop app's, so it fails
 * only where the same sentence places it on the self-hosted server, at
 * `/_admin`, in the browser or over HTTP. A negation earlier in the same
 * sentence passes either kind ("no AI config editor outside the desktop app");
 * a negation in an earlier sentence launders nothing.
 */
export const detectEditorPromise = (readme: string): readonly Finding[] =>
  allMatches(readme, EDITOR_MENTION).flatMap((m) => {
    const start = sentenceStart(readme, m.index)
    if (NEGATION.test(readme.slice(start, m.index))) return []
    const visual = /visual/i.test(m[0])
    if (!visual && !SERVER_PLACE.test(sentenceAt(readme, m.index))) return []
    return [
      {
        rule: 'editor-promise' as const,
        line: lineOf(readme, m.index),
        message: visual
          ? `"${m[0]}" — there is no visual config editor anywhere (ADR-092); the AI chat editor is the desktop app's`
          : `"${m[0]}" placed on the server, at /_admin, in the browser or over HTTP — the AI chat editor exists only in the desktop app, and nothing edits config over HTTP (ADR-092, ADR-041)`,
      },
    ]
  })

// -----------------------------------------------------------------------------
// Evaluation
// -----------------------------------------------------------------------------

export const evaluateReadme = (inputs: ReadmeInputs): readonly Finding[] =>
  [
    ...detectTemplateSlugs(inputs.readme, inputs.templateSlugs),
    ...detectScripts(inputs.readme, inputs.scripts),
    ...detectRuntimeVersions(inputs.readme, inputs.bunVersion, inputs.typescriptVersion),
    ...detectSuiteCounts(inputs.readme, inputs.metrics),
    ...detectLicenceWording(inputs.readme),
    ...detectLicenceTerms(inputs.readme),
    ...detectEditorPromise(inputs.readme),
  ].sort((a, b) => a.line - b.line)

export const formatOutcome = (findings: readonly Finding[]): DriftOutcome =>
  findings.length === 0
    ? {
        ok: true,
        report:
          'README drift check passed: every claim in README.md (and the Change Date sentence in SECURITY.md) matches its source',
      }
    : {
        ok: false,
        report: [
          `README drift: ${findings.length} claim(s) in ${README_PATH} or ${SECURITY_PATH} disagree with their source.`,
          '',
          ...findings.map((f) => `  ${f.file ?? README_PATH}:${f.line}  [${f.rule}] ${f.message}`),
          '',
          '  Fix the README, never the source: the catalog, package.json and SPEC-PROGRESS.md',
          '  are the truth. Contract: docs/architecture/quality-gates.md ("README Drift").',
        ].join('\n'),
      }

// -----------------------------------------------------------------------------
// Filesystem shell
// -----------------------------------------------------------------------------

const readFile = (root: string, relPath: string): Read<string> => {
  const full = resolve(root, relPath)
  return existsSync(full) ? ok(readFileSync(full, 'utf-8')) : fail(`${relPath} not found`)
}

export const runReadmeDrift = (root: string = ROOT): DriftOutcome => {
  const readme = readFile(root, README_PATH)
  const catalog = readFile(root, CATALOG_PATH)
  const pkg = readFile(root, PACKAGE_JSON_PATH)
  const progress = readFile(root, SPEC_PROGRESS_PATH)
  const security = readFile(root, SECURITY_PATH)
  const slugs = catalog.ok ? readTemplateSlugs(catalog.value) : catalog
  const pins = pkg.ok ? readPackagePins(pkg.value) : pkg
  const metrics = progress.ok ? readSuiteMetrics(progress.value) : progress

  const unreadable = [readme, slugs, pins, metrics, security].flatMap((r) =>
    r.ok ? [] : [r.reason]
  )
  if (!readme.ok || !slugs.ok || !pins.ok || !metrics.ok || !security.ok) {
    return {
      ok: false,
      report: [
        'README drift: a source could not be read — the check cannot vouch for claims it never compared.',
        ...unreadable.map((reason) => `  [unreadable] ${reason}`),
      ].join('\n'),
    }
  }

  return formatOutcome([
    ...evaluateReadme({
      readme: readme.value,
      templateSlugs: slugs.value,
      scripts: pins.value.scripts,
      bunVersion: pins.value.bunVersion,
      typescriptVersion: pins.value.typescriptVersion,
      metrics: metrics.value,
    }),
    ...detectSecurityChangeDate(security.value),
  ])
}

const main = (): number => {
  const outcome = runReadmeDrift()
  if (outcome.ok) {
    console.log(outcome.report)
    return 0
  }
  printStderr(outcome.report)
  return 1
}

if (import.meta.main) {
  process.exit(main())
}
