/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What `bun run coverage:figures --check` refuses in a coverage record and in the library
 * index: the rules of `docs/user-stories/template-apps/README.md` ("What a check refuses",
 * "The library index"), each as a sentence naming the row to fix.
 *
 * Pure: the spec index, the vendor list and the existence of a path are handed in, so the
 * check runs the same on a contributor's record, on a canary and in a test.
 */

import {
  COVERAGE_COLUMNS,
  FREQUENCY_WEIGHT,
  coverageFigures,
  listCell,
  outOfScopeFamily,
  unmetDuties,
  weigh,
  type CoverageRecord,
  type FeatureRow,
} from '../lib/coverage-record'
import {
  DASH,
  HOST_FAMILIES,
  OUT_OF_SCOPE_FAMILIES,
  RECORD_AREAS,
  evidenceSpecIds,
  readMarkedTable,
  templateFamilyPrefix,
} from '../lib/template-record'
import { vendorInSentence, type TemplateVendor } from '../lib/template-vendors'
import type { SpecIndex } from '../lib/spec-index'

/** What the check reads outside the record. */
export interface CoverageCheckContext {
  /** The template's slug: the name of the record's folder. */
  readonly slug: string
  readonly specs: SpecIndex
  readonly vendors: readonly TemplateVendor[]
  /** Whether a path exists in the engine repository. */
  readonly exists: (path: string) => boolean
  /**
   * The names of a template's spec directories, each the key of its spec-id family: `notion`
   * for a template still named after that tool, else the slug itself.
   */
  readonly specDirsOf: (slug: string) => readonly string[]
}

const TOOL_KEY = /^[a-z0-9-]+$/
const oneOf = (value: string, allowed: readonly string[]): boolean => allowed.includes(value)

const isDate = (value: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString().startsWith(value)

const repeated = (values: readonly string[]): readonly string[] => [
  ...new Set(values.filter((value, index) => values.indexOf(value) !== index)),
]

/** The items of a list cell no table declares; an item emptied by a double space reads as `''`. */
const undeclared = (cell: string, declared: readonly string[]): readonly string[] =>
  listCell(cell)
    .filter((item) => !declared.includes(item))
    .map((item) => (item === '' ? '(a double space)' : item))

const isSpecId = (token: string): boolean => evidenceSpecIds(token)[0] === token

/** The spec ids of a list cell that open no GREEN `test(`, as messages. */
const notGreen = (cell: string, specs: SpecIndex): readonly string[] =>
  listCell(cell)
    .filter(isSpecId)
    .filter((id) => specs.titled.get(id) !== 'green')
    .map((id) => {
      const kind = specs.titled.get(id)
      return `Evidence cites \`${id}\`, ${kind === undefined ? 'which titles no test' : `a test.${kind}`}: a spec id is evidence only when GREEN`
    })

// =============================================================================
// The four short tables
// =============================================================================

/** A finding on one row of a short table. */
const at = (row: { readonly line: number }, name: string, problem: string): string =>
  `${name} (line ${row.line}): ${problem}`

const shortTables = (record: CoverageRecord, specs: SpecIndex): readonly string[] => {
  const keys = record.tools.map((tool) => tool.cells.Key)
  return [
    ...record.tools.flatMap((row) => [
      ...(TOOL_KEY.test(row.cells.Key) ? [] : [at(row, row.cells.Key, 'a Key is `[a-z0-9-]+`')]),
      ...(oneOf(row.cells.Import, ['yes', 'no'])
        ? []
        : [at(row, row.cells.Key, `Import \`${row.cells.Import}\` is not yes or no`)]),
    ]),
    ...record.sources.flatMap((row) => [
      ...(/^S\d+$/.test(row.cells.ID) ? [] : [at(row, row.cells.ID, 'a source ID is S1, S2…')]),
      // `—` is an official page that says what the law asks: no tool's.
      ...(oneOf(row.cells.Tool, [...keys, DASH])
        ? []
        : [
            at(
              row,
              row.cells.ID,
              `Tool \`${row.cells.Tool}\` is not a key of the tools table, nor \`${DASH}\``
            ),
          ]),
      ...(/^https?:\/\/\S+$/.test(row.cells.URL)
        ? []
        : [at(row, row.cells.ID, `\`${row.cells.URL}\` is not a URL`)]),
      ...(isDate(row.cells.Read) || /^unread: \S/.test(row.cells.Read)
        ? []
        : [
            at(
              row,
              row.cells.ID,
              `Read \`${row.cells.Read}\` is neither a date (YYYY-MM-DD) nor \`unread: <reason>\``
            ),
          ]),
    ]),
    ...record.problems.flatMap((row) => [
      ...(/^P\d+$/.test(row.cells.ID) ? [] : [at(row, row.cells.ID, 'a problem ID is P1, P2…')]),
      ...(listCell(row.cells.Tools).length > 0
        ? []
        : [at(row, row.cells.ID, 'Tools names no tool the problem was read about')]),
      ...undeclared(row.cells.Tools, keys).map((key) =>
        at(row, row.cells.ID, `Tools names \`${key}\`, not a key of the tools table`)
      ),
      ...(row.cells.Frequency in FREQUENCY_WEIGHT
        ? []
        : [
            at(
              row,
              row.cells.ID,
              `Frequency \`${row.cells.Frequency}\` is not one of ${Object.keys(FREQUENCY_WEIGHT).join(', ')}`
            ),
          ]),
    ]),
    ...record.jobs.flatMap((row) => {
      const { ID, Works, Evidence } = row.cells
      const owed =
        Works === 'Y' && !listCell(Evidence).some(isSpecId)
          ? ['reads Y with no spec id in Evidence']
          : Works === 'N' && Evidence !== DASH
            ? [`reads N, so its Evidence is \`${DASH}\``]
            : []
      return [
        ...(/^J\d+$/.test(ID) ? [] : ['a job ID is J1, J2…']),
        ...(oneOf(Works, ['Y', 'N']) ? [] : [`Works \`${Works}\` is not Y or N`]),
        ...owed,
        ...listCell(Evidence)
          .filter((token) => !isSpecId(token))
          .map((token) => `Evidence holds \`${token}\`, which is not a spec id`),
        ...notGreen(Evidence, specs),
      ].map((problem) => at(row, ID, problem))
    }),
  ]
}

/** A duty's `Source`: source ids separated by single spaces, then an optional `; note`. */
const DUTY_SOURCE = /^(S\d+(?: S\d+)*)(?:; \S.*)?$/

/** Where a duty was read: official pages, which the sources table holds under the tool `—`. */
const dutySourceViolations = (cell: string, record: CoverageRecord): readonly string[] => {
  const ids = DUTY_SOURCE.exec(cell)?.[1]?.split(' ')
  if (ids === undefined) {
    return [`Source \`${cell}\` is not source ids (\`S12 S13\`), then an optional \`; <note>\``]
  }
  return [
    ...ids.flatMap((id) => {
      const source = record.sources.find((candidate) => candidate.cells.ID === id)
      if (source === undefined) return [`Source names \`${id}\`, which is not a source`]
      return source.cells.Tool === DASH
        ? []
        : [
            `Source names \`${id}\`, a page of \`${source.cells.Tool}\` and not an official one (Tool \`${DASH}\`)`,
          ]
    }),
    ...repeated(ids).map((id) => `Source names \`${id}\` twice`),
  ]
}

/** What the law asks of the job: every cell filled, and a plain Y or N. */
const dutyViolations = (record: CoverageRecord): readonly string[] =>
  (record.duties ?? []).flatMap((row) => {
    const { ID, Duty, Country, Source, Met } = row.cells
    const how = row.cells['How the template holds it, or what is missing']
    return [
      ...(/^DUTY-\d{2,}$/.test(ID) ? [] : ['a duty ID is DUTY-01, DUTY-02…']),
      ...(Duty === DASH ? ['Duty does not say what the law asks'] : []),
      ...(/^[A-Z]{2}(?: [A-Z]{2})*$/.test(Country)
        ? []
        : [`Country \`${Country}\` is not two capital letters (\`FR\`, \`EU\`)`]),
      ...dutySourceViolations(Source, record),
      ...(oneOf(Met, ['Y', 'N']) ? [] : [`Met \`${Met}\` is not Y or N`]),
      ...(how === DASH ? ['the last cell says neither how it is held nor what is missing'] : []),
    ].map((problem) => at(row, ID, problem))
  })

// =============================================================================
// The features table
// =============================================================================

const RANK: Readonly<Record<string, number>> = { N: 0, P: 1, F: 2, Y: 2 }
const GRADING = ['Engine', 'Template', 'Import', 'Evidence', 'Gap'] as const

/** A row the grading pass has not reached: every grading cell still `—`. */
const isUngraded = (row: FeatureRow): boolean =>
  !oneOf(row.cells.Scope, ['out', 'withdrawn']) &&
  GRADING.every((column) => row.cells[column] === DASH)

/** The items of a list cell no table declares, as findings. */
const undeclaredIn = (
  column: string,
  cell: string,
  declared: readonly string[],
  what: string
): readonly string[] =>
  undeclared(cell, declared).map((item) => `${column} names \`${item}\`, which is not ${what}`)

/** What a row takes from the study: its job, tools, sources, problems, and what they derive. */
const studyViolations = (
  row: FeatureRow,
  record: CoverageRecord,
  vendors: readonly TemplateVendor[]
): readonly string[] => {
  const { ID, Feature, Job, Tools, Src, Problems, Weight, Scope } = row.cells
  const keys = record.tools.map((tool) => tool.cells.Key)
  const having = listCell(Tools)
  const cited = listCell(Src)
  const inOrder = keys.filter((key) => having.includes(key))
  const area = /^([A-Z]+)-\d{2,}$/.exec(ID)?.[1]
  const vendor = vendorInSentence(Feature, vendors)
  const derived = weigh(row, record)
  const weight = oneOf(derived.scope, ['out', 'withdrawn']) ? DASH : String(derived.weight)
  return [
    ...(area !== undefined && oneOf(area, RECORD_AREAS)
      ? []
      : ['the ID is not `<AREA>-<NN>` with a known area']),
    ...(vendor === undefined ? [] : [`Feature names the vendor ${vendor}`]),
    ...(Job === DASH || record.jobs.some((job) => job.cells.ID === Job)
      ? []
      : [`Job \`${Job}\` is not one job of the jobs table, nor \`${DASH}\``]),
    ...undeclaredIn('Tools', Tools, keys, 'a key of the tools table'),
    ...undeclaredIn(
      'Src',
      Src,
      record.sources.map((source) => source.cells.ID),
      'a source'
    ),
    ...record.sources
      .filter((source) => source.cells.Tool === DASH && cited.includes(source.cells.ID))
      .map((source) => `Src names \`${source.cells.ID}\`, an official page: only a duty cites it`),
    ...undeclaredIn(
      'Problems',
      Problems,
      record.problems.map((problem) => problem.cells.ID),
      'a problem'
    ),
    ...[Tools, Src, Problems].flatMap((cell) =>
      repeated(listCell(cell)).map((item) => `\`${item}\` is listed twice`)
    ),
    ...(having.every((key) => keys.includes(key)) &&
    repeated(having).length === 0 &&
    having.join(' ') !== inOrder.join(' ')
      ? [`Tools is not in the order of the tools table (\`${inOrder.join(' ')}\`)`]
      : []),
    ...inOrder
      .filter(
        (key) =>
          !record.sources.some(
            (source) => source.cells.Tool === key && cited.includes(source.cells.ID)
          )
      )
      .map((key) => `Src holds no source of \`${key}\``),
    ...(having.length === 0 && Problems === DASH && Scope !== 'withdrawn'
      ? ['no tool has it and it answers no problem']
      : []),
    ...(Scope === derived.scope
      ? []
      : [`Scope reads \`${Scope}\`, its tools give \`${derived.scope}\``]),
    ...(Weight === weight
      ? []
      : [`Weight reads \`${Weight}\`, its tools and problems give \`${weight}\``]),
  ]
}

/** What `Import` may hold: `n/a`, `—`, or keys the row has and the import reads. */
const importViolations = (row: FeatureRow, record: CoverageRecord): readonly string[] => {
  const { Import, Tools } = row.cells
  if (Import === 'n/a') return []
  const carried = listCell(Import).map((item) => item.replace(/:p$/, ''))
  return [
    ...carried.flatMap((key) => {
      const tool = record.tools.find((candidate) => candidate.cells.Key === key)
      if (tool === undefined) return [`Import names \`${key}\`, not a key of the tools table`]
      if (!listCell(Tools).includes(key)) return [`Import names \`${key}\`, which Tools does not`]
      return tool.cells.Import === 'yes'
        ? []
        : [`Import names \`${key}\`, a tool the import does not read`]
    }),
    ...repeated(carried).map((key) => `Import names \`${key}\` twice`),
  ]
}

const DECISION_ID = /\b(?:PROMISE|DEC)-\d+\b/g

/** What a feature the template promises not to have owes: a decision, words, and no core job. */
const promiseViolations = (row: FeatureRow): readonly string[] => {
  const { Job, Gap } = row.cells
  const note = Gap.slice('out-of-scope:promise'.length)
  return [
    ...(Job === DASH
      ? []
      : [`Job is \`${Job}\`: a \`promise\` row never covers a core job, so it is \`${DASH}\``]),
    ...(note.match(DECISION_ID) === null
      ? ['Gap names no written decision for its promise (`PROMISE-<n>` or `DEC-<n>`)']
      : []),
    ...(/\p{L}/u.test(note.replace(DECISION_ID, ''))
      ? []
      : ['Gap does not say what the app does instead of what it promises not to do']),
  ]
}

/** What `Gap` may hold, given the grades beside it. */
const gapViolations = (row: FeatureRow): readonly string[] => {
  const { Scope, Engine, Template, Gap } = row.cells
  const host = /^host:([a-z]*)/.exec(Gap)?.[1]
  if (Scope === 'out' && outOfScopeFamily(Gap) === 'promise') return promiseViolations(row)
  if (Scope === 'out') {
    return oneOf(outOfScopeFamily(Gap) ?? '', OUT_OF_SCOPE_FAMILIES)
      ? []
      : [
          `an \`out\` row's Gap is \`out-of-scope:<family>\`, one of ${OUT_OF_SCOPE_FAMILIES.join(', ')}`,
        ]
  }
  if (host !== undefined) {
    return [
      ...(oneOf(host, HOST_FAMILIES)
        ? []
        : [`Gap opens \`host:${host}\`, not a family of ${HOST_FAMILIES.join(', ')}`]),
      ...(Template === 'N' ? [] : [`a \`host\` row's Template is N, not \`${Template}\``]),
    ]
  }
  if (Engine === 'F' && Template === 'Y') return []
  if (Gap === DASH) return ['a grade is P or N, and Gap does not say what is missing']
  return /\bDEC-\d+\b|\bUS-[A-Z0-9-]+\b|\bunrecorded\b/.test(Gap)
    ? []
    : ['Gap names no decision or story that records what is missing, nor `unrecorded`']
}

/** Whether a token can be evidence of an Engine grade: a schema file, a manual fragment, a spec id. */
const engineEvidence = (token: string): boolean =>
  isSpecId(token) ||
  token.endsWith('.docs.md') ||
  (token.startsWith('src/domain/models/') && token.endsWith('.ts'))

/** Where the evidence of a `Template` grade may be: the graded template's tree and spec ids. */
interface GradedTemplate {
  /** `src/templates/<slug>/`. */
  readonly tree: string
  /** `APP-TEMPLATE-<KEY>-`, one per spec directory of the template. */
  readonly families: readonly string[]
  /** Why no row can be judged on it: one finding for the record, not one per row. */
  readonly missing: string | undefined
}

const TEMPLATES = 'src/templates/'

const gradedTemplate = (
  record: CoverageRecord,
  { slug: named, exists, specDirsOf }: CoverageCheckContext
): GradedTemplate => {
  const slug = record.gradedTemplate ?? named
  const tree = `${TEMPLATES}${slug}/`
  const graded = record.features.filter((row) => oneOf(row.cells.Template, ['Y', 'P'])).length
  const found = TOOL_KEY.test(slug) && exists(tree)
  return {
    tree,
    families: specDirsOf(slug).map(templateFamilyPrefix),
    missing:
      found || (record.gradedTemplate === undefined && graded === 0)
        ? undefined
        : record.gradedTemplate !== undefined
          ? `Graded template: \`${slug}\` has no ${tree} in the engine repository`
          : `${graded} row(s) grade a template, and ${tree} is not in the engine repository: ` +
            'the header says which one was graded, `| Graded template | <slug> |`',
  }
}

/** What `Evidence` owes each grade, and whether a reader of the engine can open it. */
const evidenceViolations = (
  row: FeatureRow,
  { specs, exists }: CoverageCheckContext,
  { tree, families, missing }: GradedTemplate
): readonly string[] => {
  const { Engine, Template, Evidence } = row.cells
  if (Engine === 'N') {
    return Evidence === DASH ? [] : [`Engine is N, so Evidence is \`${DASH}\``]
  }
  const tokens = listCell(Evidence)
  const paths = tokens.filter((token) => !isSpecId(token))
  const templateEvidence = (token: string): boolean =>
    // With no template to look in, any template's evidence stands: the record is refused once.
    token.startsWith(missing === undefined ? tree : TEMPLATES) ||
    (isSpecId(token) && families.some((family) => token.startsWith(family)))
  return [
    ...(tokens.some(engineEvidence)
      ? []
      : [`Engine is ${Engine}: Evidence owes a schema file, a manual fragment or a GREEN spec id`]),
    ...(Template === 'N' || missing !== undefined || tokens.some(templateEvidence)
      ? []
      : [
          `Template is ${Template}: Evidence owes a path under ${tree} or a GREEN ${families.join(' or ')} id`,
        ]),
    ...paths
      .filter((path) => !engineEvidence(path) && !templateEvidence(path))
      .map(
        (path) =>
          `Evidence holds \`${path}\`, which is no spec id, schema file, fragment or file of the template`
      ),
    ...paths
      .filter((path) => (engineEvidence(path) || templateEvidence(path)) && !exists(path))
      .map((path) => `Evidence cites \`${path}\`, which is not in the engine repository`),
    ...notGreen(Evidence, specs),
  ]
}

const gradeViolations = (
  row: FeatureRow,
  record: CoverageRecord,
  context: CoverageCheckContext,
  template: GradedTemplate
): readonly string[] => {
  const { Scope, Engine, Template } = row.cells
  // The method gives a row out of every figure no grade of its own: `—` stands beside F, P and N.
  const set = oneOf(Scope, ['out', 'withdrawn'])
  const graded = (value: string, allowed: readonly string[]): boolean =>
    oneOf(value, allowed) || (set && value === DASH)
  const values = [
    ...(graded(Engine, ['F', 'P', 'N']) ? [] : [`Engine \`${Engine}\` is not one of F, P, N`]),
    ...(graded(Template, ['Y', 'P', 'N'])
      ? []
      : [`Template \`${Template}\` is not one of Y, P, N`]),
  ]
  if (values.length > 0 || Scope === 'withdrawn') return values
  return [
    ...((RANK[Template] ?? 0) > (RANK[Engine] ?? 0)
      ? [`Template \`${Template}\` is above Engine \`${Engine}\``]
      : []),
    ...importViolations(row, record),
    ...gapViolations(row),
    ...(set ? [] : evidenceViolations(row, context, template)),
  ]
}

// =============================================================================
// The record
// =============================================================================

const countViolations = (record: CoverageRecord): readonly string[] => {
  const allowed = (name: string, count: number, min: number, max: number): readonly string[] =>
    (record.draft && count === 0) || (count >= min && count <= max)
      ? []
      : [
          `${name}: ${count} row(s), expected ${max === Infinity ? 'at least one' : `${min} to ${max}`}`,
        ]
  return [
    ...allowed('tools', record.tools.length, 3, 5),
    ...allowed('sources', record.sources.length, 1, Infinity),
    ...allowed('problems', record.problems.length, 1, Infinity),
    ...allowed('jobs', record.jobs.length, 5, 7),
    ...allowed('features', record.features.length, 1, Infinity),
    ...(record.duties === undefined ? [] : allowed('duties', record.duties.length, 1, Infinity)),
  ]
}

const figureViolations = (record: CoverageRecord): readonly string[] => {
  const expected = coverageFigures(record)
  const names = record.figures.map((row) => row.cells.Figure).join(', ')
  const wanted = expected.map((figure) => figure.Figure).join(', ')
  if (names !== wanted) return [`figures: the lines are \`${names}\`, expected \`${wanted}\``]
  return expected.flatMap((want, index) => {
    const row = record.figures[index]
    return COVERAGE_COLUMNS.figures
      .filter((column) => row?.cells[column] !== want[column])
      .map(
        (column) =>
          `${want.Figure} (line ${row?.line}): ${column} reads \`${row?.cells[column]}\`, the tables give \`${want[column]}\``
      )
  })
}

/** Everything the method refuses in one record; `[]` for a record that holds. Pure. */
export const coverageViolations = (
  record: CoverageRecord,
  context: CoverageCheckContext
): readonly string[] => {
  // A table that did not read would make every rule below misjudge the others.
  if (record.errors.length > 0) return record.errors
  const vendors = [
    ...context.vendors,
    ...record.tools
      .map((tool) => ({ name: tool.cells.Name, importTools: [] }))
      .filter(({ name }) => name !== '' && !context.vendors.some((known) => known.name === name)),
  ]
  const blank = (['tools', 'sources', 'problems', 'jobs', 'features', 'duties'] as const).flatMap(
    (name) =>
      (record[name] ?? []).flatMap((row) =>
        Object.entries(row.cells)
          .filter(([, cell]) => cell === '')
          .map(
            ([column]) =>
              `${name}, line ${row.line}: ${column} is blank, an empty cell is \`${DASH}\``
          )
      )
  )
  const ids = [
    ...record.tools.map((row) => row.cells.Key),
    ...record.sources.map((row) => row.cells.ID),
    ...record.problems.map((row) => row.cells.ID),
    ...record.jobs.map((row) => row.cells.ID),
    ...record.features.map((row) => row.cells.ID),
    ...(record.duties ?? []).map((row) => row.cells.ID),
  ]
  const areas = record.features.map((row) =>
    (RECORD_AREAS as readonly string[]).indexOf(row.cells.ID.split('-')[0] ?? '')
  )
  const ungraded = record.features.filter(isUngraded)
  const template = gradedTemplate(record, context)
  return [
    ...countViolations(record),
    ...(template.missing === undefined ? [] : [template.missing]),
    ...blank,
    ...repeated(ids).map(
      (id) => `\`${id}\` is used twice: an id names one row, and is never reused`
    ),
    ...shortTables(record, context.specs),
    ...dutyViolations(record),
    ...record.features
      .filter((_, index) => index > 0 && (areas[index] ?? 0) < (areas[index - 1] ?? 0))
      .map(
        (row) =>
          `${row.cells.ID} (line ${row.line}): the areas stay in order (${RECORD_AREAS.join(' ')})`
      ),
    ...record.features.flatMap((row) =>
      [
        ...studyViolations(row, record, vendors),
        ...(isUngraded(row) ? [] : gradeViolations(row, record, context, template)),
      ].map((problem) => `${row.cells.ID} (line ${row.line}): ${problem}`)
    ),
    ...(ungraded.length === 0
      ? figureViolations(record)
      : [
          `${ungraded.length} of ${record.features.length} feature(s) not graded yet, from ${ungraded[0]?.cells.ID}: ` +
            'the figures are compared once every row is',
        ]),
  ]
}

// =============================================================================
// The library index
// =============================================================================

export const LIBRARY_COLUMNS = [
  'Template',
  'Status',
  'Job',
  'Features',
  'Can replace',
  'Default for',
  'Score',
] as const

/** Why a template cannot carry the ready mark, read off its coverage record. */
const readyViolations = (record: CoverageRecord | undefined): readonly string[] => {
  if (record === undefined) return ['it has no coverage record beside the index']
  if (record.errors.length > 0) return ['its coverage record does not read']
  const unmet = unmetDuties(record)
  return [
    ...(record.draft ? ['its coverage record is a draft'] : []),
    ...(unmet.length === 0 ? [] : [`what the law asks is not met: ${unmet.join(' ')}`]),
  ]
}

/**
 * Everything the method refuses in the library index's text. `recordOf` reads the coverage
 * record of a template, `undefined` when there is none; only a `ready` line asks for it.
 */
export const libraryViolations = (
  source: string,
  recordOf: (slug: string) => CoverageRecord | undefined
): readonly string[] => {
  const { rows, errors } = readMarkedTable(source, 'library:table', LIBRARY_COLUMNS)
  const defaults = rows.flatMap(({ cells }) =>
    listCell(cells['Default for']).map((key) => ({ key, template: cells.Template }))
  )
  return [
    ...errors,
    ...repeated(rows.map((row) => row.cells.Template)).map(
      (slug) => `\`${slug}\` has two rows: a template has one`
    ),
    ...rows.flatMap(({ line, cells }) => [
      ...(oneOf(cells.Status, ['planned', 'built', 'ready'])
        ? []
        : [
            `${cells.Template} (line ${line}): Status \`${cells.Status}\` is not planned, built or ready`,
          ]),
      ...(cells.Status === 'ready' ? readyViolations(recordOf(cells.Template)) : []).map(
        (why) => `${cells.Template} (line ${line}): marked ready, and ${why}`
      ),
      ...[...listCell(cells['Can replace']), ...listCell(cells['Default for'])]
        .filter((key) => !TOOL_KEY.test(key))
        .map((key) => `${cells.Template} (line ${line}): \`${key}\` is not a tool key`),
    ]),
    ...repeated(defaults.map(({ key }) => key)).map(
      (key) =>
        `\`${key}\` is in \`Default for\` of ${defaults
          .filter((entry) => entry.key === key)
          .map((entry) => entry.template)
          .join(' and ')}: a tool has one default template`
    ),
  ]
}
