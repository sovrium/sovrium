#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Schema Option Census — the recursive option walk still DESCENDS.
 *
 * `src/domain/models/app/design/schema-option-tree.ts` walks a component
 * type's own schema fields to depth 4 and flattens them to the key paths an
 * author writes. It backs
 * `GET /api/admin/schema/component-types/:type/options`, which the
 * design-system console renders as every type's Configuration table. So the
 * walk IS the Configuration section: if it stops descending, every one of those
 * pages empties out.
 *
 * ─── WHY THIS NEEDS A GATE AT ALL ──────────────────────────────────────────
 *
 * The walk reads Effect 4's AST by `_tag`, and Effect 4 spells an object node
 * `Objects` and an array node `Arrays` — not the `TypeLiteral` / `TupleType`
 * that Effect 3 used and that a reader coming from another schema library
 * reaches for first. A walk written against the wrong tags **does not throw**.
 * It silently descends nowhere and publishes one flat level.
 *
 * That last sentence is the whole design constraint, and it is the reason the
 * total floor below is not a small number. MEASURED on this catalogue: a
 * blinded walk still publishes **314 rows** — one per declared own field —
 * against the **1,865** a working walk publishes. So the failure does not look
 * like zero; it looks like a sixth. An Effect bump, a schema refactor, or a bad
 * merge can therefore empty every Configuration page in the console while every
 * test asserting "200 and an array" stays green.
 *
 * ─── WHAT THIS ADDS OVER THE WALKER'S OWN UNIT TEST (honesty) ──────────────
 *
 * `schema-option-tree.test.ts` floors the aggregate — `>= 80` types and `>
 * 1200` options — and asserts the zero-option REASON. What this check adds is
 * the part a unit test deliberately keeps anonymous:
 *
 *   - per-type floors on the five NAMED largest types. The unit test floors
 *     `max(...)` over the catalogue, so `event-calendar` could collapse from 192 to
 *     its flat 11 and the assertion would still pass on `table`'s 207.
 *   - per-CATEGORY coverage. `catalogedTypesOf` reads a barrel by the
 *     `*TypeLiteral` export-name convention; if that convention changes, the
 *     barrel answers `[]` silently and the catalogue simply gets smaller.
 *   - the CENSUS itself, printed into the gate, so a silent pass is
 *     distinguishable from a check that walked nothing — the precedent is
 *     `Released Migration Immutability` and `Spec Source Header Drift`.
 *
 * ─── WHAT IS REPORTED AND DELIBERATELY NOT FLOORED ─────────────────────────
 *
 * The truncated-row count (120 today) and the capped-type count (0 today) are
 * printed and never asserted. Neither has a stable healthy value: truncation
 * tracks how deep the schema happens to nest at depth 4, and `capped`'s healthy
 * value is zero — which is ALSO its blinded value, since a blinded walk can
 * never reach the cap. Flooring either would be a number that fails on ordinary
 * schema churn while proving nothing about the failure this file exists for.
 */

import { schemaOptionTree } from '@/domain/models/app/design/schema-option-tree'
import { fieldBagOf, isSpread } from '@/domain/models/app/design/type-introspection'
import {
  CATALOG_COMPONENT_CATEGORIES,
  catalogedTypesOf,
  type CatalogComponentCategory,
} from '@/domain/models/app/pages/components/component-types/catalog'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { assertFloors } from '../lib/drift/floors'
import type { DriftOutcome } from '../lib/drift-types'

// =============================================================================
// Floors
// =============================================================================

/**
 * ANTI-VACUITY, not a size ratchet.
 *
 * Its only job is that the walk cannot score green by iterating an empty list.
 * The catalogue holds 80 types today and this population does NOT shrink on
 * success — types are added far more often than retired — which is what makes a
 * floor valid here at all.
 *
 * Deliberately looser than the walker unit test's `>= 80`: the structural work
 * is done by {@link everyCategoryYieldsTypes} below, which catches a barrel
 * going dark regardless of the total, so this number does not also have to be a
 * tight ratchet that fails on a deliberate type retirement.
 */
const CORPUS_FLOOR = 70

/**
 * The primary blinded-walk detector. Today: 1,865.
 *
 * Sited between the two things it has to separate. A blinded walk publishes
 * **314**, so this sits 3.8x above the failure and leaves 665 options — over a
 * third of the catalogue, three times the single largest type — of headroom for
 * legitimate schema churn above it. Retiring the three largest types outright
 * (`table`, `event-calendar`, `kanban`: 560 options) still clears it.
 */
const TOTAL_OPTIONS_FLOOR = 1200

/**
 * Per-type floors on the five largest, each roughly half of today's count.
 *
 * These catch what an aggregate floor structurally cannot: ONE branch of the
 * walk going dead while the total stays up. Losing `event-calendar` entirely takes
 * the catalogue to 1,673 — still over {@link TOTAL_OPTIONS_FLOOR}.
 *
 * The right-hand comment on each row is what a BLINDED walk publishes for that
 * type, which is why every floor here has 4-9x of clearance below it and needs
 * no precision.
 */
const LARGE_TYPE_FLOORS: Readonly<Record<string, number>> = {
  'event-calendar': 100, // Far above what a blinded walk reads.
  table: 100, // blinded: 24
  kanban: 80, // blinded: 8
  gallery: 60, // blinded: 7
  form: 55, // blinded: 10
}

/** How many types the census names in its scope line. */
const CENSUS_TOP_N = 5

// =============================================================================
// Injection seam
// =============================================================================

/**
 * The catalogue and the walk, injectable so the unit tests can hand this a
 * BLINDED walker and watch the check fail.
 *
 * A gate whose failure path is never executed is a gate nobody has evidence
 * about, and this one's whole subject is a failure that does not throw.
 */
export interface SchemaOptionCensusAdapter {
  readonly categories: readonly CatalogComponentCategory[]
  readonly typesOf: (category: CatalogComponentCategory) => readonly string[]
  readonly optionsOf: (type: string) => {
    readonly items: readonly { readonly truncated?: boolean }[]
    readonly capped: boolean
  }
  /** Own (non-spread) declared fields, used to justify a zero-option answer. */
  readonly ownFieldCountOf: (type: string) => number
}

export const createRealCensusAdapter = (): SchemaOptionCensusAdapter => ({
  categories: CATALOG_COMPONENT_CATEGORIES,
  typesOf: (category) => catalogedTypesOf(category),
  optionsOf: (type) => schemaOptionTree(type),
  ownFieldCountOf: (type) =>
    Object.entries(fieldBagOf(type) ?? {}).filter(([name, value]) => !isSpread(name, value)).length,
})

// =============================================================================
// Census
// =============================================================================

interface TypeCensus {
  readonly type: string
  readonly options: number
  readonly truncated: number
  readonly capped: boolean
  readonly ownFields: number
}

interface Census {
  readonly rows: readonly TypeCensus[]
  readonly categories: number
  readonly emptyCategories: readonly string[]
  readonly total: number
  readonly truncated: number
  readonly capped: number
}

const collect = (adapter: SchemaOptionCensusAdapter): Census => {
  const seen = new Set<string>()
  const rows: TypeCensus[] = []
  const emptyCategories: string[] = []

  for (const category of adapter.categories) {
    const types = adapter.typesOf(category)
    if (types.length === 0) emptyCategories.push(category)

    for (const type of types) {
      if (seen.has(type)) continue
      seen.add(type)

      // A throw here is a HARD failure, never a skip: the walk answering
      // `{ items: [], capped: false }` for an unknown type is its documented
      // quiet path, but a THROW means the AST shape moved under it, which is
      // exactly the event this file exists to surface.
      let tree: ReturnType<SchemaOptionCensusAdapter['optionsOf']>
      try {
        tree = adapter.optionsOf(type)
      } catch (error: unknown) {
        const detail = error instanceof Error ? error.message : String(error)
        throw new Error(
          `schemaOptionTree('${type}') threw: ${detail}\n` +
            `  The option walk is expected to answer for every catalogued type. A throw means ` +
            `the schema AST shape moved under it — see the AST-tag note at the top of ` +
            `src/domain/models/app/design/schema-option-tree.ts.`,
          { cause: error }
        )
      }

      rows.push({
        type,
        options: tree.items.length,
        truncated: tree.items.filter((item) => item.truncated === true).length,
        capped: tree.capped,
        ownFields: adapter.ownFieldCountOf(type),
      })
    }
  }

  return {
    rows,
    categories: adapter.categories.length,
    emptyCategories,
    total: rows.reduce((sum, row) => sum + row.options, 0),
    truncated: rows.reduce((sum, row) => sum + row.truncated, 0),
    capped: rows.filter((row) => row.capped).length,
  }
}

// =============================================================================
// Assertions
// =============================================================================

/**
 * Types answering ZERO options that nonetheless DECLARE fields of their own.
 *
 * Several types legitimately publish nothing — `separator`, `spacer`, `icon` and
 * the rest accept only what the seven shared modules give them, and an empty
 * Configuration section is the honest answer there (the census line prints how
 * many). So "every type has at least one option" is the WRONG assertion and
 * would fail on every one of them.
 *
 * Asserting the REASON instead separates a legitimately empty type from a walk
 * that has gone blind, and needs no count to maintain: a blind walk empties
 * types that DO declare fields, and this returns them by name. The design is
 * taken from `schema-option-tree.test.ts`, which reached it first.
 */
const emptiedDespiteOwnFields = (census: Census): readonly TypeCensus[] =>
  census.rows.filter((row) => row.options === 0 && row.ownFields > 0)

const collapsedLargeTypes = (census: Census): readonly string[] =>
  Object.entries(LARGE_TYPE_FLOORS).flatMap(([type, floor]) => {
    const row = census.rows.find((candidate) => candidate.type === type)
    if (row === undefined) {
      return [`${type}: ABSENT from the catalogue (floor ${floor})`]
    }
    return row.options < floor ? [`${type}: ${row.options} options, floor ${floor}`] : []
  })

const formatReport = (failures: readonly string[]): string =>
  [
    'Schema Option Census — the recursive option walk is not descending as it should.',
    '',
    ...failures.map((line) => `  ${line}`),
    '',
    '  What this almost certainly means:',
    '    The walk in src/domain/models/app/design/schema-option-tree.ts reads the',
    '    Effect AST by `_tag`. Effect 4 spells an object node `Objects` and an array node',
    '    `Arrays` — NOT `TypeLiteral` / `TupleType`. A walk against the wrong tags does not',
    '    throw; it descends nowhere and publishes one flat level (314 rows, vs 1,865).',
    '    Check that file first after an Effect bump or a schema refactor.',
    '',
    '  Reproduce the census:',
    '    bun run scripts/drift/check-schema-option-census.ts',
    '',
    '  If the schema legitimately shrank, re-measure and move the floors in',
    '  scripts/drift/check-schema-option-census.ts — deliberately, in the same commit as the',
    '  schema change, never to clear a red gate.',
  ].join('\n')

const formatScope = (census: Census): string => {
  const top = census.rows
    .toSorted((a, b) => b.options - a.options)
    .slice(0, CENSUS_TOP_N)
    .map((row) => `${row.type} ${row.options}`)
    .join(', ')
  const empty = census.rows.filter((row) => row.options === 0).length

  return (
    `  Schema Option Census scope — walked ${census.rows.length} catalogued type(s) across ` +
    `${census.categories} categor(y|ies); ${census.total} option(s) total, largest: ${top}. ` +
    `${empty} type(s) publish zero options (each declaring no fields of its own beyond the ` +
    `shared modules — the honest answer, not a blind walk). ` +
    `Reported, never floored: ${census.truncated} row(s) marked truncated at the depth limit, ` +
    `${census.capped} type(s) hit the row cap. ` +
    `Not covered: whether an option's kind, values or default are CORRECT — only that the ` +
    `walk still reaches them.`
  )
}

/**
 * Run the census.
 *
 * Throws — rather than returning `ok: false` — for the two conditions under
 * which the check would otherwise score green having verified nothing: an empty
 * catalogue, and a walk that raises. Every other finding is a normal failure
 * with a report.
 */
export const runSchemaOptionCensus = (
  adapter: SchemaOptionCensusAdapter = createRealCensusAdapter(),
  log: (line: string) => void = console.log
): DriftOutcome => {
  // FLOOR 0: no catalogue at all. Everything downstream would pass vacuously.
  assertFloors([
    {
      check: 'check-schema-option-census',
      name: 'component-type categor(y|ies) published by the catalogue',
      actual: adapter.categories.length,
      min: 1,
      why:
        'Without a corpus this check walks nothing and would score green having verified ' +
        'nothing. See src/domain/models/app/pages/components/component-types/catalog.ts.',
    },
  ])

  const census = collect(adapter)

  assertFloors([
    {
      check: 'check-schema-option-census',
      name: `catalogued type(s) across ${adapter.categories.length} categor(y|ies)`,
      actual: census.rows.length,
      min: 1,
      why:
        '`catalogedTypesOf` reads each barrel by the `*TypeLiteral` export-name convention; ' +
        'if that convention changed, every barrel answers empty and this check would otherwise ' +
        'pass having walked nothing.',
    },
  ])

  const failures: string[] = []

  if (census.emptyCategories.length > 0) {
    failures.push(
      `${census.emptyCategories.length} published categor(y|ies) yielded no types at all: ` +
        `${census.emptyCategories.join(', ')}. A barrel whose \`*TypeLiteral\` exports stopped ` +
        `matching answers empty silently.`
    )
  }

  if (census.rows.length < CORPUS_FLOOR) {
    failures.push(
      `only ${census.rows.length} catalogued type(s) walked, floor ${CORPUS_FLOOR} (80 today).`
    )
  }

  if (census.total < TOTAL_OPTIONS_FLOOR) {
    failures.push(
      `${census.total} option(s) across the catalogue, floor ${TOTAL_OPTIONS_FLOOR} ` +
        `(1,865 today; a walk that descends nowhere publishes 314).`
    )
  }

  const collapsed = collapsedLargeTypes(census)
  if (collapsed.length > 0) {
    failures.push(
      `${collapsed.length} of the ${Object.keys(LARGE_TYPE_FLOORS).length} largest type(s) fell ` +
        `under their own floor — ${collapsed.join('; ')}. An aggregate floor cannot see this.`
    )
  }

  const blinded = emptiedDespiteOwnFields(census)
  if (blinded.length > 0) {
    failures.push(
      `${blinded.length} type(s) published ZERO options while declaring fields of their own: ` +
        `${blinded.map((row) => `${row.type} (${row.ownFields} own field(s))`).join(', ')}. ` +
        `An empty type is only honest when it declares nothing beyond the shared modules.`
    )
  }

  log(formatScope(census))

  return {
    ok: failures.length === 0,
    report: failures.length === 0 ? '' : formatReport(failures),
  }
}

// =============================================================================
// Standalone CLI shim
// =============================================================================

if (import.meta.main) {
  try {
    const outcome = runSchemaOptionCensus()
    if (!outcome.ok) {
      printStderr(outcome.report)
      process.exit(1)
    }
    console.log('Schema Option Census — the recursive option walk still descends')
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-schema-option-census failed: ${message}`)
    process.exit(2)
  }
}
