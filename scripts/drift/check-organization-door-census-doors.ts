/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `Organization Door Census`, part C: the read and write doors
 * (`scripts/drift/check-organization-door-census.ts` runs it beside parts A and
 * B, and holds the entry point and the skip flag).
 *
 * WHY
 * ---
 * A statement written through the statement builder (`tenant-relation.ts`)
 * cannot forget whose records it may touch: it does not typecheck. A module
 * that names a table WITHOUT the builder says nothing about it, so this
 * asks every such module for a row.
 *
 * THE CONTRACT
 * ------------
 * Every module of `src/` that reaches an app table outside the builder, or an
 * engine table carrying an organisation (`organization-door-reach.ts` says how
 * each is read), is one of:
 *
 * - a row of the registry `specs/tables/permissions/organization-doors.ts`;
 * - a **part** of a row that is `outside`: a module nothing else runs. A part of
 *   a `matrix` row is NOT covered by it, since the step that drives the door may
 *   never reach that statement;
 * - in one of the `outsideAreas` of `scripts/baselines/organization-doors.json`:
 *   the directories holding only what builds the database, each with its reason;
 * - a row of `unjudged` in the same file: a module nobody has judged yet, dated,
 *   with who owes the judgement and the tables it reaches. It may only shrink: a
 *   module that reaches a table its row does not name, a row that no longer
 *   applies, and a list longer than {@link UNJUDGED_CEILING} are findings.
 *
 * Importing the builder excuses the tables named through it and no other: a
 * module that limits one statement and names a second table itself is asked for.
 *
 * Every use of `beyondOrganizations` or of `NEUTRAL_REACH`, which limit a
 * statement or a whole program to no organisation, is declared in the same file
 * with its reason and its count.
 *
 * And the registry holds its own header: a `handler` exists and is on one row;
 * a `matrix` row's criterion opens a `test.step` of the spec its id names, or of
 * the spec `provenElsewhere` names for it: one that starts an app of several
 * organisations, where the step is in a live `@regression`, the only tier a sweep
 * runs, and the criterion's own test is no fixme. A criterion whose id names a
 * matrix spec may be proven in a spec beside that one (a story holds fifty
 * criteria, and an id never changes), as long as one of the two proves it, never
 * both; a `deferred` or
 * an `outside` row says its reason; every engine table judged
 * `own`, `through` or `record` is named by a row, or waits under `unnamedTables`.
 *
 * NOT COVERED: a door above the statement (a route, a use-case) that hands a
 * wrong organisation to a right statement, which only the matrix proves; a
 * relation built from a fixed name in another module; whether a registry row's
 * reason is true.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import * as Schema from 'effect/Schema'
import { ORGANIZATION_DOORS } from '../../specs/tables/permissions/organization-doors'
import { readBaseline } from '../lib/drift/baseline'
import { runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, type FloorAssertion } from '../lib/drift/floors'
import {
  BUILDER_MODULE,
  NAMING_MODULES,
  builderUseOf,
  importersOf,
  reachOf,
  selectorsIn,
  withParts,
  type BuilderUse,
  type DoorReach,
  type DoorSource,
  type EngineNames,
} from '../lib/drift/organization-door-reach'
import { REPO_ROOT, excludeRuntimeArtefacts, walkSync } from '../lib/drift/walk'
import { toPosixPath } from '../lib/posix-path'
import { MATRIX_SPECS, proofFailures } from './check-organization-door-census-proofs'
import { stepIdsIn } from './check-row-level-door-census'
import type { OrganizationDoor } from '../../specs/tables/permissions/organization-doors'

const CHECK = 'check-organization-door-census'

export const DOORS_REGISTRY = 'specs/tables/permissions/organization-doors.ts'
export const DOORS_PATH = 'scripts/baselines/organization-doors.json'

/**
 * The most modules `unjudged` may hold: none. It is not raised: a new door is
 * judged when it is written.
 */
export const UNJUDGED_CEILING = 0

/** How an app table is written in a row: which one it is depends on the configuration. */
export const APP_TABLES = 'app tables'

/** What is waited for, since when, and from whom. */
const debt = {
  since: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/)),
  owner: Schema.String,
  owes: Schema.String,
}

const unjudgedGroup = Schema.Struct({
  ...debt,
  modules: Schema.Record(Schema.String, Schema.Array(Schema.String)),
})

const doorsFileSchema = Schema.Struct({
  $comment: Schema.String,
  beyondOrganizations: Schema.Record(
    Schema.String,
    Schema.Struct({ uses: Schema.Finite, reason: Schema.String })
  ),
  outsideAreas: Schema.Record(Schema.String, Schema.String),
  unnamedTables: Schema.Record(Schema.String, Schema.Struct(debt)),
  unjudged: Schema.Record(Schema.String, unjudgedGroup),
  provenElsewhere: Schema.Record(Schema.String, Schema.String),
})
export type DoorsFile = typeof doorsFileSchema.Type

/** What the tree does, read once: judging it twice (see the removal proof) parses nothing again. */
export interface DoorFacts {
  readonly modules: ReadonlySet<string>
  readonly importers: ReadonlyMap<string, ReadonlySet<string>>
  readonly reaching: ReadonlyMap<string, readonly string[]>
  readonly uses: ReadonlyMap<string, BuilderUse>
}

export interface DoorCensusInput {
  readonly facts: DoorFacts
  /** The engine tables a registry row must name. */
  readonly namedTables: readonly string[]
  readonly registry: readonly OrganizationDoor[]
  readonly file: Omit<DoorsFile, '$comment'>
  /** The criteria opening a `test.step`, by the infix of {@link MATRIX_SPECS}. */
  readonly steps: ReadonlyMap<string, ReadonlySet<string>>
  /** The text of each spec `provenElsewhere` names; one that is gone has none. */
  readonly specs: ReadonlyMap<string, string>
  readonly ceiling: number
}

export interface DoorCensus {
  readonly failures: readonly string[]
  /** Reaching modules covered as a part of an `outside` row. */
  readonly parts: readonly string[]
  /** Reaching modules covered by an outside area. */
  readonly inAreas: readonly string[]
  readonly builderImporters: readonly string[]
  readonly beyondUses: number
  readonly unjudged: number
}

const FIX = `give it a row in ${DOORS_REGISTRY}, or name its tables through the statement builder`

const tablesOf = (reach: DoorReach): readonly string[] => [
  ...(reach.app.length === 0 ? [] : [APP_TABLES]),
  ...reach.engine,
]

const blank = (text: string | undefined): boolean => text === undefined || text.trim() === ''

/** The proofs named outside the matrix: each holds, and a `matrix` row stands on it. */
const elsewhereFailures = (input: DoorCensusInput): readonly string[] =>
  Object.entries(input.file.provenElsewhere).flatMap(([criterion, spec]) => [
    ...proofFailures(criterion, spec, input),
    ...(input.registry.some((door) => door.coverage === 'matrix' && door.criterion === criterion)
      ? []
      : [`${criterion}: provenElsewhere, and no matrix row names it: remove it`]),
  ])

/** What the header of the registry promises of one row. */
const rowFailures = (
  door: OrganizationDoor,
  { steps, file }: Pick<DoorCensusInput, 'steps' | 'file'>
): readonly string[] => {
  const at = `${door.handler} (${door.kind}, ${door.coverage})`
  if (door.coverage === 'matrix') {
    const { criterion } = door
    if (criterion === undefined) return [`${at}: a matrix row names no criterion`]
    const family = [...steps].find(([infix]) => criterion.includes(infix))
    return [
      ...(family?.[1].has(criterion) === true || file.provenElsewhere[criterion] !== undefined
        ? []
        : [
            `${at}: ${criterion} opens no test.step of ${MATRIX_SPECS[family?.[0] ?? ''] ?? `a matrix spec, and is not under provenElsewhere in ${DOORS_PATH}`}`,
          ]),
    ]
  }
  return [
    ...(blank(door.reason) ? [`${at}: the row carries no reason`] : []),
    ...(door.criterion === undefined ? [] : [`${at}: only a matrix row names a criterion`]),
  ]
}

const registryFailures = (
  input: DoorCensusInput,
  known: ReadonlySet<string>
): readonly string[] => {
  const { registry, namedTables, file } = input
  const rows = Map.groupBy(registry, (door) => door.handler)
  const named = new Set(registry.flatMap((door) => door.tables ?? []))
  return [
    ...registry.flatMap((door) => rowFailures(door, input)),
    ...elsewhereFailures(input),
    ...[...rows].flatMap(([handler, doors]) => [
      ...(known.has(handler) ? [] : [`${handler}: a registry row for a module that is gone`]),
      ...(doors.length === 1 ? [] : [`${handler}: on ${doors.length} rows of the registry`]),
    ]),
    ...namedTables
      .filter((table) => !named.has(table) && file.unnamedTables[table] === undefined)
      .map((table) => `${table}: an engine table held to one organisation that no row names`),
    ...[...named]
      .filter((table) => !namedTables.includes(table))
      .map((table) => `${table}: named by a row, and not a table held to one organisation`),
    ...Object.keys(file.unnamedTables)
      .filter((table) => named.has(table) || !namedTables.includes(table))
      .map((table) => `${table}: under unnamedTables, and no longer waits for a row: remove it`),
  ]
}

const beyondFailures = (
  uses: ReadonlyMap<string, number>,
  declared: DoorsFile['beyondOrganizations']
): readonly string[] => [
  ...[...uses]
    .filter(([path, count]) => declared[path]?.uses !== count)
    .map(
      ([path, count]) =>
        `${path}: limits ${count} statement(s) to no organisation, ${declared[path]?.uses ?? 0} declared in ${DOORS_PATH}`
    ),
  ...Object.entries(declared).flatMap(([path, { reason }]) => [
    ...(uses.has(path)
      ? []
      : [`${path}: declared beyond organisations, and no longer is: remove it`]),
    ...(blank(reason) ? [`${path}: declared beyond organisations with no reason`] : []),
  ]),
]

const unjudgedFailures = (
  reaching: ReadonlyMap<string, readonly string[]>,
  covered: (path: string) => boolean,
  input: DoorCensusInput
): readonly string[] => {
  const groups = Object.entries(input.file.unjudged)
  const rows = groups.flatMap(([, group]) => Object.entries(group.modules))
  const listed = new Map(rows)
  return [
    ...groups.flatMap(([name, group]) =>
      blank(group.owner) || blank(group.owes)
        ? [`${name}: a group of unjudged modules says who owes what`]
        : []
    ),
    ...(rows.length === listed.size ? [] : ['unjudged: a module is on two groups']),
    ...(rows.length > input.ceiling
      ? [`unjudged: ${rows.length} modules, more than the ${input.ceiling} it may hold`]
      : []),
    ...[...reaching].flatMap(([path, tables]) => {
      if (covered(path)) return []
      const row = listed.get(path)
      if (row === undefined) return [`${path}: reaches ${tables.join(', ')} and is no door: ${FIX}`]
      const further = tables.filter((table) => !row.includes(table))
      return further.length === 0
        ? []
        : [`${path}: now reaches ${further.join(', ')} too, and is not judged yet: ${FIX}`]
    }),
    ...rows.flatMap(([path, tables]) => {
      const reached = reaching.get(path)
      if (reached === undefined)
        return [`${path}: unjudged, and reaches nothing any more: remove it`]
      if (covered(path)) return [`${path}: unjudged, and covered by the registry: remove it`]
      return tables
        .filter((table) => !reached.includes(table))
        .map((table) => `${path}: no longer reaches ${table}: remove it from the row`)
    }),
  ]
}

/** Read every non-test module under `src/`. */
export const factsOf = (
  sources: readonly DoorSource[],
  names: Omit<EngineNames, 'selectors'>
): DoorFacts => {
  const selectors = new Map(
    sources
      .map((source) => [source.path, selectorsIn(source, names.objects)] as const)
      .filter(([, exported]) => exported.size > 0)
  )
  const reaching = new Map(
    sources
      .map((source) => [source.path, tablesOf(reachOf(source, { ...names, selectors }))] as const)
      .filter(([, tables]) => tables.length > 0)
  )
  return {
    modules: new Set(sources.map((source) => source.path)),
    importers: importersOf(sources),
    reaching,
    uses: new Map(sources.map((source) => [source.path, builderUseOf(source)] as const)),
  }
}

/** Part C over any tree. Pure; failures come out sorted. */
export const censusDoors = (input: DoorCensusInput): DoorCensus => {
  const { facts, registry } = input
  const { reaching } = facts
  const uses = [...facts.uses]
  const outside = new Set(
    registry.filter((door) => door.coverage === 'outside').map((door) => door.handler)
  )
  const answeringNobody = withParts(outside, facts.importers)
  const handlers = new Set(registry.map((door) => door.handler))
  const areas = Object.keys(input.file.outsideAreas)
  const areaOf = (path: string): string | undefined => areas.find((area) => path.startsWith(area))
  const listed = (path: string): boolean => handlers.has(path) || answeringNobody.has(path)
  const covered = (path: string): boolean => listed(path) || areaOf(path) !== undefined
  const areasInUse = new Set([...reaching.keys()].map(areaOf))

  const beyond = new Map(
    uses.filter(([, use]) => use.beyond > 0).map(([path, use]) => [path, use.beyond] as const)
  )
  return {
    failures: [
      ...registryFailures(input, facts.modules),
      ...beyondFailures(beyond, input.file.beyondOrganizations),
      ...uses
        .filter(([, use]) => use.unreadable)
        .map(
          ([path]) =>
            `${path}: takes the statement builder whole, hands it on or makes its dialect by a cast: import what it needs from ${BUILDER_MODULE} by name`
        ),
      ...areas
        .filter((area) => !areasInUse.has(area) || blank(input.file.outsideAreas[area]))
        .map((area) => `${area}: an outside area reaching nothing, or with no reason: remove it`),
      ...unjudgedFailures(reaching, covered, input),
    ].toSorted(),
    parts: [...reaching.keys()].filter((path) => !handlers.has(path) && answeringNobody.has(path)),
    inAreas: [...reaching.keys()].filter((path) => !listed(path) && covered(path)),
    builderImporters: uses.filter(([, use]) => use.imports).map(([path]) => path),
    beyondUses: [...beyond.values()].reduce((sum, count) => sum + count, 0),
    unjudged: Object.values(input.file.unjudged).reduce(
      (sum, group) => sum + Object.keys(group.modules).length,
      0
    ),
  }
}

// =============================================================================
// Canaries
// =============================================================================

const PROBE = 'src/infrastructure/database/probe.ts'
const PROBE_STEP = 'APP-TABLES-ORGANIZATION-ISOLATION-001'
const SCHEMA_IMPORT = "import { runs } from '@/infrastructure/database/drizzle/schema/runs'\n"
const BUILDER_IMPORT = (names: string): string =>
  `import { ${names} } from '@/infrastructure/database/table-queries/statement/tenant-relation'\n`

export const NO_FILE: DoorCensusInput['file'] = {
  beyondOrganizations: {},
  outsideAreas: {},
  unnamedTables: {},
  unjudged: {},
  provenElsewhere: {},
}

/** A tree of one door on the registry, plus what a probe adds to it. */
export const probeTree = (
  text: string,
  more: Partial<DoorCensusInput> & { readonly others?: readonly DoorSource[] } = {}
): DoorCensusInput => {
  const { others = [], ...rest } = more
  return {
    facts: factsOf([{ path: PROBE, text }, ...others], {
      objects: new Map([['runs', 'system.runs']]),
      limited: new Set(['system.runs']),
    }),
    namedTables: [],
    registry: [],
    file: NO_FILE,
    steps: new Map([['-ORGANIZATION-ISOLATION-', new Set([PROBE_STEP])]]),
    specs: new Map(),
    ceiling: 1,
    ...rest,
  }
}

const row = (fields: Partial<OrganizationDoor>): OrganizationDoor => ({
  kind: 'records-list',
  handler: PROBE,
  coverage: 'matrix',
  criterion: PROBE_STEP,
  ...fields,
})

const OUTSIDE = row({ coverage: 'outside', criterion: undefined, reason: 'probe' })
/** A criterion whose id names a matrix spec, proven in the spec beside it. */
export const SPLIT_STEP = 'APP-TABLES-ORGANIZATION-ISOLATION-002'
export const SPLIT_SPEC = 'specs/tables/permissions/organization-people.spec.ts'

/** A live regression over an app of several organisations, opening the step of `criterion`. */
export const probeProof = (criterion: string): string =>
  `test('X-REGRESSION', { tag: ['@regression'] }, async ({ startTenantApp }) => {\ntest.step('${criterion}: x')\n})\n`

/** A door proven by `spec`, whose text is `text`, and not by a matrix spec. */
export const probeProvenElsewhere = (
  text: string,
  { criterion = 'API-KEYS-030', spec = 'specs/keys.spec.ts' } = {}
): DoorCensusInput =>
  probeTree(BARE_READ, {
    registry: [row({ criterion })],
    file: { ...NO_FILE, provenElsewhere: { [criterion]: spec } },
    specs: new Map([[spec, text]]),
  })

const BARE_READ = 'const q = sql`SELECT * FROM ${tableIdentifier(name)}`\n'

export const DOOR_CANARIES: readonly Canary<DoorCensusInput>[] = [
  {
    name: 'a read naming an app table by itself',
    input: probeTree(BARE_READ),
    expect: 'flag',
    why: 'The next module that goes round the statement builder would pass unseen, which is what this part exists for.',
  },
  {
    name: 'the same read with the name kept in a constant',
    input: probeTree(
      'const relation = sql.identifier(sanitize(name))\nconst q = sql`UPDATE ${relation} SET x = 1`\n'
    ),
    expect: 'flag',
    why: 'Naming the table one line above the statement would hide it, and half the tree writes it so.',
  },
  {
    name: 'a second table joined beside a limited one',
    input: probeTree(
      `${BUILDER_IMPORT('tenantRelation as limited')}const q = sql\`SELECT * FROM \${limited(d, a)} JOIN \${tableIdentifier(b)} ON 1 = 1\`\n`
    ),
    expect: 'flag',
    why: 'Importing the builder for one table would excuse every other table of the module.',
  },
  {
    name: 'an engine table by its Drizzle object',
    input: probeTree(`${SCHEMA_IMPORT}const q = db.select().from(runs)\n`),
    expect: 'flag',
    why: 'Most engine tables are read this way, so nearly every door on them would be lost.',
  },
  {
    name: 'an engine table by its name',
    input: probeTree("const q = sql`DELETE FROM ${dialect.sql.systemTableRef('runs')}`\n"),
    expect: 'flag',
    why: 'Hand-written statements on the engine tables would be lost.',
  },
  {
    name: 'an engine table by an identifier, handed out by a helper',
    input: probeTree(
      "import { runsOf } from './naming'\nconst q = sql`SELECT * FROM ${runsOf(dialect)}`\n",
      {
        others: [
          {
            path: 'src/infrastructure/database/naming.ts',
            text: "export const runsOf = (d) => d.kind === 'sqlite' ? sql`${sql.identifier('system_runs')}` : sql`${sql.identifier('system')}.${sql.identifier('runs')}`\n",
          },
        ],
        file: {
          ...NO_FILE,
          unjudged: {
            probe: {
              ...{ since: '2026-12-23', owner: 'x', owes: 'y' },
              modules: { 'src/infrastructure/database/naming.ts': ['system.runs'] },
            },
          },
        },
      }
    ),
    expect: 'flag',
    why: 'Nine modules read the access grants, the outbox or the search index this way, and none was seen.',
  },
  {
    name: 'an undeclared statement limited to nobody',
    input: probeTree(`${BUILDER_IMPORT('beyondOrganizations as open')}const d = open(dialect)\n`),
    expect: 'flag',
    why: 'A statement could be typed as limited and be limited to no organisation, under another name.',
  },
  {
    name: 'a part of a matrix row',
    input: probeTree(BARE_READ, {
      others: [
        { path: 'src/infrastructure/database/door.ts', text: "import { q } from './probe'\n" },
      ],
      registry: [row({ handler: 'src/infrastructure/database/door.ts' })],
    }),
    expect: 'flag',
    why: 'A driven door would vouch for every statement behind it, driven or not.',
  },
  {
    name: 'an unjudged module reaching a further table',
    input: probeTree(`${SCHEMA_IMPORT}${BARE_READ}const r = db.select().from(runs)\n`, {
      file: {
        ...NO_FILE,
        unjudged: {
          probe: { since: '2026-12-23', owner: 'x', owes: 'y', modules: { [PROBE]: [APP_TABLES] } },
        },
      },
    }),
    expect: 'flag',
    why: 'A module waiting to be judged could reach anything while it waits.',
  },
  {
    name: 'a matrix row whose step is gone',
    input: probeTree(BARE_READ, {
      registry: [row({ criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-999' })],
    }),
    expect: 'flag',
    why: 'A row could claim a proof no spec holds.',
  },
  {
    name: 'a proof elsewhere whose step is gone',
    input: probeProvenElsewhere("startTenantApp\ntest('API-KEYS-030: x')\n"),
    expect: 'flag',
    why: 'A spec outside the matrix would be believed on its name alone.',
  },
  {
    name: 'a proof elsewhere that holds',
    input: probeProvenElsewhere(probeProof('API-KEYS-030')),
    expect: 'silent',
    why: 'A door its own domain already drives would need its test written twice.',
  },
  {
    name: 'a criterion of a matrix family proven beside its matrix spec',
    input: probeProvenElsewhere(probeProof(SPLIT_STEP), {
      criterion: SPLIT_STEP,
      spec: SPLIT_SPEC,
    }),
    expect: 'silent',
    why: 'A story past fifty criteria could not be split: its ids never change, and their rows name them.',
  },
  {
    name: 'a proof whose regression is a fixme',
    input: probeProvenElsewhere(probeProof(SPLIT_STEP).replace("test('X", "test.fixme('X"), {
      criterion: SPLIT_STEP,
      spec: SPLIT_SPEC,
    }),
    expect: 'flag',
    why: 'A spec split off with its regression still off would prove its rows with a step nobody runs.',
  },
  {
    name: 'a proof claimed in two specs',
    input: probeProvenElsewhere(probeProof(PROBE_STEP), {
      criterion: PROBE_STEP,
      spec: SPLIT_SPEC,
    }),
    expect: 'flag',
    why: 'An entry left behind would keep vouching for a row after the step it names has moved or gone.',
  },
  {
    name: 'a statement through the builder',
    input: probeTree(
      `${BUILDER_IMPORT('tenantTarget, andWritableWithinReach')}const q = sql\`UPDATE \${tenantTarget(d, t)} SET x = 1 WHERE \${tableIdentifier(t)}.id = 1\${andWritableWithinReach(d, t)}\`\n`
    ),
    expect: 'silent',
    why: 'The finished shape would be refused, column qualifiers included.',
  },
  {
    name: 'a part of an outside row',
    input: probeTree(BARE_READ, {
      others: [
        { path: 'src/infrastructure/database/sweep.ts', text: "import { q } from './probe'\n" },
      ],
      registry: [{ ...OUTSIDE, handler: 'src/infrastructure/database/sweep.ts' }],
    }),
    expect: 'silent',
    why: 'Splitting a sweep in two files would ask for a second row.',
  },
  {
    name: 'a table taken for its type, and a message in capitals',
    input: probeTree(
      `${SCHEMA_IMPORT}type Run = typeof runs.$inferSelect\nconst q = sql\`SELECT 1 WHERE a IS DISTINCT FROM \${b}\`\n`
    ),
    expect: 'silent',
    why: 'Modules that read nothing would crowd the list until nobody read it.',
  },
]

// =============================================================================
// The run
// =============================================================================

/** What the census already read, which part C is told rather than reading again. */
export interface EngineTableFacts {
  readonly sources: readonly DoorSource[]
  readonly objects: ReadonlyMap<string, string>
  readonly verdicts: ReadonlyMap<string, string>
}

/** Every module of `src/` a door or a writer may live in. */
export const readDoorSources = (root: string): readonly DoorSource[] =>
  walkSync({
    root: join(root, 'src'),
    extensions: ['.ts', '.tsx'],
    excludeTests: true,
    filter: (absolute) =>
      !absolute.endsWith('.d.ts') &&
      !absolute.includes('.generated.') &&
      !absolute.includes('__fixtures__') &&
      excludeRuntimeArtefacts(absolute),
  }).map((absolute) => ({
    path: toPosixPath(relative(root, absolute)),
    text: readFileSync(absolute, 'utf8'),
  }))

const readSteps = (): ReadonlyMap<string, ReadonlySet<string>> =>
  new Map(
    Object.entries(MATRIX_SPECS).map(([infix, spec]) => [
      infix,
      stepIdsIn(readFileSync(join(REPO_ROOT, spec), 'utf8')),
    ])
  )

const keysJudged = (facts: EngineTableFacts, verdicts: readonly string[]): readonly string[] =>
  [...facts.verdicts].filter(([, verdict]) => verdicts.includes(verdict)).map(([key]) => key)

/** The registry rows the reading itself sees reaching a table: each must be missed when it is gone. */
const missedWithoutTheirRow = (input: DoorCensusInput): readonly string[] => {
  const seen = input.registry
    .map((door) => door.handler)
    .filter((handler) => input.facts.reaching.has(handler))
  const without = censusDoors({ ...input, registry: [] })
  const flagged = new Set(without.failures.map((failure) => failure.split(':')[0]))
  const silent = seen.filter((handler) => !flagged.has(handler))
  if (silent.length > 0) {
    throw new Error(
      `${CHECK}: ${silent.join(', ')} reach a table and raise nothing when their registry row is removed, so a door nobody listed would pass too.`
    )
  }
  return seen
}

/** What the reading must have seen for its silence to mean anything. */
export const doorFloors = (
  input: DoorCensusInput,
  census: DoorCensus,
  proven: number
): readonly FloorAssertion[] => {
  const reachingWith = (test: (table: string) => boolean): number =>
    [...input.facts.reaching.values()].filter((tables) => tables.some(test)).length
  return [
    {
      check: CHECK,
      name: 'module(s) of src/ read for doors',
      actual: input.facts.modules.size,
      min: 5000,
      why: 'The walk collapsed, so "every module that reaches a table is listed" would hold over nothing.',
    },
    {
      check: CHECK,
      name: 'importer(s) of the statement builder',
      actual: census.builderImporters.length,
      min: 30,
      why: 'The builder moved or its imports stopped resolving, so nothing says what goes through it.',
    },
    {
      check: CHECK,
      name: 'module(s) naming an app table themselves',
      actual: reachingWith((table) => table === APP_TABLES),
      min: 20,
      why: 'The engine always names some tables itself (its migrations do), so near zero means the reading went blind.',
    },
    {
      check: CHECK,
      name: 'module(s) reaching an engine table that carries an organisation',
      actual: reachingWith((table) => table !== APP_TABLES),
      min: 60,
      why: 'Each of those tables has at least its repository, so near zero means their objects or names stopped resolving.',
    },
    {
      check: CHECK,
      name: 'registry row(s) proven to be missed when removed',
      actual: proven,
      min: 15,
      why: 'The removal proof ran over too few doors to say an unlisted one would be found.',
    },
    ...[...input.steps].map(([infix, ids]) => ({
      check: CHECK,
      name: `criteria opening a test.step in ${MATRIX_SPECS[infix]}`,
      actual: ids.size,
      min: 10,
      why: 'The step titles stopped being read, so no matrix row could be proven.',
    })),
  ]
}

export const runDoorCensus = (
  engine: EngineTableFacts,
  root: string = REPO_ROOT
): { readonly failures: readonly string[]; readonly census: readonly string[] } => {
  runCanaries(CHECK, DOOR_CANARIES, (input) => censusDoors(input).failures.length > 0)
  const gone = NAMING_MODULES.filter((path) => !existsSync(join(root, path)))
  if (gone.length > 0) {
    throw new Error(
      `${CHECK}: ${gone.join(', ')} moved, so the tables named through it are no longer recognised: repoint NAMING_MODULES`
    )
  }
  const file = readBaseline(join(REPO_ROOT, DOORS_PATH), doorsFileSchema, {
    check: CHECK,
    updateCommand: 'git log -- scripts/baselines (hand-written: restore it, never regenerate it)',
  })
  const input: DoorCensusInput = {
    facts: factsOf(engine.sources, {
      objects: engine.objects,
      limited: new Set(keysJudged(engine, ['own', 'through'])),
    }),
    namedTables: keysJudged(engine, ['own', 'through', 'record']),
    registry: ORGANIZATION_DOORS,
    file,
    steps: readSteps(),
    specs: new Map(
      [...new Set(Object.values(file.provenElsewhere))]
        .filter((spec) => existsSync(join(REPO_ROOT, spec)))
        .map((spec) => [spec, readFileSync(join(REPO_ROOT, spec), 'utf8')])
    ),
    ceiling: UNJUDGED_CEILING,
  }
  const census = censusDoors(input)
  const provenRows = missedWithoutTheirRow(input)
  assertFloors(doorFloors(input, census, provenRows.length))
  const by = (coverage: OrganizationDoor['coverage']): number =>
    ORGANIZATION_DOORS.filter((door) => door.coverage === coverage).length
  return {
    failures: census.failures,
    census: [
      `${input.facts.reaching.size} module(s) reaching what a customer keeps: ${provenRows.length} on the registry, ${census.parts.length} part(s) of an outside row, ${census.inAreas.length} building the database, ${census.unjudged} not judged yet (ceiling ${UNJUDGED_CEILING})`,
      `registry: ${by('matrix')} matrix / ${by('deferred')} deferred / ${by('outside')} outside; ${Object.keys(file.provenElsewhere).length} criteria proven in another spec than the two of the matrix`,
      `${census.builderImporters.length} importer(s) of the statement builder, ${census.beyondUses} declared use(s) limited to no organisation`,
    ],
  }
}
