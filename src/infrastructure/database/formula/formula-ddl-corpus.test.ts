/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Formula DDL Parity: every formula of the frozen corpus keeps the DDL recorded
 * for it, on both engines, byte for byte.
 *
 * The baseline is written only on purpose:
 *
 *   FORMULA_DDL_BASELINE=write bun test src/infrastructure/database/formula/formula-ddl-corpus.test.ts
 *   bun fmt src/infrastructure/database/formula/formula-ddl-parity.baseline.json
 *
 * A write ADDS: every row already there whose formula the repository still
 * holds is kept byte for byte, a formula the file lacks gets a row, and a
 * formula no longer held loses its rows (`mergeBaseline`). It never re-freezes
 * another tree's rows. When a table you own grew, so its rows' stored `fields`
 * are stale, name your tree and only its rows are re-frozen:
 *
 *   FORMULA_DDL_REFRESH=src/templates/<slug>/ bun test <this file>
 *
 * (a refresh scope implies the write, so `FORMULA_DDL_BASELINE=write` beside it
 * is optional; comma-separated prefixes; a row is refreshed only when every source of it is
 * under one, and a prefix matching nothing is refused). The emitter is held to
 * the baseline as it is, never rewritten to pass.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  checkTableFormulas,
  type FormulaTableField,
} from '@/domain/models/app/tables/formula/formula-load-validation'
import { parseFormula } from '@/domain/models/app/tables/formula/formula-parser'
import { firstForeignCharacter } from '@/domain/models/app/tables/formula-character-validation'
import {
  collectFormulaCorpus,
  formulasInTypeScript,
  formulasInYamlValue,
  FormulaBaselineRefreshError,
  freezeEntry,
  mergeBaseline,
  unquoteLiteral,
  type FormulaCorpusEntry,
  type FrozenFormulaEntry,
} from './formula-ddl-corpus'

const ROOT = join(import.meta.dir, '..', '..', '..', '..')
const BASELINE = join(import.meta.dir, 'formula-ddl-parity.baseline.json')

// A refresh scope implies the write: naming a tree to re-freeze always writes.
const refresh = (process.env['FORMULA_DDL_REFRESH'] ?? '')
  .split(',')
  .map((prefix) => prefix.trim())
  .filter((prefix) => prefix !== '')

if (process.env['FORMULA_DDL_BASELINE'] === 'write' || refresh.length > 0) {
  const existing = JSON.parse(readFileSync(BASELINE, 'utf8')) as readonly FrozenFormulaEntry[]
  const written = mergeBaseline(existing, collectFormulaCorpus(ROOT), refresh)
  writeFileSync(BASELINE, `${JSON.stringify(written, undefined, 2)}\n`)
}

const baseline = JSON.parse(readFileSync(BASELINE, 'utf8')) as readonly FrozenFormulaEntry[]

describe('Formula DDL Parity', () => {
  test('the corpus is not empty and holds both kinds of entry', () => {
    expect(baseline.length).toBeGreaterThan(300)
    expect(baseline.some((entry) => entry.fields !== undefined)).toBe(true)
    expect(baseline.some((entry) => entry.fields === undefined)).toBe(true)
  })

  test('every corpus formula keeps its DDL on PostgreSQL and SQLite', () => {
    const moved = baseline.filter((entry) => {
      const { postgres: _postgres, sqlite: _sqlite, ...found } = entry
      const now = freezeEntry(found)
      return JSON.stringify(now) !== JSON.stringify(entry)
    })
    expect(moved.map((entry) => entry.formula)).toEqual([])
  })

  // A formula added after the freeze is pinned too: a spec or template that
  // adds one re-freezes the baseline in the same commit, entries added and
  // none changed.
  test('every formula the repository holds is in the frozen baseline', () => {
    const frozen = new Set(baseline.map((entry) => entry.formula))
    const unpinned = collectFormulaCorpus(ROOT)
      .map((entry) => entry.formula)
      .filter((formula) => !frozen.has(formula))
    expect(unpinned).toEqual([])
  })
})

describe('the corpus collector', () => {
  test("reads the literals a TypeScript source gives a formula, never a sheet cell's", () => {
    const source = [
      "{ name: 'total', type: 'formula', formula: 'price * qty' },",
      'formula(3, "label", "UPPER(name) || \'!\'", \'string\'),',
      "translateFormulaToSqlite('LEAST(a, b)')",
      "translateFormula('postgres', `ROUND(x, 2)`)",
      'formula: `${dynamic}`,',
      "cells: { B5: { formula: '=SUM(B2:B4)' } },",
    ].join('\n')
    expect(formulasInTypeScript(source)).toEqual([
      'price * qty',
      "UPPER(name) || '!'",
      'LEAST(a, b)',
      'ROUND(x, 2)',
    ])
  })

  test('unquotes escapes without evaluating anything', () => {
    expect(unquoteLiteral(String.raw`'it\'s é \\ \n'`)).toBe("it's é \\ \n")
  })

  test('keeps the list of fields a YAML formula sits in', () => {
    const found = formulasInYamlValue({
      tables: [
        {
          name: 'deals',
          fields: [
            { id: 1, name: 'amount', type: 'decimal', label: 'Amount' },
            { id: 2, name: 'weighted', type: 'formula', formula: 'amount / 2' },
          ],
        },
      ],
    })
    expect(found).toEqual([
      {
        field: 'weighted',
        formula: 'amount / 2',
        fields: [
          { id: 1, name: 'amount', type: 'decimal' },
          { id: 2, name: 'weighted', type: 'formula', formula: 'amount / 2' },
        ],
      },
    ])
  })
})

/** A corpus entry for the write tests; the text is passed in so the collector never reads it. */
function found(text: string, sources: readonly string[], width = 1): FormulaCorpusEntry {
  return {
    formula: text,
    sources,
    field: 'f',
    fields: Array.from({ length: width }, (_, i) => ({ name: `c${i}` })),
  }
}

/** A stand-in freeze: the DDL is the width of the stored field list, so a refresh shows. */
function stamp(entry: FormulaCorpusEntry): FrozenFormulaEntry {
  const ddl = { expression: `w${entry.fields?.length ?? 0}` }
  return { ...entry, postgres: ddl, sqlite: ddl }
}

describe('writing the baseline', () => {
  const tpl = 'src/templates/acme/config/tables/t.yaml'
  const other = 'src/templates/other/config/tables/t.yaml'

  test('keeps a held row byte for byte even when its table grew', () => {
    const existing = [stamp(found('alpha', [other], 1))]
    const written = mergeBaseline(existing, [found('alpha', [other], 3)], [], stamp)
    expect(written).toEqual(existing)
  })

  test('appends a row only for a formula the file lacks', () => {
    const existing = [stamp(found('alpha', [other]))]
    const written = mergeBaseline(
      existing,
      [found('alpha', [other]), found('beta', [tpl])],
      [],
      stamp
    )
    expect(written.map((row) => row.formula)).toEqual(['alpha', 'beta'])
    expect(written[0]).toBe(existing[0] as FrozenFormulaEntry)
  })

  test('drops the rows of a formula the repository no longer holds', () => {
    const existing = [stamp(found('alpha', [other])), stamp(found('gone', [tpl]))]
    const written = mergeBaseline(existing, [found('alpha', [other])], [], stamp)
    expect(written.map((row) => row.formula)).toEqual(['alpha'])
  })

  test('re-freezes only the rows of a named tree, never a row another tree shares', () => {
    const existing = [
      stamp(found('mine', [tpl], 1)),
      stamp(found('theirs', [other], 1)),
      stamp(found('shared', [tpl, other], 1)),
    ]
    const corpus = [
      found('mine', [tpl], 4),
      found('theirs', [other], 4),
      found('shared', [tpl, other], 4),
    ]
    const written = mergeBaseline(existing, corpus, ['src/templates/acme/'], stamp)
    expect(written.map((row) => [row.formula, row.postgres.expression])).toEqual([
      ['mine', 'w4'],
      ['shared', 'w1'],
      ['theirs', 'w1'],
    ])
  })

  test('refuses a refresh prefix that matches no row', () => {
    expect(() =>
      mergeBaseline(
        [stamp(found('alpha', [tpl]))],
        [found('alpha', [tpl])],
        ['src/templates/acmee/'],
        stamp
      )
    ).toThrow(FormulaBaselineRefreshError)
  })
})

/**
 * The corpus formulas the formula reader does not read, each with why. Nothing
 * else may join this list.
 */
const UNREAD_BY_DESIGN: ReadonlyMap<string, string> = new Map([
  ['${formula}', 'a template literal of a CLI spec, not a formula'],
  ['a +* b )', 'deliberately unreadable: refused today too'],
  ['price * * quantity', 'deliberately unreadable: refused today too'],
  [
    "ARRAY_TO_STRING(ARRAY(SELECT DISTINCT unnest FROM unnest(STRING_TO_ARRAY(items, ','))), ',')",
    'the legacy spelling of a list of unique values: the one SELECT the load check accepts, recognised exactly; read as ARRAYUNIQUE once the reader maps it, never as a sub-query',
  ],
])

describe('the new formula reader over the corpus', () => {
  test('reads every corpus formula but the ones named above', () => {
    const unread = baseline
      .filter((entry) => !entry.formula.startsWith('{{') && !UNREAD_BY_DESIGN.has(entry.formula))
      .filter((entry) => {
        const fieldNames = new Set((entry.fields ?? []).map((field) => field.name.toLowerCase()))
        return !parseFormula(entry.formula, { fieldNames }).ok
      })
      .map((entry) => entry.formula)
    expect(unread).toEqual([])
  })

  test('loads every template table, every refusal and circle check included', () => {
    const refused = baseline
      .filter((entry) => entry.sources.some((source) => source.startsWith('src/templates/')))
      .flatMap((entry) => {
        const sentence = checkTableFormulas(
          'template',
          (entry.fields ?? []) as unknown as readonly FormulaTableField[]
        )
        return sentence === undefined ? [] : [`${entry.sources.join(', ')}: ${sentence}`]
      })
    expect(refused).toEqual([])
  })
})

describe('the characters of the formula language over the corpus', () => {
  test('meet no corpus formula but a template literal and a test of the new text', () => {
    const met = baseline
      .filter((entry) => firstForeignCharacter(entry.formula) !== undefined)
      .map((entry) => entry.formula)
    expect(met).toEqual(['${formula}', String.raw`"She said \"bonjour\""`])
  })
})
