/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { derivedColumnViolations } from './derived-columns-validation'

const label = 'page "inbox"'

describe('derivedColumnViolations', () => {
  test('a table source over a table binding, without columns, is fine', () => {
    expect(
      derivedColumnViolations([{ dataSource: { table: 'leads' }, columnsFrom: 'table' }], label)
    ).toEqual([])
  })

  test('a table source beside columns, or over a system source, is refused', () => {
    expect(
      derivedColumnViolations(
        [{ dataSource: { system: {} }, columns: [{ field: 'a' }], columnsFrom: 'table' }],
        label
      )
    ).toHaveLength(2)
  })

  test('a form source over a system source may stand beside authored columns', () => {
    expect(
      derivedColumnViolations(
        [
          {
            dataSource: { system: { endpoint: '/api/x' } },
            columns: [{ field: 'status' }],
            columnsFrom: { form: '$param.form' },
          },
        ],
        label
      )
    ).toEqual([])
  })

  test('a form source over a table binding is refused, naming columnsFrom', () => {
    const [message] = derivedColumnViolations(
      [{ dataSource: { table: 'leads' }, columnsFrom: { form: 'quote' } }],
      label
    )
    expect(message).toContain('columnsFrom')
    expect(message).toContain('dataSource.system')
  })

  test('a node without columnsFrom is ignored', () => {
    expect(derivedColumnViolations([{ columns: [] }], label)).toEqual([])
  })
})
