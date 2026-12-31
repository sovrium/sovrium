#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Variant Mechanism (ADR-045): ONE variant mechanism. shadcn expresses
 * variants with `cva`; a recipe that keeps a hand
 * `Record<…Variant|Size|Tone…, string>` map, or a `switch` over a variant, is
 * a second mechanism beside it.
 *
 * Swept: every `*-default-classes.ts` under `src/presentation/`.
 *
 * ENFORCING ({@link VARIANT_MECHANISM_ENFORCING}). The population is zero and
 * must stay there; there is no baseline and no ignore list.
 *
 * Skip flag: `--skip-variant-mechanism`.
 */

import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import type { DriftOutcome } from '../lib/drift-types'

/** Set: the population is zero. */
export const VARIANT_MECHANISM_ENFORCING = true

const HAND_MAP = /Record<[A-Za-z]*(?:Variant|Size|Tone)[A-Za-z]*,\s*string>/g
const VARIANT_SWITCH = /switch\s*\(\s*[^)]*(?:variant|size|tone)[^)]*\)/gi

export interface MechanismSite {
  readonly where: string
  readonly kind: 'map' | 'switch'
}

/** Every hand map and variant switch in one recipe's text. Pure. */
export const findSites = (file: string, text: string): readonly MechanismSite[] => {
  const at = (index: number): string => `${file}:${text.slice(0, index).split('\n').length}`
  return [
    ...[...text.matchAll(HAND_MAP)].map((m) => ({ where: at(m.index), kind: 'map' as const })),
    ...[...text.matchAll(VARIANT_SWITCH)].map((m) => ({
      where: at(m.index),
      kind: 'switch' as const,
    })),
  ]
}

export const evaluateMechanism = (
  sites: readonly MechanismSite[],
  enforcing: boolean
): DriftOutcome => {
  const maps = sites.filter((s) => s.kind === 'map').length
  const summary = `${maps} hand variant map(s), ${sites.length - maps} variant switch(es) in recipes`
  if (sites.length === 0 || !enforcing) {
    return {
      ok: true,
      report: `Variant mechanism (${enforcing ? 'enforcing' : 'report-only'}): ${summary}.`,
    }
  }
  return {
    ok: false,
    report: [
      `Variant mechanism drift: ${summary}.`,
      '',
      ...sites.map(
        (s) => `  ${s.where} — ${s.kind === 'map' ? 'hand Record map' : 'switch over a variant'}`
      ),
      '',
      '  One variant mechanism: express the axis with cva (ADR-045).',
    ].join('\n'),
  }
}

export const runVariantMechanism = (
  enforcing: boolean = VARIANT_MECHANISM_ENFORCING
): DriftOutcome => {
  const files = walkSync({
    root: join(REPO_ROOT, 'src/presentation'),
    extensions: ['-default-classes.ts'],
  })
  assertFloor({
    check: 'check-variant-mechanism',
    name: '*-default-classes.ts recipe(s) under src/presentation/',
    actual: files.length,
    min: 10,
    why: 'The recipe walk collapsed (the directory or the suffix moved).',
  })
  const sites = files.flatMap((path) =>
    findSites(relative(REPO_ROOT, path), readFileSync(path, 'utf8'))
  )
  const outcome = evaluateMechanism(sites, enforcing)
  censusLine('Variant Mechanism', [
    `${files.length} recipe(s) swept`,
    outcome.report,
    'ENFORCING on a population of zero; no baseline',
  ])
  return outcome
}

if (import.meta.main) {
  const outcome = runVariantMechanism()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
