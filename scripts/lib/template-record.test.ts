/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { evidenceSpecIds, formatPoints, readMarkedTable } from './template-record'

const table = (...lines: readonly string[]): string =>
  ['<!-- rows:start -->', '', ...lines, '', '<!-- rows:end -->'].join('\n')

describe('readMarkedTable', () => {
  test('reads the cells by column and the line each row stands on', () => {
    const { rows, errors } = readMarkedTable(
      table('| ID | Gap |', '| --- | --- |', '| DAT-01 | none |'),
      'rows',
      ['ID', 'Gap']
    )
    expect(errors).toEqual([])
    expect(rows).toEqual([{ line: 5, cells: { ID: 'DAT-01', Gap: 'none' } }])
  })

  test('missing markers, other columns, no separator and a short row are errors, never an empty table', () => {
    const columns = ['ID', 'Gap'] as const
    const errorsOf = (source: string): number =>
      readMarkedTable(source, 'rows', columns).errors.length
    expect(errorsOf('| ID | Gap |')).toBe(1)
    expect(errorsOf(table('| ID | Level |', '| --- | --- |'))).toBe(1)
    expect(errorsOf(table('| ID | Gap |', '| DAT-01 | none |'))).toBe(1)
    expect(errorsOf(table('| ID | Gap |', '| --- | --- |', '| DAT-01 |'))).toBe(1)
  })
})

describe('points and spec ids', () => {
  test('points carry one decimal only on a half', () => {
    expect(formatPoints(183)).toBe('91.5')
    expect(formatPoints(78)).toBe('39')
  })

  test('spec ids are read off an Evidence cell, user-story and decision ids left out', () => {
    expect(
      evidenceSpecIds(
        'src/templates/x/a.yaml; text.docs.md; APP-FORMS-119; US-TEMPLATE-X-002; DEC-1324; APP-X-REGRESSION; APP-FORMS-119'
      )
    ).toEqual(['APP-FORMS-119', 'APP-X-REGRESSION'])
  })
})
