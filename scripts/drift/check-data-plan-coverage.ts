#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Data Plan Coverage — does every data-bearing component type and every
 * binding kind the schema accepts have a case in the page data plan's
 * compiler (ADR-067 D2, DEC-1670, `.claude/rules/data-loading.md` §3)?
 *
 * ## Why
 *
 * The compiler is a pure function, total over every binding kind. A kind it
 * has no case for is a read the plan never sees: the element reads after load
 * (or worse, through the loopback reader), the page payload has no entry for
 * it, and nothing fails. TypeScript's exhaustive switch holds the kinds the
 * compiler's own union names; this check holds that union to the SCHEMA, which
 * is where a new binding kind is born.
 *
 * ## The two halves
 *
 * 1. **The census, from `schemas/app.json`** (the generated JSON Schema, held
 *    byte-equal to the decoder by `Schema Drift`). A binding kind is a `$defs`
 *    family (the name with its `_<n>` suffix dropped) named like a read binding
 *    (`…Source`, `…DataSource`, `…From`, `…FromItem`, `…Collection`,
 *    `…Binding`, `…Bind`, `FormPrefetch…`), minus {@link NOT_A_PAGE_READ}, and
 *    reached from a page or a component. A component type is data-bearing when
 *    its properties reach a binding kind (without crossing into a child
 *    component or an action), or when it names its table directly (a top-level
 *    `table` property: the spreadsheet, the comments): binding kind `table`.
 * 2. **The compiler's coverage manifest**: `DATA_PLAN_COVERAGE`, exported by
 *    `src/domain/models/app/pages/data-plan/coverage.ts`, with two records,
 *    `componentTypes` and `bindingKinds`. Each value is EITHER the compiler case
 *    function that plans it (the value itself, so a renamed or deleted case
 *    breaks the import, not this check) OR a string `not-planned: <reason>`.
 *
 * ## What it holds (ENFORCING)
 *
 * | Finding | Meaning |
 * |---|---|
 * | `…/data-plan/` or its `coverage.ts` absent | the compiler or its manifest is gone |
 * | a missing or stale key, a bare string | {@link coverageFindings} |
 * | a planned type that plans nothing | its manifest entry is a function, yet the compiler's dispatcher (`plannedReadsOf`) names no read for it on any probe |
 * | a planned type whose read bound is 0 | the page's read bound (`pageReadBound`, compiled at boot) reserves no unit for it, so its read would be admitted against nothing |
 * | a not-planned type whose read bound is not 0 | the bound counts a read the manifest says nobody plans |
 * | a planned binding kind no planned component carries | the kind's case is one no data-bearing component type reaching it is planned with |
 * | a `not-planned` entry with no home | its reason names none of {@link NOT_PLANNED_HOMES}: `(case to come)`, or a decided behaviour |
 * | the loopback door | `sovrium/no-loopback-read-in-render` not at `error`, a suppression of it in `eslint-suppressions.json`, or the loopback reader's module back on disk |
 *
 * The rule has no suppression, and this check keeps it so: a suppression of that
 * rule is refused here, whatever `bun run lint` says about its count.
 *
 * ## Not covered (printed on the census line)
 *
 * A binding kind whose `$defs` name follows none of the patterns above, and a
 * component that reads through a key other than its binding objects or a
 * top-level `table` (the backlinks, the search input, the AI chat): the
 * manifest may list those too, and an entry for a real component type is
 * never stale. Whether a case is CORRECT is the compiler's unit tests' and the
 * page data plan specs' to say; this check asks that it exists, that it plans
 * a read on a probe and that the read bound counts it. Whether a `not-planned`
 * reason is TRUE is not checked either: an entry saying no island reads at
 * mount is not compared with what its island does.
 *
 * The probes ({@link probesOf}) are a closed list of shapes: a table binding in
 * four shapes and a read-model binding. A component type the compiler plans
 * only over a binding the list does not hold (a `system` endpoint, a
 * collection) cannot be marked planned; what lifts it is one more probe there.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'Data Plan Coverage'

/** Where the compiler lives once it exists (ADR-067 D2). */
export const DATA_PLAN_DIR = 'src/domain/models/app/pages/data-plan'
/** The manifest the compiler exports, inside {@link DATA_PLAN_DIR}. */
export const COVERAGE_MODULE = 'coverage.ts'

const BINDING_NAME = /(?:Source|From|FromItem|Collection|Binding|Bind)$|^FormPrefetch/

/**
 * `$defs` families named like a binding that are not a read a page makes,
 * each with its reason. Every name must exist in the schema: a stale entry
 * throws, so this list cannot outlive what it exempts.
 */
export const NOT_A_PAGE_READ: Readonly<Record<string, string>> = {
  SharedFilterBinding:
    'a modifier: a shared filter merges its parameters into another binding’s read, it reads nothing itself',
  PrefillSource:
    'a literal or a reference ($query, $user, $parent, $record), resolved without a read',
  EmailRelaySource: 'an inbound mail transport of a table, not a page read',
  TableSource:
    'where a table’s rows live (ADR-064); the page reads it through the table’s own binding',
  AppointmentBind: 'the columns a booking is WRITTEN into',
  SignatureFieldColumnBind: 'the column a signature is WRITTEN into',
  SignatureFieldFlowBind: 'the signing flow a signature is WRITTEN into',
}

/** References a component walk never crosses: a child component is its own census row, an action is a write. */
const STOP_DEFS = new Set([
  'PageComponent',
  'ComponentChildren',
  'ComponentChildElement',
  'SpecimenComponent',
])

/** The binding kind of a component that names its table directly. */
export const DIRECT_TABLE_KIND = 'table'

type JsonObject = Readonly<Record<string, unknown>>
type Defs = Readonly<Record<string, unknown>>

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** `DataSource_2` → `DataSource`. */
export const familyOf = (defName: string): string => defName.replace(/_\d+$/, '')

/** Whether a `$defs` family is a binding kind (named like one, and not exempted). */
export const isBindingFamily = (family: string): boolean =>
  BINDING_NAME.test(family) && !(family in NOT_A_PAGE_READ)

/** The binding families reachable from `node`, never crossing a child component or an action. */
export const bindingsReachedFrom = (node: unknown, defs: Defs): ReadonlySet<string> => {
  const found = new Set<string>()
  const seen = new Set<string>()
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit)
      return
    }
    if (!isObject(value)) return
    const ref = value['$ref']
    if (typeof ref === 'string' && ref.startsWith('#/$defs/')) {
      const name = ref.slice('#/$defs/'.length)
      if (STOP_DEFS.has(name) || name.endsWith('Action') || seen.has(name)) return
      seen.add(name)
      if (isBindingFamily(familyOf(name))) found.add(familyOf(name))
      visit(defs[name])
      return
    }
    Object.values(value).forEach(visit)
  }
  visit(node)
  return found
}

export interface PlanCensus {
  /** Data-bearing component type → the binding kinds it reaches. */
  readonly componentTypes: ReadonlyMap<string, ReadonlySet<string>>
  /** Every binding kind reached from a page or a component. */
  readonly bindingKinds: ReadonlySet<string>
  /** Every component type of the catalogue, data-bearing or not. */
  readonly allComponentTypes: ReadonlySet<string>
  /** Binding families the schema defines, matched by name, that no page or component reaches. */
  readonly unreached: ReadonlySet<string>
}

const componentBranches = (defs: Defs): readonly JsonObject[] => {
  const component = defs['PageComponent']
  const branches = isObject(component) ? (component['anyOf'] ?? component['oneOf']) : undefined
  return Array.isArray(branches) ? branches.filter(isObject) : []
}

const typeOfBranch = (branch: JsonObject): string | undefined => {
  const { properties } = branch
  const type = isObject(properties) ? properties['type'] : undefined
  const values = isObject(type) ? type['enum'] : undefined
  const first: unknown = Array.isArray(values) ? values[0] : undefined
  return typeof first === 'string' ? first : undefined
}

const without = (properties: unknown, keys: readonly string[]): JsonObject =>
  isObject(properties)
    ? Object.fromEntries(Object.entries(properties).filter(([key]) => !keys.includes(key)))
    : {}

/** The census of a JSON Schema document shaped like `schemas/app.json`. */
export const planCensusOf = (schema: unknown): PlanCensus => {
  const defs: Defs = isObject(schema) && isObject(schema['$defs']) ? schema['$defs'] : {}
  const componentTypes = new Map<string, ReadonlySet<string>>()
  const allComponentTypes = new Set<string>()
  for (const branch of componentBranches(defs)) {
    const type = typeOfBranch(branch)
    if (type === undefined) continue
    allComponentTypes.add(type)
    const { properties } = branch
    const kinds = new Set(bindingsReachedFrom(without(properties, ['type']), defs))
    if (isObject(properties) && 'table' in properties) kinds.add(DIRECT_TABLE_KIND)
    if (kinds.size > 0) componentTypes.set(type, kinds)
  }
  const page = defs['Page']
  const pageKinds = bindingsReachedFrom(
    isObject(page) ? without(page['properties'], ['components', 'layout']) : {},
    defs
  )
  const bindingKinds = new Set([
    ...pageKinds,
    ...[...componentTypes.values()].flatMap((k) => [...k]),
  ])
  const unreached = new Set(
    Object.keys(defs)
      .map(familyOf)
      .filter((family) => isBindingFamily(family) && !bindingKinds.has(family))
  )
  return { componentTypes, bindingKinds, allComponentTypes, unreached }
}

/** The shape `data-plan/coverage.ts` exports as `DATA_PLAN_COVERAGE`. */
export interface CoverageManifest {
  readonly componentTypes: Readonly<Record<string, unknown>>
  readonly bindingKinds: Readonly<Record<string, unknown>>
  /** The variants of a planned case the case leaves unplanned, each `not-planned: <reason>`. */
  readonly notPlannedVariants?: Readonly<Record<string, unknown>>
}

const NOT_PLANNED = /^not-planned: \S.{9,}$/

/** A manifest entry is a compiler case (a function) or a `not-planned: <reason>` string. */
export const isValidEntry = (value: unknown): boolean =>
  typeof value === 'function' || (typeof value === 'string' && NOT_PLANNED.test(value))

/** Every way `manifest` fails `census`, one line each, sorted. Empty means covered. */
export const coverageFindings = (census: PlanCensus, manifest: CoverageManifest): string[] => {
  const findings: string[] = []
  const section = (
    label: string,
    required: Iterable<string>,
    known: ReadonlySet<string>,
    entries: Readonly<Record<string, unknown>>
  ): void => {
    for (const name of required)
      if (!(name in entries)) findings.push(`${label} '${name}' has no compiler case`)
    for (const [name, value] of Object.entries(entries)) {
      if (!known.has(name))
        findings.push(`${label} '${name}' is in the manifest but not in the schema (stale)`)
      else if (!isValidEntry(value))
        findings.push(
          `${label} '${name}' is neither a compiler case function nor 'not-planned: <reason>'`
        )
    }
  }
  section(
    'component type',
    census.componentTypes.keys(),
    census.allComponentTypes,
    manifest.componentTypes
  )
  section('binding kind', census.bindingKinds, census.bindingKinds, manifest.bindingKinds)
  return findings.toSorted()
}

/**
 * Where a read the plan does not make is made instead: the closed list a
 * `not-planned` reason must name one of. The first is a debt (its compiler case
 * is still to write), the others are decided behaviours.
 */
export const NOT_PLANNED_HOMES: readonly { readonly home: string; readonly pattern: RegExp }[] = [
  { home: 'a case to come', pattern: /\(case to come\)/ },
  { home: 'decided: read at mount', pattern: /read at mount \(decided behaviour\)/ },
  {
    home: 'decided: read on open',
    pattern: /when the reader opens it|never at mount \(decided behaviour\)/,
  },
  {
    home: 'decided: read by the server while the page is drawn',
    pattern: /drawn by the server|when the page is drawn|the session the page already holds/,
  },
]

/** The homes a `not-planned` reason names, from the closed list. Empty means it names none. */
export const homesOf = (entry: string): readonly string[] =>
  NOT_PLANNED_HOMES.filter(({ pattern }) => pattern.test(entry)).map(({ home }) => home)

const HOME_LIST = NOT_PLANNED_HOMES.map(({ home }) => home).join('; ')

/** Every `not-planned` entry of the manifest, variants included, as `[label, reason]`. */
const notPlannedEntries = (manifest: CoverageManifest): readonly (readonly [string, string])[] =>
  [
    ...Object.entries(manifest.componentTypes).map(([k, v]) => [`component type '${k}'`, v]),
    ...Object.entries(manifest.bindingKinds).map(([k, v]) => [`binding kind '${k}'`, v]),
    ...Object.entries(manifest.notPlannedVariants ?? {}).map(([k, v]) => [`variant '${k}'`, v]),
  ].flatMap(([label, value]) =>
    typeof value === 'string' ? [[String(label), value] as const] : []
  )

/** Every `not-planned` entry with no home. */
export const homeFindings = (manifest: CoverageManifest): string[] =>
  notPlannedEntries(manifest)
    .filter(([, reason]) => homesOf(reason).length === 0)
    .map(
      ([label, reason]) =>
        `${label} is not planned and names no home (one of: ${HOME_LIST}): "${reason}"`
    )
    .toSorted()

/** The two functions of the compiler the bound half reads. */
export interface PlanCompiler {
  /** The reads the plan answers for one element as its island receives it. */
  readonly plannedReadsOf: (
    type: string,
    node: Readonly<Record<string, unknown>>
  ) => readonly unknown[]
  /** How many units of the reader's budget a page reserves, from its config. */
  readonly pageReadBound: (page: unknown, app?: { readonly tables?: readonly unknown[] }) => number
}

const PROBE_TABLE = 'probe'
const PROBE_READ_MODEL = 'probe'

/**
 * One element of `type` bound to its own table, in the few shapes the planned
 * cases ask for (a board's grouping, a grid's columns, a chart's aggregate),
 * and one bound to a read model. A planned type must plan a read on at least
 * one; a not-planned type on none.
 *
 * The read-model probe is what lets a type the compiler plans ONLY over a read
 * model be marked planned: on table-bound probes alone such a type would read
 * as "planned in the manifest, but the compiler plans no read". It also holds
 * the other direction: a not-planned type the compiler starts planning over a
 * read model is a finding. Still unprobed: a `system` endpoint, a `collection`,
 * and any binding a case reads off the app (the probe's app declares no table
 * and no read model), so a type planned only over one of those cannot be marked
 * planned until its shape is added here.
 */
export const probesOf = (type: string): readonly Readonly<Record<string, unknown>>[] => {
  const dataSource = { table: PROBE_TABLE }
  return [
    { type, dataSource },
    { type, dataSource: { ...dataSource, groupBy: 'stage' } },
    { type, dataSource, columns: [{ field: 'name' }] },
    { type, dataSource, chartAggregate: { function: 'count', groupBy: 'stage' } },
    { type, dataSource: { readModel: PROBE_READ_MODEL } },
  ]
}

/** As the renderer hands an element to its island when every figure is an aggregate read. */
const asDrawn = (node: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> => ({
  ...node,
  aggregateRead: true,
  sparklineRead: true,
})

/** Every way the manifest's planned / not-planned split disagrees with the compiler and the read bound. */
export const boundFindings = (
  census: PlanCensus,
  manifest: CoverageManifest,
  compiler: PlanCompiler
): string[] => {
  const findings: string[] = []
  const boundOf = (node: unknown): number =>
    compiler.pageReadBound({ name: 'probe', path: '/probe', components: [node] }, { tables: [] })
  for (const [type, entry] of Object.entries(manifest.componentTypes)) {
    const probes = probesOf(type)
    const plans = probes.some((node) => compiler.plannedReadsOf(type, asDrawn(node)).length > 0)
    const bound = Math.max(...probes.map(boundOf))
    if (typeof entry === 'function') {
      if (!plans)
        findings.push(
          `component type '${type}' is planned in the manifest, but the compiler plans no read for it on any probe`
        )
      if (bound === 0)
        findings.push(
          `component type '${type}' is planned, but the page's read bound counts 0 for it: its read would be admitted against no reserved unit`
        )
    } else if (bound > 0 || plans) {
      findings.push(
        `component type '${type}' is not planned in the manifest, but ${plans ? 'the compiler plans a read for it' : `the read bound counts ${bound} for it`}`
      )
    }
  }
  for (const [kind, entry] of Object.entries(manifest.bindingKinds)) {
    if (typeof entry !== 'function') continue
    const carriers = [...census.componentTypes]
      .filter(([, kinds]) => kinds.has(kind))
      .map(([type]) => type)
    if (!carriers.some((type) => manifest.componentTypes[type] === entry))
      findings.push(
        `binding kind '${kind}' is planned, but no component type reaching it (${carriers.join(', ') || 'none'}) is planned with the same case`
      )
  }
  return findings.toSorted()
}

/** The lint rule that refuses a page read through a request the app sends to itself. */
export const LOOPBACK_RULE = 'sovrium/no-loopback-read-in-render'
/** Where the rule is switched on. */
export const LOOPBACK_RULE_CONFIG = 'eslint/page-reads.config.ts'
/** The loopback reader's module: it must not come back. */
export const LOOPBACK_READER = 'src/infrastructure/egress/system-rows-fetcher.ts'
const SUPPRESSIONS = 'eslint-suppressions.json'

/** The severity `config` gives the rule, read from its text. */
export const loopbackRuleSeverity = (config: string): string | undefined =>
  new RegExp(`'${LOOPBACK_RULE}':\\s*'(error|warn|off)'`).exec(config)?.[1]

/** The files `suppressions` (the parsed `eslint-suppressions.json`) excuses from the rule. */
export const loopbackSuppressions = (suppressions: unknown): readonly string[] =>
  isObject(suppressions)
    ? Object.entries(suppressions)
        .filter(([, rules]) => isObject(rules) && LOOPBACK_RULE in rules)
        .map(([file]) => file)
        .toSorted()
    : []

/** Every way the loopback door is open again. */
export const loopbackDoorFindings = (root: string): string[] => {
  const read = (path: string): string | undefined =>
    existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : undefined
  const config = read(LOOPBACK_RULE_CONFIG)
  const severity = config === undefined ? undefined : loopbackRuleSeverity(config)
  const suppressions = read(SUPPRESSIONS)
  const excused = suppressions === undefined ? [] : loopbackSuppressions(JSON.parse(suppressions))
  return [
    ...(severity === 'error'
      ? []
      : [
          `${LOOPBACK_RULE} is ${severity === undefined ? 'not switched on' : `at '${severity}'`} in ${LOOPBACK_RULE_CONFIG}: it is enforcing, at 'error'`,
        ]),
    ...(suppressions === undefined
      ? [`${SUPPRESSIONS} is missing: the rule's empty suppression list cannot be read`]
      : []),
    ...excused.map(
      (file) =>
        `${SUPPRESSIONS} excuses ${file} from ${LOOPBACK_RULE}: its suppression list stays empty, move the read onto the plan's runner`
    ),
    ...(existsSync(join(root, LOOPBACK_READER))
      ? [`${LOOPBACK_READER} exists again: the engine has no loopback reader`]
      : []),
  ]
}

const CANARIES: readonly Canary<JsonObject>[] = [
  {
    name: 'a component binding a DataSource',
    input: {
      $defs: {
        DataSource: { type: 'object' },
        PageComponent: {
          anyOf: [
            {
              properties: {
                type: { enum: ['probe'] },
                dataSource: { anyOf: [{ $ref: '#/$defs/DataSource' }] },
              },
            },
          ],
        },
      },
    },
    expect: 'flag',
    why: 'the walk no longer follows a component property to the binding every list, chart and KPI uses, so the census reads empty and an enforcing run passes over a compiler with no cases',
  },
  {
    name: 'a component naming its table directly',
    input: {
      $defs: {
        PageComponent: {
          anyOf: [{ properties: { type: { enum: ['probe'] }, table: { type: 'string' } } }],
        },
      },
    },
    expect: 'flag',
    why: 'the spreadsheet and the comments bind through a top-level table; missing it drops them from the census',
  },
  {
    name: 'a binding reached only through a child component',
    input: {
      $defs: {
        DataSource: { type: 'object' },
        PageComponent: {
          anyOf: [
            {
              properties: {
                type: { enum: ['probe'] },
                children: { items: { $ref: '#/$defs/PageComponent' } },
              },
            },
            {
              properties: { type: { enum: ['child'] }, dataSource: { $ref: '#/$defs/DataSource' } },
            },
          ],
        },
      },
    },
    expect: 'silent',
    why: 'the walk crosses into children, so every layout component reads as data-bearing and the manifest fills with noise',
  },
  {
    name: 'a component with only a shared filter modifier',
    input: {
      $defs: {
        SharedFilterBinding: { type: 'object' },
        PageComponent: {
          anyOf: [
            {
              properties: {
                type: { enum: ['probe'] },
                bindTo: { $ref: '#/$defs/SharedFilterBinding' },
              },
            },
          ],
        },
      },
    },
    expect: 'silent',
    why: 'a NOT_A_PAGE_READ family is counted as a read, so the exemption list no longer exempts',
  },
]

const probeIsDataBearing = (schema: JsonObject): boolean =>
  planCensusOf(schema).componentTypes.has('probe')

/** Corpus floors: the catalogue and the census cannot shrink on success (a compiler adds no type). */
const MIN_COMPONENT_TYPES = 80
const MIN_DATA_BEARING_TYPES = 20
const MIN_BINDING_KINDS = 15

const renderCensus = (census: PlanCensus): readonly string[] => [
  ...[...census.componentTypes]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([type, kinds]) => `  ${type}: ${[...kinds].toSorted().join(', ')}`),
]

/** The compiler's modules, inside {@link DATA_PLAN_DIR}. */
const PLANNED_READS_MODULE = 'planned-reads-service.ts'
const READ_BOUND_MODULE = 'read-bound-service.ts'

export interface DataPlanCoverageOptions {
  readonly root?: string
  readonly loadManifest?: (path: string) => Promise<unknown>
  readonly loadCompiler?: (planDir: string) => Promise<PlanCompiler | undefined>
}

const defaultLoad = async (path: string): Promise<unknown> => {
  const module: unknown = await import(path)
  return isObject(module) ? module['DATA_PLAN_COVERAGE'] : undefined
}

const defaultLoadCompiler = async (planDir: string): Promise<PlanCompiler | undefined> => {
  const paths = [PLANNED_READS_MODULE, READ_BOUND_MODULE].map((name) => join(planDir, name))
  if (!paths.every((path) => existsSync(path))) return undefined
  const [reads, bound]: readonly unknown[] = await Promise.all(paths.map((path) => import(path)))
  const plannedReadsOf = isObject(reads) ? reads['plannedReadsOf'] : undefined
  const pageReadBound = isObject(bound) ? bound['pageReadBound'] : undefined
  return typeof plannedReadsOf === 'function' && typeof pageReadBound === 'function'
    ? {
        plannedReadsOf: plannedReadsOf as PlanCompiler['plannedReadsOf'],
        pageReadBound: pageReadBound as PlanCompiler['pageReadBound'],
      }
    : undefined
}

const isManifest = (value: unknown): value is CoverageManifest =>
  isObject(value) && isObject(value['componentTypes']) && isObject(value['bindingKinds'])

const fail = (report: string): DriftOutcome => ({ ok: false, report })

/** The `not-planned` entries by home, one line per home with its count. */
const renderHomes = (manifest: CoverageManifest): readonly string[] => {
  const byHome = new Map<string, number>()
  for (const [, reason] of notPlannedEntries(manifest))
    for (const home of homesOf(reason)) byHome.set(home, (byHome.get(home) ?? 0) + 1)
  return [...byHome].toSorted(([a], [b]) => a.localeCompare(b)).map(([h, n]) => `  ${h}: ${n}`)
}

export const runDataPlanCoverage = async (
  options: DataPlanCoverageOptions = {}
): Promise<DriftOutcome> => {
  const root = options.root ?? REPO_ROOT
  runCanaries(CHECK, CANARIES, probeIsDataBearing)
  const schema: unknown = JSON.parse(readFileSync(join(root, 'schemas/app.json'), 'utf8'))
  const defs = isObject(schema) && isObject(schema['$defs']) ? schema['$defs'] : {}
  const staleExemptions = Object.keys(NOT_A_PAGE_READ).filter(
    (family) => !Object.keys(defs).some((name) => familyOf(name) === family)
  )
  if (staleExemptions.length > 0)
    throw new Error(
      `${CHECK}: NOT_A_PAGE_READ names ${staleExemptions.join(', ')}, which the schema no longer ` +
        'defines; delete the stale entr(y/ies) from scripts/drift/check-data-plan-coverage.ts'
    )
  const census = planCensusOf(schema)
  assertFloors([
    {
      check: CHECK,
      name: 'component type(s) in the catalogue',
      actual: census.allComponentTypes.size,
      min: MIN_COMPONENT_TYPES,
      why: 'the walk no longer finds the component union in schemas/app.json, so every type reads as covered',
    },
    {
      check: CHECK,
      name: 'data-bearing component type(s)',
      actual: census.componentTypes.size,
      min: MIN_DATA_BEARING_TYPES,
      why: 'the binding walk lost its way; a near-empty census makes any manifest complete',
    },
    {
      check: CHECK,
      name: 'binding kind(s)',
      actual: census.bindingKinds.size,
      min: MIN_BINDING_KINDS,
      why: 'the binding-name patterns no longer match the schema, so new kinds would go unseen',
    },
  ])

  censusLine(CHECK, [
    `${census.allComponentTypes.size} component type(s), ${census.componentTypes.size} data-bearing`,
    `${census.bindingKinds.size} binding kind(s): ${[...census.bindingKinds].toSorted().join(', ')}`,
    `${census.unreached.size} binding-named family(ies) no page or component reaches: ${[...census.unreached].toSorted().join(', ')}`,
    canaryCensus(CANARIES),
    'not covered: binding kinds named outside the patterns, components reading through another key, whether a not-planned reason is true of its island',
    'ENFORCING',
  ])

  const planDir = join(root, DATA_PLAN_DIR)
  if (!existsSync(planDir))
    return fail(
      `${CHECK}: ${DATA_PLAN_DIR}/ does not exist. The page data plan's compiler lives there ` +
        `(ADR-067 D2), with ${COVERAGE_MODULE} exporting DATA_PLAN_COVERAGE over these ` +
        `${census.componentTypes.size} component type(s) and ${census.bindingKinds.size} binding kind(s):\n` +
        renderCensus(census).join('\n')
    )
  const manifestPath = join(planDir, COVERAGE_MODULE)
  if (!existsSync(manifestPath))
    return fail(
      `${CHECK}: ${DATA_PLAN_DIR}/ exists but has no ${COVERAGE_MODULE}. The compiler carries ` +
        `its coverage manifest (DATA_PLAN_COVERAGE: { componentTypes, bindingKinds }), ` +
        'each entry the compiler case function or "not-planned: <reason>".'
    )
  const manifest = await (options.loadManifest ?? defaultLoad)(manifestPath)
  if (!isManifest(manifest))
    return fail(
      `${CHECK}: ${DATA_PLAN_DIR}/${COVERAGE_MODULE} does not export DATA_PLAN_COVERAGE as { componentTypes, bindingKinds }.`
    )
  const compiler = await (options.loadCompiler ?? defaultLoadCompiler)(planDir)
  const findings = [
    ...coverageFindings(census, manifest),
    ...homeFindings(manifest),
    ...(compiler === undefined
      ? [
          `${DATA_PLAN_DIR}/ does not export plannedReadsOf (${PLANNED_READS_MODULE}) and pageReadBound (${READ_BOUND_MODULE}): the planned entries cannot be held to the compiler and the read bound`,
        ]
      : boundFindings(census, manifest, compiler)),
    ...loopbackDoorFindings(root),
  ]
  if (findings.length > 0)
    return fail(
      [
        `${CHECK}: ${findings.length} finding(s) between the schema, the compiler's coverage manifest ` +
          `(${DATA_PLAN_DIR}/${COVERAGE_MODULE}), the read bound and the loopback door. A missing key needs a ` +
          "compiler case or a 'not-planned: <reason>' entry naming its home; a planned entry needs its case in " +
          'the dispatcher and its unit in the read bound:',
        ...findings.map((finding) => `  ${finding}`),
      ].join('\n')
    )
  const entries = [
    ...Object.entries(manifest.componentTypes),
    ...Object.entries(manifest.bindingKinds),
  ]
  const planned = entries.filter(([, value]) => typeof value === 'function')
  const notPlanned = entries.filter(([, value]) => typeof value === 'string')
  return {
    ok: true,
    report: [
      `${CHECK}: every data-bearing component type and binding kind is classified; ` +
        `${planned.length} planned (each with a compiler case and a unit in the read bound), ` +
        `${notPlanned.length} not planned, each with a home; ${LOOPBACK_RULE} enforcing with no suppression.`,
      'Not planned, by home (an entry may name two):',
      ...renderHomes(manifest),
      ...notPlannedEntries(manifest).map(([label, reason]) => `  ${label}: ${reason}`),
    ].join('\n'),
  }
}

if (import.meta.main) {
  const outcome = await runDataPlanCoverage()
  console.log(outcome.report)
  process.exit(outcome.ok ? 0 : 1)
}
