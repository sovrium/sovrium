#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * CSS Budget: the stylesheet numbers a lane's change moves, in one command.
 *
 *   bun run css:budget                 # against the merge base with main
 *   bun run css:budget --base <ref>    # against another ref
 *
 * Prints, for each stylesheet ceiling `Performance Budget Drift` holds
 * (`scripts/lib/drift/stylesheet-ceilings.ts`), the bytes the sample app
 * compiles to now, its ceiling and the headroom left. Then what each `form:*`
 * part of the hosted form adds to the base form (report-only). Then every class
 * whose placement changed between the generated attribution at the base and the
 * one on disk: classes entering CORE first (every app pays), then classes
 * entering the BASE form (`page:forms`: every app with `forms` pays, and a piece
 * drawn only on request belongs behind an `@cssPart` door), each with the files
 * that hold them, then every other destination; each destination with the bytes
 * its new classes add. The numbers answer "does my change fit"; the list
 * answers "which of my classes cost it, and where".
 *
 * It reads `src/infrastructure/css/generated-css-assets.generated.ts` from
 * disk, so run `bun run build:css-assets` first: the gate reads the same file,
 * and `Generated Assets Drift` fails while it is stale. Read-only otherwise.
 * Exit 0 whatever the numbers say (the gate is the verdict); 1 when it cannot
 * measure.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Effect from 'effect/Effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  formatFormPartCost,
  formatStylesheetReading,
  readFormPartCosts,
  readStylesheetCeilings,
} from '../lib/drift/stylesheet-ceilings'
import { CommandServiceLive, git } from '../lib/effect/command-service'

const GENERATED = 'src/infrastructure/css/generated-css-assets.generated.ts'
const GIT_TIMEOUT_MS = 30_000

/** The slice of the generated module a placement reads. */
export interface AttributionTables {
  readonly CORE_CSS_CANDIDATES: readonly string[]
  readonly CONSOLE_CSS_CANDIDATES: readonly string[]
  readonly COMPONENT_CSS_GROUPS: ReadonlyArray<{
    readonly types: readonly string[]
    readonly classes: readonly string[]
  }>
}

/** Where a class sits: `CORE`, `CONSOLE`, a group's types joined with `+`, or absent. */
export type Placement = string | undefined

/** The base hosted form's pseudo-type: a class entering a group naming it reaches every app with `forms`. */
const BASE_FORM = 'page:forms'

/** A config-switched pseudo-type (`page:*` feature, `form:*` part) rather than a component type. */
const isFeatureType = (type: string): boolean =>
  type.startsWith('page:') || type.startsWith('form:')

/**
 * A group's name in the report: its types when there are four or fewer, else
 * its page features and form parts (the `page:*` and `form:*` pseudo-types, the
 * ones a config switches on)
 * and a count of the component types beside them.
 */
export const groupLabel = (types: readonly string[]): string => {
  if (types.length <= 4) return types.join('+')
  const features = types.filter(isFeatureType)
  const components = types.filter((type) => !isFeatureType(type))
  return [...features, `${components.length} component types`].join(' + ')
}

interface Placed {
  readonly label: string
  readonly types: readonly string[]
}

const placementsOf = (tables: AttributionTables): ReadonlyMap<string, Placed> =>
  new Map<string, Placed>([
    ...tables.CONSOLE_CSS_CANDIDATES.map((c) => [c, { label: 'CONSOLE', types: [] }] as const),
    ...tables.COMPONENT_CSS_GROUPS.flatMap((group) =>
      group.classes.map((c) => [c, { label: groupLabel(group.types), types: group.types }] as const)
    ),
    ...tables.CORE_CSS_CANDIDATES.map((c) => [c, { label: 'CORE', types: [] }] as const),
  ])

export interface PlacementMove {
  readonly candidate: string
  readonly from: Placement
  readonly to: Placement
  /** The destination group's types, when it is a group. */
  readonly toTypes?: readonly string[]
  /** The origin group's types, when it was a group. */
  readonly fromTypes?: readonly string[]
}

/**
 * Whether a move puts a class in the BASE form: a group naming `page:forms`
 * that it was not in before (from a part, another group, or nowhere). CORE is
 * reported on its own, first.
 */
export const enteredBaseForm = ({ to, toTypes, fromTypes }: PlacementMove): boolean =>
  to !== 'CORE' && (toTypes ?? []).includes(BASE_FORM) && !(fromTypes ?? []).includes(BASE_FORM)

const sameTypes = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean =>
  (a ?? []).join('\u0000') === (b ?? []).join('\u0000')

/** Every class whose placement differs between `base` and `current`, sorted by destination. */
export const placementMoves = (
  base: AttributionTables,
  current: AttributionTables
): readonly PlacementMove[] => {
  const before = placementsOf(base)
  const after = placementsOf(current)
  return [...new Set([...before.keys(), ...after.keys()])]
    .map((candidate): PlacementMove => {
      const from = before.get(candidate)
      const to = after.get(candidate)
      return {
        candidate,
        from: from?.label,
        to: to?.label,
        ...(to !== undefined && to.types.length > 0 ? { toTypes: to.types } : {}),
        ...(from !== undefined && from.types.length > 0 ? { fromTypes: from.types } : {}),
      }
    })
    .filter(({ from, to, fromTypes, toTypes }) => from !== to || !sameTypes(fromTypes, toTypes))
    .toSorted(
      (a, b) =>
        Number(a.to === undefined) - Number(b.to === undefined) ||
        (a.to ?? '').localeCompare(b.to ?? '') ||
        a.candidate.localeCompare(b.candidate)
    )
}

const label = (placement: Placement): string => placement ?? 'absent'

/**
 * The report lines for a list of moves. Classes entering CORE come first, then
 * those entering the BASE form, each with the files holding them when
 * `holders` knows them, because those are the ones every app (with `forms`)
 * pays for. Each destination prints what its new classes add in bytes when
 * `costs` knows it.
 */
export const renderMoves = (
  moves: readonly PlacementMove[],
  holders: ReadonlyMap<string, readonly string[]> = new Map(),
  costs: ReadonlyMap<string, number> = new Map()
): readonly string[] => {
  if (moves.length === 0) return ['  No class changed placement.']
  const intoCore = moves.filter(({ to }) => to === 'CORE')
  const intoBase = moves.filter(enteredBaseForm)
  const rest = moves.filter((move) => move.to !== 'CORE' && !enteredBaseForm(move))
  const lines: string[] = []
  const held = (candidate: string): string => {
    const files = holders.get(candidate) ?? []
    return files.length > 0 ? `  in ${files.join(', ')}` : ''
  }
  const cost = (destination: string): string => {
    const added = costs.get(destination)
    return added === undefined ? '' : `, ${added >= 0 ? '+' : ''}${added.toLocaleString('en-US')} B`
  }
  if (intoCore.length > 0) {
    lines.push(`  Entered CORE, compiled by EVERY app (${intoCore.length}${cost('CORE')}):`)
    for (const { candidate, from } of intoCore) {
      lines.push(`    ${candidate}  (was ${label(from)})${held(candidate)}`)
    }
  }
  if (intoBase.length > 0) {
    lines.push(
      `  Entered the BASE form (${BASE_FORM}), compiled by EVERY app with forms ` +
        `(${intoBase.length}${cost(BASE_FORM)}); a piece drawn only on request belongs behind ` +
        'an @cssPart door:'
    )
    for (const { candidate, from, to } of intoBase) {
      lines.push(`    ${candidate}  (now ${label(to)}, was ${label(from)})${held(candidate)}`)
    }
  }
  const byDestination = Map.groupBy(rest, ({ to }) => label(to))
  for (const [destination, group] of byDestination) {
    lines.push(`  Now ${destination} (${group.length}${cost(destination)}):`)
    for (const { candidate, from } of group) lines.push(`    ${candidate}  (was ${label(from)})`)
  }
  return lines
}

const gitText = (args: readonly string[]) =>
  git(args, { timeout: GIT_TIMEOUT_MS, throwOnError: false }).pipe(
    Effect.map((result) => (result.exitCode === 0 ? result.stdout.trim() : undefined))
  )

/** The generated module at `ref`, imported from a temporary copy, or undefined when absent. */
const tablesAt = (ref: string) =>
  Effect.gen(function* () {
    const source = yield* gitText(['show', `${ref}:${GENERATED}`])
    if (source === undefined) return undefined
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-css-budget-'))
    const file = join(dir, 'generated-css-assets.ts')
    writeFileSync(file, source)
    const tables = yield* Effect.tryPromise(() => import(file) as Promise<AttributionTables>).pipe(
      Effect.ensuring(Effect.sync(() => rmSync(dir, { recursive: true, force: true })))
    )
    return tables
  })

/** The files under `src/` holding each of `candidates`, read by the oxide scan. */
const holdersOf = async (
  candidates: readonly string[]
): Promise<ReadonlyMap<string, readonly string[]>> => {
  if (candidates.length === 0) return new Map()
  const { scanCorpus, rel } = await import('../lib/css-attribution')
  const wanted = new Set(candidates)
  const found = new Map<string, string[]>()
  for (const file of scanCorpus()) {
    for (const candidate of file.candidates) {
      if (!wanted.has(candidate)) continue
      found.set(candidate, [...(found.get(candidate) ?? []), rel(file.path)])
    }
  }
  return found
}

/** The destinations a report prices before it stops compiling: a refactor can move hundreds. */
const MAX_PRICED_DESTINATIONS = 40

/**
 * What the classes that moved INTO each destination add to the stylesheet of
 * an app declaring that destination: CORE alone for `CORE`, CORE plus every
 * group naming `page:forms` for the base form, CORE plus every group sharing a
 * type with the destination otherwise; compiled with and without the moved
 * classes over the default source.
 */
const destinationCosts = async (
  current: AttributionTables,
  moves: readonly PlacementMove[]
): Promise<ReadonlyMap<string, number>> => {
  const { compileCandidates, sourceCssFor } = await import('../lib/css-attribution-compile')
  const source = await sourceCssFor(undefined)
  const scopes = new Map<string, { types: readonly string[]; moved: Set<string> }>()
  for (const move of moves) {
    if (move.to === undefined || move.to === 'CONSOLE') continue
    const key = move.to !== 'CORE' && enteredBaseForm(move) ? BASE_FORM : move.to
    const types = key === 'CORE' ? [] : key === BASE_FORM ? [BASE_FORM] : (move.toTypes ?? [])
    const scope = scopes.get(key) ?? { types, moved: new Set<string>() }
    scope.moved.add(move.candidate)
    scopes.set(key, scope)
  }
  const costs = new Map<string, number>()
  for (const [key, { types, moved }] of [...scopes].slice(0, MAX_PRICED_DESTINATIONS)) {
    const served = [
      ...new Set([
        ...current.CORE_CSS_CANDIDATES,
        ...current.COMPONENT_CSS_GROUPS.filter((group) =>
          group.types.some((type) => types.includes(type))
        ).flatMap((group) => group.classes),
      ]),
    ]
    const without = served.filter((candidate) => !moved.has(candidate))
    const [withBytes, withoutBytes] = await Promise.all(
      [served, without].map(async (candidates) =>
        Buffer.byteLength(await compileCandidates(source, candidates), 'utf8')
      )
    )
    costs.set(key, (withBytes ?? 0) - (withoutBytes ?? 0))
  }
  return costs
}

const parseBase = (argv: readonly string[]): string | undefined => {
  const at = argv.indexOf('--base')
  if (at === -1) return undefined
  const ref = argv[at + 1]
  if (ref === undefined) throw new Error('--base needs a ref')
  return ref
}

const main = async (): Promise<void> => {
  const explicit = parseBase(Bun.argv.slice(2))
  const program = Effect.gen(function* () {
    const base = explicit ?? (yield* gitText(['merge-base', 'HEAD', 'main'])) ?? 'main'
    return { base, tables: yield* tablesAt(base) }
  }).pipe(Effect.provide(CommandServiceLive))
  const { base, tables } = await Effect.runPromise(program)
  const current =
    (await import('@/infrastructure/css/generated-css-assets.generated')) as AttributionTables

  console.log('Stylesheet ceilings (fresh compile, Performance Budget Drift):')
  for (const reading of await readStylesheetCeilings()) {
    const verdict = reading.findings.length === 0 ? 'within' : 'FAILS'
    console.log(`  ${verdict.padEnd(6)} ${formatStylesheetReading(reading)}`)
    for (const finding of reading.findings) console.log(`         ${finding}`)
  }
  console.log('')
  console.log('Form parts over the base form (report-only; their sum is the form-parts ceiling):')
  for (const cost of await readFormPartCosts()) console.log(`  ${formatFormPartCost(cost)}`)
  console.log('')
  if (tables === undefined) {
    console.log(`Placement changes: ${GENERATED} does not exist at ${base}; nothing to compare.`)
    return
  }
  const moves = placementMoves(tables, current)
  const holders = await holdersOf(
    moves
      .filter((move) => move.to === 'CORE' || enteredBaseForm(move))
      .map(({ candidate }) => candidate)
  )
  const costs = await destinationCosts(current, moves)
  console.log(`Placement changes since ${base.slice(0, 10)} (the generated file on disk):`)
  for (const line of renderMoves(moves, holders, costs)) console.log(line)
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    printStderr(`css-budget: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
