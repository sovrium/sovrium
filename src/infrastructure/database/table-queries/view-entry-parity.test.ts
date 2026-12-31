/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import {
  matchesViewFilter,
  VIEW_FILTER_JUDGES,
} from '@/domain/models/app/automations/record-view-entry-service'
import { FILTER_OPERATOR_VOCABULARY } from '@/domain/models/app/tables/closed-vocabulary'
import { withListMembershipConditions } from '@/domain/models/app/tables/user-list-field-service'
import { generateSqlCondition } from './filter-ddl-text'
import { compileFilterTree } from './filter-tree'
import type { ViewFilterNode } from '@/domain/models/app/tables/views/filters'

/**
 * The parity table of a record trigger's `enter` event: every operator of the
 * view filter vocabulary, judged on one stored row by the in-memory evaluator
 * (`record-view-entry-service.ts`) and by the SQL the view is created with
 * (`filter-ddl-text.ts`, through `compileFilterTree`, run here on SQLite),
 * holding the same verdict. `verdict` is the view's answer on PostgreSQL too,
 * whose rules the SQL states the same way: the LIKE operators fold case on
 * both sides, a comparison keeps no row without a value, an empty value is
 * NULL or the text `''`, `'[]'`, `'{}'`, and a `date` column reads an instant
 * literal as its day. Where the engines differ, `postgres` is PostgreSQL's
 * verdict: its `LOWER` folds accented letters, where SQLite's folds ASCII
 * letters only. That assumes a database created with UTF-8 encoding and a
 * collation whose `LOWER` folds them (a libc or ICU locale such as
 * `en_US.UTF-8`); under the `C` collation PostgreSQL folds ASCII only, as
 * SQLite does. A text column orders as text on both (`'9'` after `'10'`).
 */

/** One row: the column's stored value, the typed value the trigger judges, the condition, the verdict. */
interface ParityRow {
  readonly type:
    'text' | 'single-line-text' | 'number' | 'checkbox' | 'date' | 'multi' | 'multi-select'
  /** The value as SQLite stores it. */
  readonly stored: string | number | null
  /** The value as the trigger reads the typed row. */
  readonly typed: unknown
  readonly operator: string
  readonly value?: unknown
  readonly verdict: boolean
  /** PostgreSQL's verdict, where it is not `verdict`. */
  readonly postgres?: boolean
}

/** What each comparison keeps on a multi-select: `[equals, in, notEquals, notIn]` with `law`, `tax`. */
const SEVERAL_VALUES: readonly ParityRow[] = (
  [
    [null, null, [false, false, false, false]],
    ['[]', [], [false, false, false, false]],
    ['["law"]', ['law'], [true, true, false, false]],
    ['["it"]', ['it'], [false, false, true, true]],
    ['["it","tax"]', ['it', 'tax'], [false, true, true, false]],
    ['["it","hr"]', ['it', 'hr'], [false, false, true, true]],
  ] as const
).flatMap(([stored, typed, verdicts]) =>
  (['equals', 'in', 'notEquals', 'notIn'] as const).map((operator, index) => ({
    type: 'multi-select' as const,
    stored,
    typed,
    operator,
    value: operator === 'in' || operator === 'notIn' ? ['law', 'tax'] : 'law',
    verdict: verdicts[index] === true,
  }))
)

const ROWS: readonly ParityRow[] = [
  {
    type: 'text',
    stored: 'CMD-701 RUSH',
    typed: 'CMD-701 RUSH',
    operator: 'contains',
    value: 'rush',
    verdict: true,
  },
  {
    type: 'text',
    stored: 'CMD-701 RUSH',
    typed: 'CMD-701 RUSH',
    operator: 'startsWith',
    value: 'cmd',
    verdict: true,
  },
  {
    type: 'text',
    stored: 'CMD-701 RUSH',
    typed: 'CMD-701 RUSH',
    operator: 'endsWith',
    value: 'Rush',
    verdict: true,
  },
  {
    type: 'text',
    stored: 'CMD-701 RUSH',
    typed: 'CMD-701 RUSH',
    operator: 'notContains',
    value: 'rush',
    verdict: false,
  },
  {
    type: 'text',
    stored: null,
    typed: null,
    operator: 'notContains',
    value: 'rush',
    verdict: true,
  },
  { type: 'text', stored: null, typed: null, operator: 'contains', value: '', verdict: false },
  {
    type: 'text',
    stored: 'CMD-701 RUSH',
    typed: 'CMD-701 RUSH',
    operator: 'equals',
    value: 'CMD-701 RUSH',
    verdict: true,
  },
  {
    type: 'text',
    stored: 'CMD-701 RUSH',
    typed: 'CMD-701 RUSH',
    operator: 'equals',
    value: 'cmd-701 rush',
    verdict: false,
  },
  { type: 'text', stored: null, typed: null, operator: 'equals', value: '', verdict: false },
  {
    type: 'text',
    stored: 'draft',
    typed: 'draft',
    operator: 'notEquals',
    value: 'approved',
    verdict: true,
  },
  {
    type: 'text',
    stored: null,
    typed: null,
    operator: 'notEquals',
    value: 'approved',
    verdict: false,
  },
  {
    type: 'number',
    stored: 1250,
    typed: 1250,
    operator: 'greaterThan',
    value: 1000,
    verdict: true,
  },
  { type: 'number', stored: 1250, typed: 1250, operator: 'lessThan', value: 1000, verdict: false },
  {
    type: 'number',
    stored: 1250,
    typed: 1250,
    operator: 'greaterThanOrEqual',
    value: 1250,
    verdict: true,
  },
  {
    type: 'number',
    stored: 1250,
    typed: 1250,
    operator: 'lessThanOrEqual',
    value: 1249,
    verdict: false,
  },
  { type: 'number', stored: null, typed: null, operator: 'lessThan', value: 1000, verdict: false },
  {
    type: 'number',
    stored: 1250,
    typed: 1250,
    operator: 'between',
    value: [1000, 1250],
    verdict: true,
  },
  {
    type: 'number',
    stored: 1251,
    typed: 1251,
    operator: 'between',
    value: [1000, 1250],
    verdict: false,
  },
  {
    type: 'text',
    stored: 'draft',
    typed: 'draft',
    operator: 'in',
    value: ['draft', 'approved'],
    verdict: true,
  },
  { type: 'text', stored: null, typed: null, operator: 'in', value: ['draft'], verdict: false },
  {
    type: 'text',
    stored: 'shipped',
    typed: 'shipped',
    operator: 'notIn',
    value: ['draft'],
    verdict: true,
  },
  { type: 'text', stored: null, typed: null, operator: 'notIn', value: ['draft'], verdict: false },
  { type: 'text', stored: null, typed: undefined, operator: 'isNull', verdict: true },
  { type: 'text', stored: 'x', typed: 'x', operator: 'isNotNull', verdict: true },
  { type: 'text', stored: '', typed: '', operator: 'isEmpty', verdict: true },
  { type: 'text', stored: null, typed: null, operator: 'isEmpty', verdict: true },
  { type: 'multi', stored: '[]', typed: '[]', operator: 'isEmpty', verdict: true },
  { type: 'multi', stored: '[]', typed: [], operator: 'isEmpty', verdict: true },
  { type: 'multi', stored: '{}', typed: '{}', operator: 'isNotEmpty', verdict: false },
  { type: 'multi', stored: '["a"]', typed: ['a'], operator: 'isNotEmpty', verdict: true },
  { type: 'checkbox', stored: 1, typed: true, operator: 'isTrue', verdict: true },
  { type: 'checkbox', stored: 0, typed: false, operator: 'isFalse', verdict: true },
  { type: 'checkbox', stored: null, typed: null, operator: 'isFalse', verdict: false },
  { type: 'checkbox', stored: 1, typed: true, operator: 'equals', value: 'true', verdict: true },
  {
    type: 'date',
    stored: '2026-11-11',
    typed: '2026-11-11',
    operator: 'equals',
    value: '2026-11-11T10:00:00Z',
    verdict: true,
  },
  {
    type: 'date',
    stored: '2026-11-11',
    typed: '2026-11-11',
    operator: 'notEquals',
    value: '2026-11-11T10:00:00Z',
    verdict: false,
  },
  {
    type: 'date',
    stored: '2026-11-11',
    typed: '2026-11-11',
    operator: 'lessThan',
    value: '2026-11-11T08:00:00Z',
    verdict: false,
  },
  {
    type: 'date',
    stored: '2026-11-11',
    typed: '2026-11-11',
    operator: 'greaterThan',
    value: '2026-11-10T23:00:00Z',
    verdict: true,
  },
  {
    type: 'date',
    stored: '2026-11-11',
    typed: '2026-11-11',
    operator: 'between',
    value: ['2026-11-11T09:00:00Z', '2026-11-12T00:00:00Z'],
    verdict: true,
  },
  {
    type: 'single-line-text',
    stored: 'École Exemple',
    typed: 'École Exemple',
    operator: 'contains',
    value: 'école',
    verdict: false,
    postgres: true,
  },
  {
    type: 'single-line-text',
    stored: 'École Exemple',
    typed: 'École Exemple',
    operator: 'startsWith',
    value: 'École',
    verdict: true,
  },
  {
    type: 'single-line-text',
    stored: 'École Exemple',
    typed: 'École Exemple',
    operator: 'notContains',
    value: 'éCOLE',
    verdict: true,
    postgres: false,
  },
  {
    type: 'single-line-text',
    stored: 'Remise 50% fin de série',
    typed: 'Remise 50% fin de série',
    operator: 'contains',
    value: '50%',
    verdict: true,
  },
  {
    type: 'single-line-text',
    stored: 'Remise 50 euros',
    typed: 'Remise 50 euros',
    operator: 'contains',
    value: '50%',
    verdict: false,
  },
  {
    type: 'single-line-text',
    stored: 'ref_2026',
    typed: 'ref_2026',
    operator: 'startsWith',
    value: 'ref_',
    verdict: true,
  },
  {
    type: 'single-line-text',
    stored: 'refX2026',
    typed: 'refX2026',
    operator: 'startsWith',
    value: 'ref_',
    verdict: false,
  },
  {
    type: 'single-line-text',
    stored: '9',
    typed: '9',
    operator: 'greaterThan',
    value: '10',
    verdict: true,
  },
  {
    type: 'single-line-text',
    stored: '9',
    typed: '9',
    operator: 'lessThan',
    value: '10',
    verdict: false,
  },
  {
    type: 'single-line-text',
    stored: 'B-200',
    typed: 'B-200',
    operator: 'between',
    value: ['B-1', 'B-3'],
    verdict: true,
  },
  ...SEVERAL_VALUES,
]

/** The verdict of the view's SQL, on SQLite, for one row. */
const viewVerdict = (row: ParityRow): boolean => {
  const database = new Database(':memory:')
  const column = row.type === 'number' || row.type === 'checkbox' ? 'INTEGER' : 'TEXT'
  database.run(`CREATE TABLE t ("v" ${column})`)
  database.run('INSERT INTO t ("v") VALUES (?)', [row.stored])
  const condition: ViewFilterNode = {
    field: 'v',
    operator: row.operator,
    ...(row.value === undefined ? {} : { value: row.value }),
  } as ViewFilterNode
  const where = compileFilterTree(
    condition,
    (leaf) => generateSqlCondition('"v"', leaf.operator, leaf.value, { dialect: 'sqlite' }),
    { fields: [{ name: 'v', type: row.type }] }
  )
  const found = database.query(`SELECT COUNT(*) AS n FROM t WHERE ${where ?? '1 = 1'}`).get() as {
    n: number
  }
  database.close()
  return found.n === 1
}

/**
 * The verdict of the in-memory evaluator for one row, judging as `dialect`'s
 * SQL does, on the filter as the trigger hands it over: read through the walker
 * every door reads a list column's condition through.
 */
const evaluatorVerdict = (row: ParityRow, dialect: 'sqlite' | 'postgres'): boolean => {
  const fields = [{ name: 'v', type: row.type }]
  const condition = {
    field: 'v',
    operator: row.operator,
    ...(row.value === undefined ? {} : { value: row.value }),
  }
  return matchesViewFilter(
    withListMembershipConditions(condition, fields),
    { v: row.typed },
    fields,
    dialect
  )
}

describe('a record entering a view is judged as the view lists it', () => {
  test.each(
    ROWS.map(
      (row) =>
        [
          `${row.type} ${row.operator} ${JSON.stringify(row.value)} on ${JSON.stringify(row.stored)}`,
          row,
        ] as const
    )
  )('%s', (_title, row) => {
    expect(viewVerdict(row)).toBe(row.verdict)
    expect(evaluatorVerdict(row, 'sqlite')).toBe(row.verdict)
    expect(evaluatorVerdict(row, 'postgres')).toBe(row.postgres ?? row.verdict)
  })

  test('the table covers every operator of the view filter vocabulary, and the evaluator judges each', () => {
    const covered = new Set(ROWS.map((row) => row.operator))
    for (const operator of FILTER_OPERATOR_VOCABULARY.terms) {
      expect(covered.has(operator)).toBe(true)
      expect(Object.hasOwn(VIEW_FILTER_JUDGES.sqlite, operator)).toBe(true)
      expect(Object.hasOwn(VIEW_FILTER_JUDGES.postgres, operator)).toBe(true)
    }
  })
})
