#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Row-Level Door Census — every module under `src/` that imports a shared
 * row-level gate is a row of the door registry, and every row of the registry
 * still is such a module.
 *
 * ## Why this check exists
 *
 * A record that a row rule hides must answer as a missing record at EVERY door
 * that can reach it: the list, a single read, an aggregate, an export, an
 * update, a batch, a comment thread, a record button. The matrix spec
 * (`specs/tables/permissions/row-level-door-matrix.spec.ts`) drives those
 * doors one step each, and the registry (`row-level-doors.ts`) says which step
 * drives which module. Neither notices a door added AFTER them: a new handler
 * importing the guard answers requests from its first commit, and the matrix
 * stays green because it never asks it anything. This gate makes that new
 * handler a red build until it is either driven by a step or written down as
 * deferred with a reason.
 *
 * ## The contract (the registry's header holds the authoritative copy)
 *
 * 1. For each entry of `ROW_LEVEL_GATES`, every non-test `.ts`/`.tsx` under
 *    `src/` that imports the gate's `module` — by `@/` alias or by relative
 *    path, statically or by a dynamic `import()` — appears EXACTLY ONCE in
 *    `ROW_LEVEL_DOORS` with that `gate`. The gate module itself is not a door.
 * 2. A row whose `handler` is gone, or no longer imports its gate, is stale.
 * 3. A `gate: 'outside'` row is a listed blind spot: only its file is checked.
 * 4. A `matrix` row names a `criterion` that opens a `test.step` title in the
 *    matrix spec; a `unit` or `deferred` row carries a `reason` and no
 *    `criterion`.
 * 5. Every door outside the business-rule gate, the table read verdict and the
 *    outside records gate (whose verdict is the outside permission compiler)
 *    reaches a verb verdict, by name or through a door it imports, or is listed
 *    with a reason in `KNOWN_DOORS_REACHING_NO_VERDICT`, which can only shrink.
 *
 * Generic over gates: a second gate joins as one `ROW_LEVEL_GATES` entry plus
 * a row per module importing it. Nothing here changes. A gate may span several
 * modules (`also`), may count only an importer of some of a module's exports
 * (`names`, which must all still be declared there), and may name the spec its
 * `matrix` rows point at (`matrixSpec`, the door matrix by default). The table
 * read verdict uses all three: the verdict module, the password grant module and
 * the two bare read evaluators, held against the password-grant matrix.
 *
 * ENFORCING, no baseline, no ignore list: the fix is a registry row and a
 * matrix step, or a `deferred` row whose reason says why not. Skip flag:
 * `--skip-row-level-door-census`.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { ROW_LEVEL_DOORS, ROW_LEVEL_GATES } from '../../specs/tables/permissions/row-level-doors'
import { canaryCensus, runCanaries } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import {
  IMPORT_CANARIES,
  ROW_LEVEL_GUARD_MODULE,
  flagsGuardImport,
  gateSurfaces,
  importsAnySurface,
  importsGate,
  specifierCandidates,
  type CensusGate,
  type CensusSource,
} from '../lib/drift/row-level-door-imports'
import { REPO_ROOT, excludeRuntimeArtefacts, walkSync } from '../lib/drift/walk'
import { toPosixPath } from '../lib/posix-path'
import { parseModule, visitAll } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

const TAG = 'Row-Level Door Census'
const CHECK = 'check-row-level-door-census'

/** The registry, repo-relative. */
export const DOOR_REGISTRY = 'specs/tables/permissions/row-level-doors.ts'
/** The spec whose regression steps the `matrix` rows name. */
export const DOOR_MATRIX_SPEC = 'specs/tables/permissions/row-level-door-matrix.spec.ts'

const FIX = `add a row to ${DOOR_REGISTRY} and a step to the matrix, or mark it deferred with a reason`

/** A registry row as the census reads it. */
export interface CensusDoor {
  readonly kind: string
  readonly handler: string
  readonly gate: string
  readonly coverage: 'matrix' | 'unit' | 'deferred'
  readonly criterion?: string
  readonly reason?: string
}

export interface CensusInput {
  readonly gates: readonly CensusGate[]
  readonly doors: readonly CensusDoor[]
  /** Every non-test `.ts`/`.tsx` under `src/`, repo-relative. */
  readonly sources: readonly CensusSource[]
  /** The matrix spec's text. */
  readonly matrixSpecText: string
  /** The text of every other spec a gate's `matrixSpec` names, by repo-relative path. */
  readonly specTexts?: ReadonlyMap<string, string>
}

export interface CensusResult {
  readonly failures: readonly string[]
  /** Importers found per gate id. */
  readonly importers: ReadonlyMap<string, readonly string[]>
  readonly stepIds: ReadonlySet<string>
}

// =============================================================================
// The census
// =============================================================================

/** Every criterion id opening a `test.step` title in the matrix spec. */
export const stepIdsIn = (specText: string): ReadonlySet<string> =>
  new Set(
    [...specText.matchAll(/test\.step\(\s*['"`]([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-\d{3})\b/g)].map(
      (match) => match[1] ?? ''
    )
  )

const coverageFailures = (
  door: CensusDoor,
  stepIds: ReadonlySet<string>,
  spec: string
): readonly string[] => {
  const at = `${door.handler} (gate ${door.gate}, ${door.coverage})`
  if (door.coverage === 'matrix') {
    if (door.criterion === undefined || door.criterion.trim() === '') {
      return [`${at}: a matrix row names no criterion — ${FIX}`]
    }
    return stepIds.has(door.criterion)
      ? []
      : [`${at}: criterion ${door.criterion} opens no test.step in ${spec} — ${FIX}`]
  }
  return [
    ...(door.reason === undefined || door.reason.trim() === ''
      ? [`${at}: a ${door.coverage} row carries no reason — ${FIX}`]
      : []),
    ...(door.criterion === undefined
      ? []
      : [`${at}: a ${door.coverage} row names criterion ${door.criterion}; only matrix rows do`]),
  ]
}

/**
 * The whole census over an in-memory tree. Pure, deterministic: failures come
 * out sorted.
 *
 * `exists` answers whether a repo-relative path is a file; the default reads
 * the source list, which holds every non-test module under `src/`.
 */
export const censusRowLevelDoors = (
  input: CensusInput,
  exists?: (path: string) => boolean
): CensusResult => {
  const sourcePaths = new Set(input.sources.map((source) => source.path))
  const isFile = exists ?? ((path: string): boolean => sourcePaths.has(path))
  const stepIds = stepIdsIn(input.matrixSpecText)
  const specOf = new Map(
    input.gates.map((gate) => [gate.id, gate.matrixSpec ?? DOOR_MATRIX_SPEC] as const)
  )
  const stepsOf = (spec: string): ReadonlySet<string> =>
    spec === DOOR_MATRIX_SPEC ? stepIds : stepIdsIn(input.specTexts?.get(spec) ?? '')
  const gateIds = new Set(input.gates.map((gate) => gate.id))
  const failures: string[] = []
  const importers = new Map<string, readonly string[]>()
  const byPath = new Map(input.sources.map((source) => [source.path, source] as const))

  for (const gate of input.gates) {
    const surfaces = gateSurfaces(gate)
    const gateModules = new Set(surfaces.map((surface) => surface.module))
    for (const surface of surfaces) {
      if (!isFile(surface.module)) {
        failures.push(
          `gate ${gate.id}: its module ${surface.module} does not exist — fix ROW_LEVEL_GATES in ${DOOR_REGISTRY}`
        )
        continue
      }
      const module = byPath.get(surface.module)
      if (surface.names === undefined || module === undefined) continue
      const declared = new Set(
        parseModule(module.path, module.text).statements.flatMap(declaredNames)
      )
      for (const name of surface.names.filter((named) => !declared.has(named))) {
        failures.push(
          `gate ${gate.id}: ${surface.module} no longer declares ${name}, so its importers would vanish — fix ROW_LEVEL_GATES in ${DOOR_REGISTRY}`
        )
      }
    }
    const spec = specOf.get(gate.id) ?? DOOR_MATRIX_SPEC
    if (spec !== DOOR_MATRIX_SPEC && input.specTexts?.get(spec) === undefined) {
      failures.push(`gate ${gate.id}: its matrix spec ${spec} does not exist`)
    }
    const found = input.sources
      .filter((source) => !gateModules.has(source.path) && importsAnySurface(source, gate))
      .map((source) => source.path)
    importers.set(gate.id, found)
    const rows = input.doors.filter((door) => door.gate === gate.id)
    const rowCount = new Map<string, number>()
    for (const row of rows) rowCount.set(row.handler, (rowCount.get(row.handler) ?? 0) + 1)

    for (const path of found) {
      if (!rowCount.has(path)) {
        failures.push(`${path} (gate ${gate.id}): imports the gate but has no row — ${FIX}`)
      }
    }
    const importerSet = new Set(found)
    for (const [handler, count] of rowCount) {
      if (count > 1) {
        failures.push(
          `${handler} (gate ${gate.id}): listed ${count} times; a door appears exactly once per gate`
        )
      }
      if (!isFile(handler)) {
        failures.push(
          `${handler} (gate ${gate.id}): stale row, the file no longer exists — remove or repoint the row in ${DOOR_REGISTRY}`
        )
      } else if (!importerSet.has(handler)) {
        failures.push(
          `${handler} (gate ${gate.id}): stale row, the file no longer imports ${surfaces.map((surface) => surface.module).join(' or ')} — remove the row, or move it to the gate it now uses`
        )
      }
    }
  }

  const outsideCount = new Map<string, number>()
  for (const door of input.doors) {
    if (door.gate === 'outside') {
      outsideCount.set(door.handler, (outsideCount.get(door.handler) ?? 0) + 1)
      if (!isFile(door.handler)) {
        failures.push(
          `${door.handler} (gate outside): the listed blind spot no longer exists — remove or repoint the row in ${DOOR_REGISTRY}`
        )
      }
    } else if (!gateIds.has(door.gate)) {
      failures.push(
        `${door.handler} (gate ${door.gate}): names a gate absent from ROW_LEVEL_GATES — add the gate or fix the row`
      )
    }
    const spec = specOf.get(door.gate) ?? DOOR_MATRIX_SPEC
    failures.push(...coverageFailures(door, stepsOf(spec), spec))
  }
  for (const [handler, count] of outsideCount) {
    if (count > 1) {
      failures.push(`${handler} (gate outside): listed ${count} times; a door appears exactly once`)
    }
  }

  return { failures: [...new Set(failures)].sort(), importers, stepIds }
}

// =============================================================================
// Verdict adoption
// =============================================================================

/**
 * The verb verdicts (`authorizeRead` / `Create` / `Update` / `Delete`) a door
 * maps to its transport instead of recomposing the decision itself.
 */
export const VERDICT_MODULE =
  'src/application/use-cases/tables/permissions/authorize-record-verbs.ts'

/**
 * The exports of {@link VERDICT_MODULE} that hand a door a `Verdict`. The
 * module's boolean, `tableGrantAdmits`, is deliberately absent: a door asking
 * it decides the table-level half by itself, and rejoins the row-level half by
 * hand. Each name must still be exported, or the census throws.
 */
export const VERDICT_EXPORTS: readonly string[] = [
  'authorizeRead',
  'authorizeCreate',
  'authorizeUpdate',
  'authorizeDelete',
  'authorizeComment',
  'judgeTableGrant',
]

/** The gate that judges a business rule after the verdict, and so never maps one. */
const BUSINESS_RULE_GATE = 'business-rule-gate'

/**
 * The gate of the table read verdict, which sits ABOVE the verb verdicts (the
 * verdict use-case asks it): its importers answer the password-grant question,
 * not the row-level one, so a row there says nothing about verdict adoption. A
 * module that is also a row of another gate is judged under that row.
 */
export const TABLE_READ_VERDICT_GATE = 'table-read-verdict'

/**
 * The gate of an outside table's records programs. Their verdict is the
 * outside permission compiler (`outside-query-authorisation.ts`), which judges
 * every query before it leaves the engine, not a verb verdict of the stored
 * records guard: its doors are out of scope for verdict adoption, as the
 * business-rule doors are, and reported apart.
 */
export const OUTSIDE_RECORDS_GATE = 'outside-records'

/**
 * Verdicts that are not verb verdicts of one table's records but decide a
 * door's whole read question at once: a door naming one of these `names`,
 * imported from its `module`, counts as `mapping` exactly as a door naming a
 * verb verdict does. Registered here rather than in
 * {@link KNOWN_DOORS_REACHING_NO_VERDICT} on purpose: an entry there lets its
 * door drop the judgement and stay green, while a door mapped by its verdict
 * falls into `recomposing`, and fails, the moment it stops importing it. Each
 * name must still be declared by its module, and each entry must be named by
 * at least one door, or the census fails.
 *
 * Empty today, on purpose. Its one entry was the records road of a view written
 * as a query, withdrawn before release: no road serves such a view now. The
 * mechanism stays, proved on a fixture verdict by the unit test, because the
 * slice that brings that road back (served only to a reader no rule restricts)
 * registers its whole-read verdict here rather than as a no-verdict exception.
 */
export interface WholeReadVerdict {
  readonly module: string
  readonly names: readonly string[]
  readonly why: string
}

export const WHOLE_READ_VERDICTS: readonly WholeReadVerdict[] = []

/** True when `source` imports a name of one of `verdicts` from its module. */
const namesAWholeReadVerdict = (
  source: CensusSource,
  verdicts: readonly WholeReadVerdict[]
): boolean =>
  verdicts.some((verdict) =>
    namesImportedFrom(source, verdict.module).some((name) => verdict.names.includes(name))
  )

/**
 * The doors that reach no verdict, each for a stated reason. A door leaving
 * this list by migrating fails the census until its row goes, so the list can
 * only shrink; a NEW door reaching no verdict fails until it maps one.
 */
export const KNOWN_DOORS_REACHING_NO_VERDICT: ReadonlyMap<string, string> = new Map([
  [
    'src/presentation/api/tables/subscription-grant.ts',
    'a subscription composes the read plan and scopes each event by the row rule: there is no one request to answer with a verdict',
  ],
  [
    'src/presentation/api/tables/table-read-caller.ts',
    'it resolves the caller for the read gate and decides nothing itself',
  ],
  [
    'src/presentation/render/resolve/record-read-gate.ts',
    'server-rendered record pages judge the read rule themselves; deferred in the registry',
  ],
  [
    'src/presentation/api/tables/write-receipt-judges.ts',
    'judges each written row by the row rule, as realtime judges a subscriber; a write answer, not a records read, so there is no verdict to answer with',
  ],
])

export interface VerdictAdoption {
  /** Door modules naming a verdict: from the use-case, or from their gate's adapter. */
  readonly mapping: readonly string[]
  /** Door modules naming none, but importing a door that does. */
  readonly delegating: readonly string[]
  /** Door modules that reach no verdict: they compose the decision themselves. */
  readonly recomposing: readonly string[]
  /** The business-rule gate's doors, which a verb verdict does not cover. */
  readonly businessRule: readonly string[]
  /** The outside records gate's doors, judged by the outside permission compiler. */
  readonly outsideCompiler: readonly string[]
}

/** The name one top-level statement declares, for a function or a single `const`. */
const declaredNames = (statement: ts.Statement): readonly string[] => {
  if (ts.isFunctionDeclaration(statement)) {
    return statement.name === undefined ? [] : [statement.name.text]
  }
  if (!ts.isVariableStatement(statement)) return []
  return statement.declarationList.declarations.flatMap((declaration) =>
    ts.isIdentifier(declaration.name) ? [declaration.name.text] : []
  )
}

const identifiersIn = (root: ts.Node): ReadonlySet<string> => {
  const names = new Set<string>()
  visitAll(root, (node) => {
    if (ts.isIdentifier(node)) names.add(node.text)
  })
  return names
}

/**
 * The bindings of a gate module that reach a verdict: a top-level declaration
 * naming a verdict export, the `Verdict` type, or another such declaration.
 * Read off the gate rather than listed, so `passesTableRoleGate` (a boolean) and
 * `guardForTable` (the caller, not a decision) stay out without anyone saying so.
 */
export const verdictBindingsOf = (gate: CensusSource): ReadonlySet<string> => {
  const sf = parseModule(gate.path, gate.text)
  const declarations = sf.statements.flatMap((statement) =>
    declaredNames(statement).map((name) => ({ name, uses: identifiersIn(statement) }))
  )
  const reached = new Set<string>([...VERDICT_EXPORTS, 'Verdict'])
  const grow = (): boolean => {
    const next = declarations.filter(
      ({ name, uses }) => !reached.has(name) && [...reached].some((seed) => uses.has(seed))
    )
    for (const { name } of next) reached.add(name)
    return next.length > 0
  }
  while (grow());
  return new Set(declarations.map(({ name }) => name).filter((name) => reached.has(name)))
}

/** The names `source` imports from `module`, under their exported spelling. */
const namesImportedFrom = (source: CensusSource, module: string): readonly string[] =>
  parseModule(source.path, source.text)
    .statements.filter(ts.isImportDeclaration)
    .flatMap((node) => {
      const bindings = node.importClause?.namedBindings
      if (bindings === undefined || !ts.isNamedImports(bindings)) return []
      if (!ts.isStringLiteralLike(node.moduleSpecifier)) return []
      const named = specifierCandidates(source.path, node.moduleSpecifier.text)
      if (named?.includes(module) !== true) return []
      return bindings.elements.map((element) => (element.propertyName ?? element.name).text)
    })

/**
 * Which registered doors map a verb verdict.
 *
 * A door counts as `mapping` only for a NAME: a verdict export from the
 * use-case, or a binding of its gate's module that reaches one. Importing the
 * gate is not enough: most doors take `guardForTable` from it, which resolves
 * the caller and decides nothing. A door naming none but importing a mapping
 * door is `delegating`. What remains is `recomposing`, the
 * set this check holds to {@link KNOWN_DOORS_REACHING_NO_VERDICT}. `delegating`
 * is a heuristic in the lenient direction: a door may import a mapping door and
 * still decide by hand, which is why only `recomposing` can fail.
 */
export const verdictAdoption = (
  input: CensusInput,
  verdictModule: string = VERDICT_MODULE,
  wholeRead: readonly WholeReadVerdict[] = WHOLE_READ_VERDICTS
): VerdictAdoption => {
  const byPath = new Map(input.sources.map((source) => [source.path, source]))
  const gateNames = new Map(
    input.gates.flatMap((gate) => {
      const source = byPath.get(gate.module)
      return source === undefined ? [] : [[gate.module, verdictBindingsOf(source)] as const]
    })
  )
  const namesAVerdict = (source: CensusSource): boolean =>
    namesImportedFrom(source, verdictModule).some((name) => VERDICT_EXPORTS.includes(name)) ||
    namesAWholeReadVerdict(source, wholeRead) ||
    input.gates.some((gate) =>
      namesImportedFrom(source, gate.module).some((name) => gateNames.get(gate.module)?.has(name))
    )
  const businessRule = new Set(
    input.doors.filter((door) => door.gate === BUSINESS_RULE_GATE).map((door) => door.handler)
  )
  // A module that is also a row of a guard-checked gate stays judged under that row.
  const guardChecked = new Set(
    input.doors
      .filter(
        (door) =>
          door.gate !== TABLE_READ_VERDICT_GATE &&
          door.gate !== OUTSIDE_RECORDS_GATE &&
          door.gate !== BUSINESS_RULE_GATE
      )
      .map((door) => door.handler)
  )
  const outsideCompiler = new Set(
    input.doors
      .filter((door) => door.gate === OUTSIDE_RECORDS_GATE && !guardChecked.has(door.handler))
      .map((door) => door.handler)
  )
  const handlers = [
    ...new Set(
      input.doors
        .filter((door) => door.gate !== TABLE_READ_VERDICT_GATE)
        .map((door) => door.handler)
    ),
  ].filter((handler) => !businessRule.has(handler) && !outsideCompiler.has(handler))
  const mapping = new Set(
    handlers.filter((handler) => {
      const source = byPath.get(handler)
      return source !== undefined && namesAVerdict(source)
    })
  )
  const delegating = new Set<string>()
  const importsAdopter = (source: CensusSource): boolean =>
    [...mapping, ...delegating].some((door) => importsGate(source, door))
  const reachOneMore = (): boolean => {
    const next = handlers.filter((handler) => {
      const source = byPath.get(handler)
      return (
        source !== undefined &&
        !mapping.has(handler) &&
        !delegating.has(handler) &&
        importsAdopter(source)
      )
    })
    for (const handler of next) delegating.add(handler)
    return next.length > 0
  }
  while (reachOneMore());
  return {
    mapping: [...mapping].sort(),
    delegating: [...delegating].sort(),
    recomposing: handlers.filter((h) => !mapping.has(h) && !delegating.has(h)).sort(),
    businessRule: [...businessRule].sort(),
    outsideCompiler: [...outsideCompiler].sort(),
  }
}

const adoptionLine = ({
  mapping,
  delegating,
  recomposing,
  businessRule,
  outsideCompiler,
}: VerdictAdoption): string =>
  `Verdict adoption: ${mapping.length} door module(s) name a verb verdict ` +
  `(${VERDICT_MODULE}, a verdict-reaching export of their gate, or one of ` +
  `${WHOLE_READ_VERDICTS.length} whole-read verdict(s)), ` +
  `${delegating.length} delegate to one, ${recomposing.length} reach none` +
  (recomposing.length === 0 ? '' : ` (${recomposing.join(', ')})`) +
  `; ${businessRule.length} business-rule door(s) are out of scope` +
  `; ${outsideCompiler.length} outside-table door(s) are judged by the outside permission compiler.`

// =============================================================================
// Verdict
// =============================================================================

export const summarise = (input: CensusInput, result: CensusResult): string => {
  const guarded = input.doors.filter((door) => door.gate !== 'outside').length
  const outside = input.doors.length - guarded
  const by = (coverage: CensusDoor['coverage']): number =>
    input.doors.filter((door) => door.coverage === coverage).length
  const importerCount = [...result.importers.values()].reduce((sum, list) => sum + list.length, 0)
  return (
    `${TAG}: ${guarded} door(s) across ${input.gates.length} gate(s) ` +
    `(${importerCount} importer(s) found), ${outside} outside; ` +
    `coverage ${by('matrix')} matrix / ${by('unit')} unit / ${by('deferred')} deferred; ` +
    `${result.stepIds.size} matrix step(s).`
  )
}

/** A new door reaching no verdict, or an exception that no longer holds. */
export const verdictFailures = (
  adoption: VerdictAdoption,
  known: ReadonlyMap<string, string>
): readonly string[] => [
  ...adoption.recomposing
    .filter((door) => !known.has(door))
    .map(
      (door) =>
        `${door}: a door reaching no verb verdict — map one (${VERDICT_MODULE}), or name it with a reason in KNOWN_DOORS_REACHING_NO_VERDICT`
    ),
  ...[...known.keys()]
    .filter((door) => !adoption.recomposing.includes(door))
    .map(
      (door) => `${door}: reaches a verdict now — remove it from KNOWN_DOORS_REACHING_NO_VERDICT`
    ),
]

/** Throws when a verdict export was renamed: every door would silently read as recomposing. */
export const assertVerdictExports = (
  input: CensusInput,
  wholeRead: readonly WholeReadVerdict[] = WHOLE_READ_VERDICTS
): void => {
  const module = input.sources.find((source) => source.path === VERDICT_MODULE)
  const declared = new Set(
    module === undefined
      ? []
      : parseModule(module.path, module.text).statements.flatMap(declaredNames)
  )
  const missing = VERDICT_EXPORTS.filter((name) => !declared.has(name))
  if (missing.length > 0) {
    throw new Error(`${TAG}: ${VERDICT_MODULE} no longer declares ${missing.join(', ')}`)
  }
  for (const verdict of wholeRead) {
    const source = input.sources.find((candidate) => candidate.path === verdict.module)
    const names = new Set(
      source === undefined
        ? []
        : parseModule(source.path, source.text).statements.flatMap(declaredNames)
    )
    const gone = verdict.names.filter((name) => !names.has(name))
    if (gone.length > 0) {
      throw new Error(`${TAG}: ${verdict.module} no longer declares ${gone.join(', ')}`)
    }
  }
}

/** A {@link WHOLE_READ_VERDICTS} entry no registered door names: stale, so it fails. */
export const unnamedWholeReadVerdicts = (
  input: CensusInput,
  wholeRead: readonly WholeReadVerdict[] = WHOLE_READ_VERDICTS
): readonly string[] => {
  const handlers = new Set(input.doors.map((door) => door.handler))
  const doorSources = input.sources.filter((source) => handlers.has(source.path))
  return wholeRead
    .filter(
      (verdict) =>
        !doorSources.some((source) =>
          namesImportedFrom(source, verdict.module).some((name) => verdict.names.includes(name))
        )
    )
    .map(
      (verdict) =>
        `${verdict.module} (${verdict.names.join(', ')}): no door names this whole-read verdict any more — remove it from WHOLE_READ_VERDICTS`
    )
}

export const evaluateRowLevelDoorCensus = (
  input: CensusInput,
  known?: ReadonlyMap<string, string>
): DriftOutcome => {
  const result = censusRowLevelDoors(input)
  const adoption = verdictAdoption(input)
  const failures = [
    ...result.failures,
    ...(known === undefined
      ? []
      : [...verdictFailures(adoption, known), ...unnamedWholeReadVerdicts(input)]),
  ]
  const summary = `${summarise(input, result)}\n${adoptionLine(adoption)}`
  return failures.length === 0
    ? { ok: true, report: summary }
    : {
        ok: false,
        report: [
          `${TAG}: ${failures.length} failure(s):`,
          '',
          ...failures.map((failure) => `  ${failure}`),
          '',
          `  ${summary}`,
          '  A module importing a row-level gate answers records requests; the matrix proves a',
          '  hidden row answers as a missing one there. There is no ignore list: list the door.',
        ].join('\n'),
      }
}

/** Read the census input from a tree rooted at `root` (the repository by default). */
export const readCensusInput = (
  root: string,
  gates: readonly CensusGate[],
  doors: readonly CensusDoor[]
): CensusInput => {
  const sources = walkSync({
    root: join(root, 'src'),
    extensions: ['.ts', '.tsx'],
    excludeTests: true,
    filter: (absolute) => !absolute.endsWith('.d.ts') && excludeRuntimeArtefacts(absolute),
  }).map((absolute) => ({
    path: toPosixPath(relative(root, absolute)),
    text: readFileSync(absolute, 'utf8'),
  }))
  const read = (spec: string): string | undefined => {
    const path = resolve(root, spec)
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined
  }
  const specTexts = new Map(
    gates.flatMap((gate) => {
      if (gate.matrixSpec === undefined || gate.matrixSpec === DOOR_MATRIX_SPEC) return []
      const text = read(gate.matrixSpec)
      return text === undefined ? [] : [[gate.matrixSpec, text] as const]
    })
  )
  return {
    gates,
    doors,
    sources,
    matrixSpecText: read(DOOR_MATRIX_SPEC) ?? '',
    specTexts,
  }
}

export const runRowLevelDoorCensus = (): DriftOutcome => {
  runCanaries(CHECK, IMPORT_CANARIES, flagsGuardImport)
  const input = readCensusInput(REPO_ROOT, ROW_LEVEL_GATES, ROW_LEVEL_DOORS)
  assertVerdictExports(input)
  const result = censusRowLevelDoors(input)
  assertFloors([
    {
      check: CHECK,
      name: 'non-test module(s) under src/',
      actual: input.sources.length,
      min: 1000,
      why: 'The src/ walk collapsed, so "every importer has a row" would hold over nothing.',
    },
    {
      check: CHECK,
      name: `importer(s) of ${ROW_LEVEL_GUARD_MODULE}`,
      actual: result.importers.get('row-level-guard')?.length ?? 0,
      min: 20,
      why: 'The import resolution stopped matching, so every door would read as absent-and-unlisted.',
    },
    {
      check: CHECK,
      name: 'importer(s) of the table read verdict, the password grant and the bare read evaluators',
      actual: result.importers.get(TABLE_READ_VERDICT_GATE)?.length ?? 0,
      min: 20,
      why: 'The named-import match stopped matching, so a read door skipping the password grant would read as absent-and-unlisted.',
    },
    {
      check: CHECK,
      name: 'importer(s) of the outside records programs',
      actual: result.importers.get(OUTSIDE_RECORDS_GATE)?.length ?? 0,
      min: 2,
      why: 'The outside records programs moved or were renamed: repoint the outside-records gate in the registry.',
    },
    {
      check: CHECK,
      name: `test.step criterion id(s) in ${DOOR_MATRIX_SPEC}`,
      actual: result.stepIds.size,
      min: 10,
      why: 'The step-title match broke or the matrix moved, so no matrix row could be proved.',
    },
  ])
  censusLine(TAG, [
    `${input.sources.length} module(s) under src/ read`,
    `${input.gates.length} gate(s) from ROW_LEVEL_GATES`,
    canaryCensus(IMPORT_CANARIES),
    'not covered: whether a matrix step drives the door it names (the spec run owns that), doors that judge row rules without importing a listed gate unless written down as outside, whether a door naming or delegating to a verdict decides nothing else by hand, and the personal-data programs of an outside table (export, erasure), which no gate lists',
  ])
  return evaluateRowLevelDoorCensus(input, KNOWN_DOORS_REACHING_NO_VERDICT)
}

if (import.meta.main) {
  const outcome = runRowLevelDoorCensus()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
