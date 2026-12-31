#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shadcn Token Contract (ADR-045).
 *
 * Every variable of the row set, under SHADCN's name (`--background`,
 * `--primary-foreground`, `--sidebar-ring`, `--chart-3`, `--radius` …), must
 * resolve to a non-empty value in four modes, read off the GENERATED layer:
 *
 *   light    — `V1_ROOT_LIGHT` + `ROLE_TOKEN_BRIDGE`
 *   dark     — light + `V1_ROOT_DARK` (the dark cascade re-points, never mints)
 *   replace  — `baseline: 'replace'`: `NEUTRAL_FLOOR_ROOT_LIGHT` + `ROLE_TOKEN_BRIDGE`
 *   eco-off  — `ECO_DESIGN_LAYER=off`: no layer at all, so the island fallback
 *              catalogue `TOKENS` must carry the name
 *
 * ENFORCING:
 *
 *   - every row must resolve in every mode — a missing (row, mode) pair FAILS;
 *   - the row set itself is held to the transformer's output: the keys of
 *     `DEFAULT_SHADCN_LIGHT_VALUES` and `DEFAULT_SHADCN_DARK_VALUES` are exactly
 *     {@link SHADCN_TOKEN_ROWS}, so a snapshot that adds or drops a variable
 *     fails here until the row set moves with it;
 *   - the floor is the full row set ({@link MIN_ROWS}): a shrunken constant is
 *     a broken instrument, not a smaller contract.
 *
 * Values are not compared here: Design Token Drift rule 1b holds the emitted
 * light and dark values to the transformer's. A computed-style probe in
 * `contract-without-theme-layer.spec.ts` is the runtime half.
 *
 * Skip flag: `--skip-shadcn-token-contract`.
 */

import {
  DEFAULT_SHADCN_DARK_VALUES,
  DEFAULT_SHADCN_LIGHT_VALUES,
} from '@/domain/models/app/design/default-design.generated'
import {
  NEUTRAL_FLOOR_ROOT_LIGHT,
  ROLE_TOKEN_BRIDGE,
  V1_ROOT_DARK,
  V1_ROOT_LIGHT,
} from '@/infrastructure/css/theme/default-theme-layer.generated'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { TOKENS } from '@/presentation/design/tokens.generated'
import { censusLine, floorViolationMessage } from '../lib/drift/floors'
import type { DriftOutcome } from '../lib/drift-types'

/** The §6.1 row set under shadcn's names, plus `radius` (the light set's 32nd). */
export const SHADCN_TOKEN_ROWS: readonly string[] = [
  'background',
  'foreground',
  'card',
  'card-foreground',
  'popover',
  'popover-foreground',
  'primary',
  'primary-foreground',
  'secondary',
  'secondary-foreground',
  'muted',
  'muted-foreground',
  'accent',
  'accent-foreground',
  'destructive',
  'border',
  'input',
  'ring',
  'chart-1',
  'chart-2',
  'chart-3',
  'chart-4',
  'chart-5',
  'sidebar',
  'sidebar-foreground',
  'sidebar-primary',
  'sidebar-primary-foreground',
  'sidebar-accent',
  'sidebar-accent-foreground',
  'sidebar-border',
  'sidebar-ring',
  'radius',
]

/** The floor: the full §6.1 row set plus `--radius`. Never lowered to admit a gap. */
export const MIN_ROWS = 32

/**
 * Rows the transformer emits that the row set lacks (`extra`), and rows the
 * row set names that the transformer no longer emits (`missing`). Pure.
 */
export const rowSetParity = (
  transformerKeys: Iterable<string>,
  rows: readonly string[] = SHADCN_TOKEN_ROWS
): { readonly extra: readonly string[]; readonly missing: readonly string[] } => {
  const emitted = new Set(transformerKeys)
  const listed = new Set(rows)
  return {
    extra: [...emitted].filter((name) => !listed.has(name)).sort(),
    missing: rows.filter((name) => !emitted.has(name)),
  }
}

export type ContractMode = 'light' | 'dark' | 'replace' | 'eco-off'
export const CONTRACT_MODES: readonly ContractMode[] = ['light', 'dark', 'replace', 'eco-off']

/** Names declared with a non-empty value in a CSS block, `--name: value;`. Pure. */
export const declaredNames = (css: string): ReadonlySet<string> =>
  new Set(
    [...css.matchAll(/(?:^|[\s;{])--([a-z0-9-]+)\s*:\s*([^;]*);/g)]
      .filter((match) => (match[2] ?? '').trim().length > 0)
      .map((match) => match[1] ?? '')
  )

/** camelCase TOKENS key → kebab, as `check-design-tokens.ts` spells it. Pure. */
const kebab = (camel: string): string =>
  camel
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .replace(/([a-zA-Z])([0-9])/g, '$1-$2')
    .toLowerCase()

export type ModeSets = Readonly<Record<ContractMode, ReadonlySet<string>>>

/** The four modes, read off the generated layer. */
export const readModeSets = (): ModeSets => {
  const light = declaredNames(`${V1_ROOT_LIGHT}\n${ROLE_TOKEN_BRIDGE}`)
  return {
    light,
    dark: new Set([...light, ...declaredNames(V1_ROOT_DARK)]),
    replace: declaredNames(`${NEUTRAL_FLOOR_ROOT_LIGHT}\n${ROLE_TOKEN_BRIDGE}`),
    'eco-off': new Set(Object.keys(TOKENS).map(kebab)),
  }
}

export interface ContractReading {
  readonly name: string
  readonly missing: readonly ContractMode[]
}

/** Per row, the modes it does NOT resolve in. Pure. */
export const evaluateContract = (
  sets: ModeSets,
  rows: readonly string[] = SHADCN_TOKEN_ROWS
): readonly ContractReading[] =>
  rows.map((name) => ({ name, missing: CONTRACT_MODES.filter((mode) => !sets[mode].has(name)) }))

export const runShadcnTokenContract = (): DriftOutcome => {
  const readings = evaluateContract(readModeSets())
  const complete = readings.filter((r) => r.missing.length === 0).length
  const resolvedIn = (mode: ContractMode): number =>
    readings.filter((r) => r.missing.includes(mode) === false).length
  const perMode = CONTRACT_MODES.map((mode) => `${mode} ${resolvedIn(mode)}`).join(', ')
  const parity = rowSetParity([
    ...Object.keys(DEFAULT_SHADCN_LIGHT_VALUES),
    ...Object.keys(DEFAULT_SHADCN_DARK_VALUES),
  ])
  censusLine('Shadcn Token Contract', [
    `${complete} of ${readings.length} shadcn variable(s) resolve in all four modes (${perMode})`,
    `ENFORCING; floor ${MIN_ROWS} rows; row set held to the transformer's keys`,
    'not covered: the computed value at runtime (contract-without-theme-layer.spec.ts), and the values themselves (Design Token Drift rule 1b)',
  ])

  const findings: string[] = [
    ...readings
      .filter((r) => r.missing.length > 0)
      .map(
        (r) =>
          `--${r.name} does not resolve in: ${r.missing.join(', ')}. A component reading ` +
          `shadcn's variable paints nothing in that mode — fix the transformer and run ` +
          '`bun run build:default-design`.'
      ),
    ...parity.extra.map(
      (name) =>
        `The transformer emits --${name}, which SHADCN_TOKEN_ROWS does not list. A snapshot ` +
        'bump widened the contract: add the row (and its four modes) in the same change-set.'
    ),
    ...parity.missing.map(
      (name) =>
        `SHADCN_TOKEN_ROWS lists --${name}, which the transformer no longer emits. Either the ` +
        'snapshot dropped it (remove the row) or the transformer lost it.'
    ),
  ]
  const belowFloor = floorViolationMessage({
    check: 'shadcn-token-contract',
    name: 'row(s) in the contract',
    actual: readings.length,
    min: MIN_ROWS,
    why: 'The row set is the contract; a shorter constant proves less, not a smaller shadcn.',
  })
  if (belowFloor !== null) findings.push(belowFloor)

  if (findings.length === 0) {
    return {
      ok: true,
      report: `Shadcn token contract: ${complete}/${readings.length} resolve in every mode; per mode: ${perMode}.`,
    }
  }
  return {
    ok: false,
    report: [
      `Shadcn token contract: ${findings.length} finding(s); per mode: ${perMode}.`,
      ...findings.map((f) => `  - ${f}`),
    ].join('\n'),
  }
}

if (import.meta.main) {
  const outcome = runShadcnTokenContract()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
