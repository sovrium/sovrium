/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  formulaConvertsDatetime,
  formulaIsStableOnPostgres,
  formulaReadsDateAsText,
} from './formula-postgres-stability'
import {
  createVolatileFormulaTriggers,
  generatePostgresFormulaBackfill,
  generateSqliteFormulaBackfill,
  generateSqliteFormulaTriggers,
  triggerFormulaSignature,
} from './formula-trigger-generators'
import type { Fields } from '@/domain/models/app/tables/fields'

/**
 * Unit coverage for the SQLite arm of the formula-trigger generator.
 *
 * These assert on the SHAPE of the emitted DDL — the parts that are load-bearing
 * and that an E2E spec can only observe indirectly, through a value that did or
 * did not appear in a column. The end-to-end behaviour is pinned by
 * `specs/tables/field-types/advanced/formula/trigger-computed-cross-dialect.spec.ts`
 * on both engines.
 *
 * Each generator names its own engine: the SQLite arm translates formulas
 * through the SQLite translation, the PostgreSQL arm through PostgreSQL's,
 * whatever the environment says. The assertions below deliberately avoid
 * depending on translation output, sticking to trigger structure.
 */

const chainedFields = [
  { id: 1, name: 'quantity', type: 'number', required: true },
  { id: 2, name: 'doubled', type: 'formula', formula: 'quantity * 2', resultType: 'number' },
  { id: 3, name: 'quadrupled', type: 'formula', formula: 'doubled * 2', resultType: 'number' },
] as unknown as readonly Fields[number][]

const volatileFields = [
  { id: 1, name: 'title', type: 'single-line-text', required: true },
  { id: 2, name: 'today_stamp', type: 'formula', formula: 'CURRENT_DATE', resultType: 'date' },
] as unknown as readonly Fields[number][]

const plainFields = [
  { id: 1, name: 'quantity', type: 'number', required: true },
  // Immutable and unchained: this becomes a GENERATED column, never a trigger.
  { id: 2, name: 'total', type: 'formula', formula: 'quantity * 3', resultType: 'number' },
] as unknown as readonly Fields[number][]

describe('generateSqliteFormulaTriggers', () => {
  test('emits nothing when no formula needs trigger computation', () => {
    expect(generateSqliteFormulaTriggers('orders', plainFields)).toEqual([])
  })

  test('emits nothing for a table with no fields at all', () => {
    expect(generateSqliteFormulaTriggers('empty', [])).toEqual([])
  })

  test('emits a DROP + CREATE pair for both the insert and the update trigger', () => {
    const statements = generateSqliteFormulaTriggers('tasks', volatileFields)
    expect(statements).toHaveLength(4)
    expect(statements[0]).toBe('DROP TRIGGER IF EXISTS trigger_compute_tasks_formulas_ins')
    expect(statements[1]).toContain('CREATE TRIGGER trigger_compute_tasks_formulas_ins')
    expect(statements[1]).toContain('AFTER INSERT ON tasks')
    expect(statements[2]).toBe('DROP TRIGGER IF EXISTS trigger_compute_tasks_formulas_upd')
    expect(statements[3]).toContain('CREATE TRIGGER trigger_compute_tasks_formulas_upd')
  })

  test('writes the value with an UPDATE keyed on rowid, since a BEFORE trigger cannot assign to NEW', () => {
    const statements = generateSqliteFormulaTriggers('tasks', volatileFields)
    expect(statements[1]).toContain('UPDATE tasks SET today_stamp =')
    expect(statements[1]).toContain('WHERE rowid = NEW.rowid')
  })

  test('scopes the update trigger to the base columns so its own writes cannot re-enter it', () => {
    const statements = generateSqliteFormulaTriggers('orders', chainedFields)
    expect(statements[3]).toContain('AFTER UPDATE OF quantity ON orders')
    // The formula columns the trigger itself writes must NOT appear in the
    // watch list — that is the whole point of the scoping.
    expect(statements[3]).not.toContain('OF quantity, doubled')
  })

  test('falls back to an unscoped AFTER UPDATE when there is no base column to watch', () => {
    const statements = generateSqliteFormulaTriggers('stamps', [volatileFields[1]!])
    // `UPDATE OF ()` is a syntax error, so the scope clause must be omitted.
    expect(statements[3]).toContain('AFTER UPDATE ON stamps')
    expect(statements[3]).not.toContain('UPDATE OF')
  })

  test('issues one UPDATE per field, dependency first, so a chained formula reads a fresh value', () => {
    const statements = generateSqliteFormulaTriggers('orders', chainedFields)
    const body = statements[1] ?? ''
    const doubledAt = body.indexOf('SET doubled =')
    const quadrupledAt = body.indexOf('SET quadrupled =')
    expect(doubledAt).toBeGreaterThan(-1)
    expect(quadrupledAt).toBeGreaterThan(-1)
    // Dependency ordering: a single multi-column SET would read the pre-update
    // row and leave `quadrupled` computed from a stale `doubled`.
    expect(doubledAt).toBeLessThan(quadrupledAt)
    expect(body.split('UPDATE orders SET').length - 1).toBe(2)
  })

  test('leaves column references unqualified — the UPDATE has no subquery alias to qualify against', () => {
    const body = generateSqliteFormulaTriggers('orders', chainedFields)[1] ?? ''
    expect(body).not.toContain('t.quantity')
    expect(body).not.toContain('NEW.quantity')
  })
})

describe('createVolatileFormulaTriggers', () => {
  test('drops the trigger before creating it, so re-migrating an existing table succeeds', async () => {
    const statements: string[] = []
    const tx = {
      unsafe: async (sql: string) => {
        statements.push(sql)
        return []
      },
    }
    await createVolatileFormulaTriggers(tx, 'deals_base', chainedFields)
    expect(statements).toHaveLength(3)
    expect(statements[0]).toStartWith('CREATE OR REPLACE FUNCTION compute_deals_base_formulas()')
    expect(statements[1]).toBe(
      'DROP TRIGGER IF EXISTS trigger_compute_deals_base_formulas ON deals_base'
    )
    expect(statements[2]).toStartWith('CREATE TRIGGER trigger_compute_deals_base_formulas')
  })
})

describe('formulaReadsDateAsText', () => {
  const fields = [
    { name: 'due', type: 'date' },
    { name: 'starts_at', type: 'datetime' },
    { name: 'quantity', type: 'integer' },
  ]

  test('a CAST of a date or datetime field to text is detected', () => {
    expect(formulaReadsDateAsText('substr(CAST(due AS TEXT), 1, 10)', fields)).toBe(true)
    expect(
      formulaReadsDateAsText('SUBSTRING(CAST("starts_at" AS TEXT) FROM 1 FOR 10)', fields)
    ).toBe(true)
  })

  test('a concatenation with a date field is detected', () => {
    expect(formulaReadsDateAsText("'Due ' || due", fields)).toBe(true)
    expect(formulaReadsDateAsText("due || ' due'", fields)).toBe(true)
  })

  test('the same spelling over a non-date field is not', () => {
    expect(formulaReadsDateAsText('CAST(quantity AS TEXT)', fields)).toBe(false)
    expect(formulaReadsDateAsText("quantity || ' units'", fields)).toBe(false)
    expect(formulaReadsDateAsText("'overdue' || ' soon'", fields)).toBe(false)
  })
})

describe('formulaReadsDateAsText through a text function', () => {
  const fields = [
    { name: 'due', type: 'date' },
    { name: 'title', type: 'single-line-text' },
  ]

  test('a date passed to CONCAT, CONCAT_WS or FORMAT is read as text', () => {
    expect(formulaReadsDateAsText("CONCAT('Due ', due)", fields)).toBe(true)
    expect(formulaReadsDateAsText("CONCAT_WS(' ', title, due)", fields)).toBe(true)
    expect(formulaReadsDateAsText("FORMAT('%s', due)", fields)).toBe(true)
  })

  test('a literal that spells the field is not a reference', () => {
    expect(formulaReadsDateAsText("CONCAT(title, ' due')", fields)).toBe(false)
  })
})

describe('formulaConvertsDatetime', () => {
  const fields = [
    { name: 'due', type: 'date' },
    { name: 'starts_at', type: 'datetime' },
  ]

  test('the conversions PostgreSQL refuses as a generated column are detected', () => {
    expect(formulaConvertsDatetime('EXTRACT(YEAR FROM starts_at)', fields)).toBe(true)
    expect(formulaConvertsDatetime("DATE_PART('hour', starts_at)", fields)).toBe(true)
    expect(formulaConvertsDatetime('DATE(starts_at)', fields)).toBe(true)
    expect(formulaConvertsDatetime('CAST(starts_at AS DATE)', fields)).toBe(true)
    expect(formulaConvertsDatetime('CAST(starts_at AS TIMESTAMP)', fields)).toBe(true)
    expect(formulaConvertsDatetime("starts_at + INTERVAL '1 day'", fields)).toBe(true)
    expect(formulaConvertsDatetime("INTERVAL '1 day' + starts_at", fields)).toBe(true)
  })

  test('the same shapes over a date, and a datetime left as itself, are not', () => {
    expect(formulaConvertsDatetime('EXTRACT(YEAR FROM due)', fields)).toBe(false)
    expect(formulaConvertsDatetime('due + 7', fields)).toBe(false)
    expect(formulaConvertsDatetime('CAST(starts_at AS TIMESTAMPTZ)', fields)).toBe(false)
    expect(formulaConvertsDatetime('starts_at IS NULL', fields)).toBe(false)
  })
})

describe('formulaIsStableOnPostgres', () => {
  const fields = [
    { name: 'first_name', type: 'single-line-text' },
    { name: 'last_name', type: 'single-line-text' },
  ]

  test('CONCAT, CONCAT_WS, FORMAT and AGE are STABLE on PostgreSQL whatever they read', () => {
    expect(formulaIsStableOnPostgres("CONCAT(first_name, ' ', last_name)", fields)).toBe(true)
    expect(formulaIsStableOnPostgres("concat_ws(' ', first_name, last_name)", fields)).toBe(true)
    expect(formulaIsStableOnPostgres("FORMAT('%s', first_name)", fields)).toBe(true)
    expect(formulaIsStableOnPostgres('AGE(first_name)', fields)).toBe(true)
  })

  test('plain text concatenation is immutable', () => {
    expect(formulaIsStableOnPostgres("first_name || ' ' || last_name", fields)).toBe(false)
    expect(formulaIsStableOnPostgres("UPPER(first_name) || ' concat(x)'", fields)).toBe(false)
  })
})

describe('formula backfill', () => {
  test('SQLite recomputes each trigger formula over every row, in dependency order, without restamping', () => {
    const updatedAt = [
      'DROP TRIGGER IF EXISTS a_trigger_orders_updated_at',
      'CREATE TRIGGER a_trigger_orders_updated_at',
    ]
    const statements = generateSqliteFormulaBackfill('orders', chainedFields, updatedAt)
    expect(statements[0]).toBe(updatedAt[0])
    expect(statements[1]).toMatch(/^UPDATE orders SET doubled = \(/)
    expect(statements[2]).toMatch(/^UPDATE orders SET quadrupled = \(/)
    expect(statements.some((statement) => statement.includes('WHERE'))).toBe(false)
    expect(statements.slice(-2)).toEqual(updatedAt)
  })

  test('PostgreSQL fires the formula trigger alone over every row', () => {
    expect(generatePostgresFormulaBackfill('orders', chainedFields)).toEqual([
      'ALTER TABLE orders DISABLE TRIGGER USER',
      'ALTER TABLE orders ENABLE TRIGGER trigger_compute_orders_formulas',
      'UPDATE orders SET doubled = doubled',
      'ALTER TABLE orders ENABLE TRIGGER USER',
    ])
  })

  test('a table with no trigger formula has nothing to backfill', () => {
    expect(generateSqliteFormulaBackfill('orders', plainFields, [])).toEqual([])
    expect(generatePostgresFormulaBackfill('orders', plainFields)).toEqual([])
  })

  test('the signature changes when a trigger formula is added or edited, and only then', () => {
    const edited = [
      chainedFields[0],
      chainedFields[1],
      { ...chainedFields[2], formula: 'doubled * 3' },
    ] as unknown as readonly Fields[number][]
    expect(triggerFormulaSignature('sqlite', chainedFields)).toBe(
      triggerFormulaSignature('sqlite', [...chainedFields])
    )
    expect(triggerFormulaSignature('sqlite', edited)).not.toBe(
      triggerFormulaSignature('sqlite', chainedFields)
    )
    expect(triggerFormulaSignature('sqlite', plainFields)).toBe('[]')
  })
})
