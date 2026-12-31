/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * CSS Attribution Census (REPORT-ONLY)
 *
 * `scripts/build/generate-css-assets.ts` splits the Tailwind candidate scan
 * into CORE, CONSOLE and per-type-signature groups so each app compiles only
 * the classes its declared component types need; this check prints what that
 * split is WORTH on every run — the CORE share of the kept set, and the
 * default-design stylesheet an app of each shape would be served:
 *
 *   full        — every built-in candidate
 *   CORE        — a page declaring no component type at all
 *   text-only   — `h1`, `text`, `container`
 *   hello-world — the `src/templates/hello-world` starter
 *   crm         — the `src/templates/crm` demo, a full data template with forms
 *
 * A template is sized with the RUNTIME's candidate resolution
 * (`resolveNativeFreeCandidates`): its component types and the page features
 * its config switches on (`page:forms` and the `form:*` parts its forms draw
 * for a `forms` block), and the whole built-in set when the walker cannot read
 * its types; the classes the template authors itself are left out, as the
 * other shapes leave them.
 *
 * REPORT-ONLY, by design: a share is a measurement, not a verdict, and no
 * ceiling for it is decided. What the check DOES fail on is a measurement that
 * cannot be right — a CORE set larger than the full one, a template whose
 * config declares no type, a group count under the generator's own floor —
 * because a census that prints a wrong number is worse than none; those THROW,
 * and the orchestrator reports the throw.
 *
 * It reads the COMMITTED generated file, never a fresh attribution: the
 * question is what the binary built from this tree would serve, and
 * `Generated Assets Drift` already holds that file byte-equal to its generator.
 *
 * Usage:
 *   bun run scripts/drift/check-css-attribution-census.ts
 *   bun run scripts/quality/check-drift.ts --skip-css-attribution
 */

import { join } from 'node:path'
import {
  BUILTIN_CSS_CANDIDATES,
  COMPONENT_CSS_GROUPS,
  CONSOLE_CSS_CANDIDATES,
  CORE_CSS_CANDIDATES,
  CSS_ATTRIBUTED_TYPES,
} from '@/infrastructure/css/generated-css-assets.generated'
import { resolveNativeFreeCandidates } from '@/infrastructure/css/native-free-compiler'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  candidatesForTypes,
  compileCandidates,
  declaredTypesOf,
  loadTemplateApps,
  REPO_ROOT,
  sourceCssFor,
} from '../lib/css-attribution'
import { TEMPLATES_ROOT } from '../lib/template-root'
import type { DriftOutcome } from '../lib/drift-types'

/** The two shipped templates whose stylesheet the census sizes. */
export const MEASURED_TEMPLATES: readonly string[] = ['hello-world', 'crm']

/** The smallest realistic app: a heading, a paragraph, a container. */
export const TEXT_ONLY_TYPES: readonly string[] = ['h1', 'text', 'container']

/** Mirrors the generator's group floor; a committed file under it is a stale or broken generation. */
const MIN_GROUPS = 60

export interface StylesheetSize {
  readonly label: string
  readonly types: readonly string[]
  readonly candidates: number
  readonly bytes: number
}

export interface Census {
  readonly builtin: number
  readonly core: number
  readonly consoleOnly: number
  readonly groups: number
  readonly sizes: readonly StylesheetSize[]
}

export class CensusError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CensusError'
  }
}
const fail = (message: string): never => {
  throw new CensusError(message)
}

const percentSmaller = (bytes: number, full: number): string =>
  `−${Math.round(100 - (100 * bytes) / full)}%`

const thousands = (n: number): string => n.toLocaleString('en-US')

/**
 * The checks a census must pass before its numbers are printed. Pure, so the
 * unit test can prove each one fires on a fixture; a measurement that fails
 * one is a defect in the generated file or in this check, never a finding
 * about the tree.
 */
export const assertCensusSane = (census: Census): void => {
  if (census.groups < MIN_GROUPS) {
    fail(
      `${census.groups} component groups in the generated file, under the generator's floor of ${MIN_GROUPS}`
    )
  }
  if (census.core === 0 || census.core >= census.builtin) {
    fail(`CORE holds ${census.core} of ${census.builtin} candidates — the split is empty or total`)
  }
  const full = census.sizes.find((size) => size.label === 'full')
  const core = census.sizes.find((size) => size.label === 'CORE')
  if (full === undefined || core === undefined) return fail('census lacks the full or CORE size')
  for (const size of census.sizes) {
    if (size.label !== 'full' && size.label !== 'CORE' && size.types.length === 0) {
      fail(
        `${size.label} declares no component type the generated map knows — the config reader found nothing`
      )
    }
    if (size.bytes > full.bytes) {
      fail(
        `${size.label} compiles to ${size.bytes} bytes, more than the full set (${full.bytes}) — a group is not a subset of the union`
      )
    }
    if (size.bytes < core.bytes) {
      fail(
        `${size.label} compiles to ${size.bytes} bytes, less than CORE (${core.bytes}) — CORE was not included`
      )
    }
  }
}

/** One line a reader can take a number off. */
export const formatCensus = (census: Census): string => {
  const full = census.sizes.find((size) => size.label === 'full')?.bytes ?? 0
  const sizes = census.sizes
    .map((size) =>
      size.label === 'full'
        ? `full ${thousands(size.bytes)} B`
        : `${size.label} ${thousands(size.bytes)} B (${percentSmaller(size.bytes, full)})`
    )
    .join(' · ')
  return (
    `CORE ${thousands(census.core)} of ${thousands(census.builtin)} kept candidates ` +
    `(${Math.round((100 * census.core) / census.builtin)}%), ${thousands(census.consoleOnly)} console-only, ` +
    `${census.groups} type groups; default-design stylesheet: ${sizes}`
  )
}

const measure = async (): Promise<Census> => {
  const source = await sourceCssFor(undefined)
  const attribution = { core: CORE_CSS_CANDIDATES, groups: COMPONENT_CSS_GROUPS }
  // Filter on the registry keys the map knows, not on the group types: a type
  // whose classes are all in CORE (`code`, reached by markdown pages) is
  // declared and styled, and the shape should say so.
  const known = new Set(CSS_ATTRIBUTED_TYPES)
  const builtin = new Set(BUILTIN_CSS_CANDIDATES)
  const templates = await loadTemplateApps()
  const shapes: readonly {
    readonly label: string
    readonly types: readonly string[]
    readonly candidates: readonly string[]
  }[] = [
    { label: 'CORE', types: [] as readonly string[] },
    { label: 'text-only', types: TEXT_ONLY_TYPES },
  ]
    .map((shape) => ({
      ...shape,
      candidates: candidatesForTypes(attribution, new Set(shape.types)),
    }))
    .concat(
      MEASURED_TEMPLATES.map((slug) => {
        const template = templates.find((entry) => entry.slug === slug)
        if (template === undefined)
          return fail(`template '${slug}' not found under ${TEMPLATES_ROOT}/`)
        return {
          label: slug,
          types: [...declaredTypesOf(template.app)].filter((type) => known.has(type)).toSorted(),
          // The engine's share only: the classes a template authors itself are
          // its own, and the full-set comparison below is about the engine's.
          candidates: resolveNativeFreeCandidates(template.app).filter((c) => builtin.has(c)),
        }
      })
    )
  const sizes: StylesheetSize[] = [
    {
      label: 'full',
      types: [],
      candidates: BUILTIN_CSS_CANDIDATES.length,
      bytes: (await compileCandidates(source, BUILTIN_CSS_CANDIDATES)).length,
    },
  ]
  for (const { candidates, ...shape } of shapes) {
    sizes.push({
      ...shape,
      candidates: candidates.length,
      bytes: (await compileCandidates(source, candidates)).length,
    })
  }
  return {
    builtin: BUILTIN_CSS_CANDIDATES.length,
    core: CORE_CSS_CANDIDATES.length,
    consoleOnly: CONSOLE_CSS_CANDIDATES.length,
    groups: COMPONENT_CSS_GROUPS.length,
    sizes,
  }
}

export const runCssAttributionCensus = async (): Promise<DriftOutcome> => {
  const census = await measure()
  assertCensusSane(census)
  const report = formatCensus(census)
  // Everything goes to the scope line, because this check never fails: the
  // orchestrator surfaces `report` ONLY on failure, so a report-only check
  // that said nothing here would say nothing ever.
  console.log(`  CSS Attribution Census (REPORT-ONLY) — ${report}`)
  return { ok: true, report }
}

const main = async (): Promise<void> => {
  const census = await measure()
  assertCensusSane(census)
  console.log(formatCensus(census))
  console.log('')
  for (const size of census.sizes) {
    const types = size.types.length === 0 ? '' : `  [${size.types.join(', ')}]`
    console.log(
      `  ${size.label.padEnd(20)} ${String(size.candidates).padStart(6)} candidates ` +
        `${String(size.bytes).padStart(8)} bytes${types}`
    )
  }
  console.log('')
  console.log(
    `  generated file: ${join(REPO_ROOT, 'src/infrastructure/css/generated-css-assets.generated.ts')}`
  )
  // Report-only: findings never set a non-zero exit.
  process.exit(0)
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-css-attribution-census failed: ${message}`)
    process.exit(2)
  })
}
