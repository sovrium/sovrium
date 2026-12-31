/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The coverage record reader: its shape, its weights and its figures.
 *
 * A coverage record says, for one category of tools, which features the tools share and
 * which of them the engine and the template cover. The method is
 * `docs/user-stories/template-apps/README.md` ("The coverage record"); where the two
 * disagree, the README is the rule and this module is the defect.
 *
 * The records are working notes, never files of this tree, so nothing here knows a path:
 * a record's text goes in, rows and figures come out. Pure. What a check refuses is
 * `scripts/dev/coverage-check.ts`; the command is `bun run coverage:figures`.
 *
 * Points are counted in HALF-POINTS, integers, so a figure is a float only once printed.
 */

import {
  DASH,
  OUT_OF_SCOPE_FAMILIES,
  formatPoints,
  readMarkedTable,
  type MarkedRow,
} from './template-record'

/** The version of the method this module implements. */
export const COVERAGE_METHOD_VERSION = 2

/** On a line of its own: the study is not finished, and the tables may be empty. */
export const COVERAGE_DRAFT_MARKER = '<!-- coverage:draft -->'

/** Every table of a record and its columns, in order. Each sits between `coverage:<name>` markers. */
export const COVERAGE_COLUMNS = {
  tools: ['Key', 'Name', 'Import'],
  sources: ['ID', 'Tool', 'URL', 'Read'],
  problems: ['ID', 'Problem', 'Tools', 'Frequency'],
  jobs: ['ID', 'Job', 'Works', 'Evidence'],
  features: [
    'ID',
    'Feature',
    'Job',
    'Tools',
    'Src',
    'Problems',
    'Weight',
    'Scope',
    'Engine',
    'Template',
    'Import',
    'Evidence',
    'Gap',
  ],
  figures: ['Figure', 'Value', 'Points / total', 'Breakdown'],
  duties: [
    'ID',
    'Duty',
    'Country',
    'Source',
    'Met',
    'How the template holds it, or what is missing',
  ],
} as const

export type CoverageTableName = keyof typeof COVERAGE_COLUMNS

/** The one table a record may go without: what the law asks of the job, when it asks anything. */
type OptionalTable = 'duties'

/** One row of a table, its cells by column name. */
export type CoverageRow<Name extends CoverageTableName> = MarkedRow<
  (typeof COVERAGE_COLUMNS)[Name][number]
>

export type FeatureRow = CoverageRow<'features'>

export type CoverageRecord = {
  readonly [Name in Exclude<CoverageTableName, OptionalTable>]: readonly CoverageRow<Name>[]
} & {
  /** `undefined` for a record with no duties table, whose figures then have no `Duties` line. */
  readonly duties: readonly CoverageRow<'duties'>[] | undefined
  /**
   * The slug of the header's `Graded template` line: the template read as evidence, when its
   * directory does not have the record's name. `undefined` without the line.
   */
  readonly gradedTemplate: string | undefined
  readonly draft: boolean
  /** The tables that could not be read in full, and why. */
  readonly errors: readonly string[]
}

/** The `Graded template` line of the header table: read above the first marked table only. */
const readGradedTemplate = (source: string): string | undefined => {
  const lines = source.split('\n')
  const first = lines.findIndex((line) => /^<!-- coverage:[a-z]+:start -->$/.test(line.trim()))
  return lines
    .slice(0, first === -1 ? undefined : first)
    .map((line) => /^\|\s*Graded template\s*\|([^|]*)\|$/.exec(line.trim())?.[1]?.trim())
    .find((value) => value !== undefined)
}

/** Whether a record holds either marker of a table: one alone is a table that does not read. */
const hasMarker = (source: string, name: OptionalTable): boolean =>
  source
    .split('\n')
    .some((line) => /^<!-- coverage:([a-z]+):(?:start|end) -->$/.exec(line.trim())?.[1] === name)

/** A record's text to its rows. Pure. */
export const readCoverageRecord = (source: string): CoverageRecord => {
  const table = <Name extends CoverageTableName>(name: Name) =>
    readMarkedTable<(typeof COVERAGE_COLUMNS)[Name][number]>(
      source,
      `coverage:${name}`,
      COVERAGE_COLUMNS[name]
    )
  const [tools, sources, problems, jobs, features, figures] = [
    table('tools'),
    table('sources'),
    table('problems'),
    table('jobs'),
    table('features'),
    table('figures'),
  ]
  const duties = hasMarker(source, 'duties') ? table('duties') : undefined
  return {
    tools: tools.rows,
    sources: sources.rows,
    problems: problems.rows,
    jobs: jobs.rows,
    features: features.rows,
    figures: figures.rows,
    duties: duties?.rows,
    gradedTemplate: readGradedTemplate(source),
    draft: source.split('\n').some((line) => line.trim() === COVERAGE_DRAFT_MARKER),
    errors: [tools, sources, problems, jobs, features, figures, duties].flatMap(
      (read) => read?.errors ?? []
    ),
  }
}

/** A list cell: `—` is the empty list, items are separated by single spaces. */
export const listCell = (cell: string): readonly string[] => (cell === DASH ? [] : cell.split(' '))

// =============================================================================
// Weight and scope
// =============================================================================

/** What the most frequent problem a feature answers adds to its weight. */
export const FREQUENCY_WEIGHT: Readonly<Record<string, number>> = {
  often: 2,
  sometimes: 1,
  rare: 0,
}

export interface Weighing {
  readonly scope: 'shared' | 'extra' | 'out' | 'withdrawn'
  /** 0 for an `out` or `withdrawn` row, whose cell reads `—`. */
  readonly weight: number
}

/** A feature's scope and weight, from its `Tools` and `Problems` and the record's tables. */
export const weigh = (row: FeatureRow, record: CoverageRecord): Weighing => {
  const { Scope, Tools, Problems } = row.cells
  if (Scope === 'out' || Scope === 'withdrawn') return { scope: Scope, weight: 0 }
  const having = listCell(Tools)
  const count = record.tools.filter((tool) => having.includes(tool.cells.Key)).length
  const answered = listCell(Problems)
  const bonus = record.problems
    .filter((problem) => answered.includes(problem.cells.ID))
    .map((problem) => FREQUENCY_WEIGHT[problem.cells.Frequency] ?? 0)
  return {
    scope: 2 * count > record.tools.length ? 'shared' : 'extra',
    weight: count + Math.max(0, ...bonus),
  }
}

/** A row only an operator can do: in Engine coverage, out of Template coverage. */
export const isHostRow = (row: FeatureRow): boolean => row.cells.Gap.startsWith('host:')

// =============================================================================
// Figures
// =============================================================================

/** One line of the figures block, as it is written. */
export type FigureCells = Readonly<Record<(typeof COVERAGE_COLUMNS)['figures'][number], string>>

/** `100 × points ÷ total`, rounded half up; `—` over nothing. */
const percent = (halfPoints: number, total: number): string =>
  total === 0 ? DASH : `${Math.floor((100 * halfPoints + total) / (2 * total))}%`

const ratio = (halfPoints: number, total: number, separator = ' / '): string =>
  `${formatPoints(halfPoints)}${separator}${total}`

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0)

/** The half-points of a grade cell. */
const gradePoints = (grade: string): number =>
  grade === 'F' || grade === 'Y' ? 2 : grade === 'P' ? 1 : 0

const tally = (grades: readonly string[], keys: readonly string[]): readonly string[] =>
  keys.map((key) => `${key} ${grades.filter((grade) => grade === key).length}`)

const missing = (ids: readonly string[]): string =>
  ids.length === 0 ? DASH : `missing ${ids.join(' ')}`

const importCarry = (record: CoverageRecord, counted: readonly FeatureRow[]): FigureCells => {
  const rows = counted.filter((row) => row.cells.Import !== 'n/a')
  const perTool = record.tools
    .filter((tool) => tool.cells.Import === 'yes')
    .map(({ cells: { Key } }) => {
      const having = rows.filter((row) => listCell(row.cells.Tools).includes(Key))
      const carried = having.map((row) => listCell(row.cells.Import))
      return {
        key: Key,
        halfPoints: sum(
          carried.map((keys) => (keys.includes(Key) ? 2 : keys.includes(`${Key}:p`) ? 1 : 0))
        ),
        total: having.length,
      }
    })
  const halfPoints = sum(perTool.map((tool) => tool.halfPoints))
  const total = sum(perTool.map((tool) => tool.total))
  return {
    Figure: 'Import carry',
    Value: percent(halfPoints, total),
    'Points / total': ratio(halfPoints, total),
    Breakdown:
      perTool.map((tool) => `${tool.key} ${ratio(tool.halfPoints, tool.total, '/')}`).join(' · ') ||
      DASH,
  }
}

/** The ids of the duties a record says the template does not meet. */
export const unmetDuties = (record: CoverageRecord): readonly string[] =>
  (record.duties ?? []).filter((duty) => duty.cells.Met !== 'Y').map((duty) => duty.cells.ID)

/**
 * The figures of a record, recomputed from its rows, as the figures block writes them: six,
 * and a `Duties` line when the record has that table. A duty moves no other figure.
 */
export const coverageFigures = (record: CoverageRecord): readonly FigureCells[] => {
  const weighed = record.features.map((row) => ({ row, ...weigh(row, record) }))
  const shared = weighed.filter(({ scope }) => scope === 'shared')
  const counted = weighed.filter(({ scope }) => scope === 'shared' || scope === 'extra')
  const outside = weighed.filter(({ scope }) => scope === 'out').map(({ row }) => row)
  const wired = shared.filter(({ row }) => !isHostRow(row))
  const broken = record.jobs.filter((job) => job.cells.Works !== 'Y').map((job) => job.cells.ID)
  const unanswered = record.problems
    .map((problem) => problem.cells.ID)
    .filter(
      (id) =>
        !counted.some(
          ({ row }) => row.cells.Template === 'Y' && listCell(row.cells.Problems).includes(id)
        )
    )

  const share = (
    name: string,
    rows: typeof shared,
    points: (row: FeatureRow) => number,
    breakdown: readonly string[]
  ): FigureCells => {
    const halfPoints = sum(rows.map(({ row, weight }) => points(row) * weight))
    const total = sum(rows.map(({ weight }) => weight))
    return {
      Figure: name,
      Value: percent(halfPoints, total),
      'Points / total': ratio(halfPoints, total),
      Breakdown: breakdown.join(' · '),
    }
  }
  const count = (name: string, total: number, lacking: readonly string[]): FigureCells => ({
    Figure: name,
    Value: percent(2 * (total - lacking.length), total),
    'Points / total': `${total - lacking.length} / ${total}`,
    Breakdown: missing(lacking),
  })

  return [
    share(
      'Engine coverage',
      shared,
      (row) => gradePoints(row.cells.Engine),
      tally(
        shared.map(({ row }) => row.cells.Engine),
        ['F', 'P', 'N']
      )
    ),
    share(
      'Template coverage',
      wired,
      // Core jobs first: while one has a dead end, a feature of no job earns nothing.
      (row) => (broken.length > 0 && row.cells.Job === DASH ? 0 : gradePoints(row.cells.Template)),
      [
        ...tally(
          wired.map(({ row }) => row.cells.Template),
          ['Y', 'P', 'N']
        ),
        `host ${shared.length - wired.length}`,
      ]
    ),
    count('Core jobs', record.jobs.length, broken),
    count('Problems answered', record.problems.length, unanswered),
    importCarry(
      record,
      counted.map(({ row }) => row)
    ),
    {
      Figure: 'Out of scope',
      Value: String(outside.length),
      'Points / total': `${outside.length} / ${counted.length + outside.length}`,
      Breakdown: OUT_OF_SCOPE_FAMILIES.map(
        (family) =>
          `${family} ${outside.filter((row) => outOfScopeFamily(row.cells.Gap) === family).length}`
      ).join(' · '),
    },
    ...(record.duties === undefined
      ? []
      : [count('Duties', record.duties.length, unmetDuties(record))]),
  ]
}

/** The family an `out` row's `Gap` names (`out-of-scope:<family>`, then an optional `; note`). */
export const outOfScopeFamily = (gap: string): string | undefined =>
  /^out-of-scope:([a-z]+)(?:; .+)?$/.exec(gap)?.[1]

/** The date of a record's last audit: the oldest `Read` date of its sources. */
export const lastAudited = (record: CoverageRecord): string | undefined =>
  record.sources
    .map((source) => source.cells.Read)
    .filter((read) => /^\d{4}-\d{2}-\d{2}$/.test(read))
    .toSorted()[0]
