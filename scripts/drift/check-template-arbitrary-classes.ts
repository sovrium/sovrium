#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Template Arbitrary-Class Drift — no arbitrary Tailwind VARIANT in the shipped
 * templates.
 *
 * A template is the first config a stranger copies, so a class list that styles
 * the engine's markup through a bracketed selector — `[&_li]:px-3`,
 * `md:[&_[data-column=Won]]:w-24`, `data-[state=open]:bg-x` — teaches the one
 * thing that breaks silently the day the engine changes its markup. The layout
 * and part props (`classes`, `columnWidths`, `itemLayout`, …) are what make the
 * rule satisfiable; this gate is what keeps it true.
 *
 * ## The rule
 *
 * Each line of every `*.yaml` / `*.yml` / `*.ts` file under the root is split on
 * whitespace, quotes and backticks. A token is REFUSED when its VARIANT part —
 * everything before its last `:` outside brackets and parentheses — contains a
 * `[`. An arbitrary VALUE in the utility itself (`text-[13px]`,
 * `grid-cols-[minmax(0,1fr)_340px]`, `md:max-w-[653px]`) names no markup and is
 * allowed. {@link variantPart} is the same algorithm as the helper in
 * `specs/cli/template-arbitrary-variants.spec.ts`, so the spec and the gate
 * cannot disagree on what a variant is.
 *
 * The rule binds the SHIPPED templates only. An author's own app keeps every
 * arbitrary variant Tailwind accepts; `sovrium validate` never applies it.
 *
 * ## Enforcing everywhere
 *
 * The standalone CLI and the registered check inside the Global Drift Check
 * both ENFORCE: any offender exits 1. The templates were migrated onto the
 * layout and part props and hold at zero.
 * `--skip-template-classes` skips it entirely either way.
 *
 * Usage:
 *   bun run scripts/drift/check-template-arbitrary-classes.ts                # scan src/templates/
 *   bun run scripts/drift/check-template-arbitrary-classes.ts --root <dir>   # scan another tree
 *
 * Exit codes: 0 no offender, 1 any offender, 2 a malformed `--root`.
 */

import { readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import { templatesRootAbsolute } from '../lib/template-root'
import type { DriftOutcome } from '../lib/drift-types'

/** The tree the gate reads when no `--root` is given. */
export const DEFAULT_ROOT = templatesRootAbsolute()

const CONFIG_EXTENSIONS = ['.yaml', '.yml', '.ts'] as const

/** The token separator — identical to the spec's. */
const TOKEN_SEPARATOR = /[\s"'`]+/

/**
 * Below this many config files under `src/templates/`, the walk lost the tree. A
 * custom `--root` (a one-file fixture) floors at one: an empty corpus is a
 * broken instrument, never a clean one.
 */
const MIN_TEMPLATE_FILES = 50

// =============================================================================
// Classifier
// =============================================================================

/** The variant part of a class token: everything before its last `:` outside brackets. */
export const variantPart = (token: string): string => {
  let depth = 0
  let lastColon = -1
  for (const [index, char] of [...token].entries()) {
    if (char === '[' || char === '(') depth += 1
    else if (char === ']' || char === ')') depth -= 1
    else if (char === ':' && depth === 0) lastColon = index
  }
  return lastColon === -1 ? '' : token.slice(0, lastColon)
}

/** True when the token carries an arbitrary variant — a `[` in its variant part. */
export const isArbitraryVariant = (token: string): boolean => variantPart(token).includes('[')

/** The offending tokens of one line, in order. */
export const offendingTokens = (line: string): readonly string[] =>
  line.split(TOKEN_SEPARATOR).filter(isArbitraryVariant)

const CANARIES: readonly Canary<string>[] = [
  {
    name: 'descendant selector',
    input: '[&_li]:px-3',
    expect: 'flag',
    why: 'the classifier no longer sees a bracketed variant, so every template offender reads as clean.',
  },
  {
    name: 'nested bracket behind a responsive variant',
    input: 'md:[&_[data-column=Won]]:w-24',
    expect: 'flag',
    why: 'the depth count no longer finds the last top-level colon, so stacked variants slip through.',
  },
  {
    name: 'data-attribute variant',
    input: 'data-[state=open]:bg-muted',
    expect: 'flag',
    why: 'a named variant with a bracketed argument is markup-keyed and must be refused.',
  },
  {
    name: 'arbitrary value with a colon inside its brackets',
    input: 'grid-cols-[minmax(0,1fr)_340px]',
    expect: 'silent',
    why: 'an arbitrary VALUE is now refused, so the gate fails every template for a legal class.',
  },
  {
    name: 'arbitrary value behind a plain responsive variant',
    input: 'md:max-w-[653px]',
    expect: 'silent',
    why: 'the bracket in the utility is being read as part of the variant.',
  },
  {
    name: 'url value carrying a colon',
    input: 'bg-[url(https://example.com/a.png)]',
    expect: 'silent',
    why: 'a colon inside parentheses is being taken as the variant separator.',
  },
]

// =============================================================================
// Scan
// =============================================================================

export interface Offender {
  /** Path relative to the scanned root, `/`-separated. */
  readonly path: string
  /** 1-based line number. */
  readonly line: number
  readonly token: string
}

/** Every offender in one file's text. */
export const scanText = (path: string, text: string): readonly Offender[] =>
  text
    .split('\n')
    .flatMap((line, index) =>
      offendingTokens(line).map((token) => ({ path, line: index + 1, token }))
    )

/** Every config file under `root`, absolute and sorted (node_modules and dot-directories skipped). */
export const configFiles = (root: string): readonly string[] =>
  walkSync({ root, extensions: CONFIG_EXTENSIONS })

const toPosix = (path: string): string => path.split('\\').join('/')

/** The root as a reader should see it: repo-relative inside the checkout, absolute outside it. */
const displayRoot = (root: string): string => {
  const fromRepo = toPosix(relative(REPO_ROOT, root))
  return fromRepo === '' || fromRepo.startsWith('..') ? root : fromRepo
}

/** Every offender under `root`, plus how many files were read. */
export const scanTree = (
  root: string
): { readonly offenders: readonly Offender[]; readonly filesRead: number } => {
  const files = configFiles(root)
  const offenders = files.flatMap((file) =>
    scanText(toPosix(relative(root, file)), readFileSync(file, 'utf8'))
  )
  return { offenders, filesRead: files.length }
}

/** `<path>:<line> <token>` — the shape the spec reads. */
export const formatOffender = (offender: Offender): string =>
  `${offender.path}:${offender.line} ${offender.token}`

/** Offender count per top-level directory of the root (one template each under `src/templates/`). */
export const countByTopLevel = (offenders: readonly Offender[]): ReadonlyMap<string, number> =>
  offenders.reduce((counts, { path }) => {
    const top = path.split('/')[0] ?? path
    return new Map([...counts, [top, (counts.get(top) ?? 0) + 1]])
  }, new Map<string, number>())

// =============================================================================
// Outcome
// =============================================================================

export interface TemplateClassesOptions {
  /** The tree to read. Defaults to `src/templates/`. */
  readonly root?: string
  /**
   * When false, offenders are counted and the outcome still passes
   * (report-only). Defaults to true: the standalone CLI always enforces.
   */
  readonly enforce?: boolean
}

export interface TemplateClassesOutcome extends DriftOutcome {
  readonly offenders: readonly Offender[]
}

const formatReport = (root: string, offenders: readonly Offender[]): string => {
  const byTop = [...countByTopLevel(offenders)]
    .sort((a, b) => b[1] - a[1])
    .map(([top, count]) => `  ${top}: ${count}`)
  return [
    `${offenders.length} arbitrary variant(s) in ${displayRoot(root)} — a template class list may not style the engine's markup through a bracketed selector.`,
    '',
    ...offenders.map((offender) => `  ${formatOffender(offender)}`),
    '',
    'Per directory:',
    ...byTop,
    '',
    'Replace each with the layout or part prop that names the same intent (`classes`,',
    '`columnWidths`, `itemLayout`, …). An arbitrary VALUE such as `text-[13px]` is allowed.',
    'Re-check with: bun run scripts/drift/check-template-arbitrary-classes.ts',
  ].join('\n')
}

/** Scan the root and decide. Throws (never reports) on a dead canary or an empty corpus. */
export const runTemplateArbitraryClasses = (
  options: TemplateClassesOptions = {}
): TemplateClassesOutcome => {
  const root = resolve(options.root ?? DEFAULT_ROOT)
  const enforce = options.enforce ?? true
  const isDefaultRoot = root === resolve(DEFAULT_ROOT)

  runCanaries('check-template-arbitrary-classes', CANARIES, isArbitraryVariant)

  const { offenders, filesRead } = scanTree(root)
  assertFloor({
    check: 'check-template-arbitrary-classes',
    name: `config file(s) under ${displayRoot(root)}`,
    actual: filesRead,
    min: isDefaultRoot ? MIN_TEMPLATE_FILES : 1,
    why: 'the walk lost the tree, and an empty corpus has no class lists to read.',
  })

  censusLine('template-classes', [
    `read ${filesRead} .yaml/.yml/.ts file(s)`,
    `${offenders.length} arbitrary variant(s)`,
    enforce ? 'enforcing' : 'report-only',
    canaryCensus(CANARIES),
    'not covered: class lists built at runtime, and dot-directories',
  ])

  const ok = offenders.length === 0 || !enforce
  return { ok, offenders, report: ok ? '' : formatReport(root, offenders) }
}

/** The value of `--root <dir>`, or undefined. */
export const parseRootArg = (argv: readonly string[]): string | undefined => {
  const index = argv.indexOf('--root')
  if (index === -1) return undefined
  const value = argv[index + 1]
  if (value === undefined || value.startsWith('--')) {
    throw new Error('--root needs a directory: --root <dir>')
  }
  return value
}

const main = (argv: readonly string[]): number => {
  const root = (() => {
    try {
      return { value: parseRootArg(argv) }
    } catch (error) {
      printStderr(`Error: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    }
  })()
  if (root === undefined) return 2
  const outcome = runTemplateArbitraryClasses({
    ...(root.value === undefined ? {} : { root: root.value }),
  })
  if (outcome.report !== '') printStderr(outcome.report)
  console.log(`Arbitrary variants in template class lists: ${outcome.offenders.length}`)
  return outcome.ok ? 0 : 1
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)))
}
