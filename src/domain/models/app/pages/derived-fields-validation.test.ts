/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { derivedFieldViolations } from './derived-fields-validation'

const label = 'page "record"'

const list = (items: readonly unknown[]) => ({ type: 'description-list', items })

describe('derivedFieldViolations', () => {
  test('a derived list under a page bound to one record is fine', () => {
    const page = {
      dataSource: { table: '$param.table', mode: 'single', param: 'id' },
      components: [list([{ term: 'Name', field: 'name' }, { fieldsFrom: 'table' }])],
    }
    expect(derivedFieldViolations(page, label)).toEqual([])
  })

  test('a derived list with no record bound is refused, naming the page', () => {
    const page = { components: [list([{ fieldsFrom: 'table' }])] }
    const [message] = derivedFieldViolations(page, label)
    expect(message).toContain('page "record"')
    expect(message).toContain('fieldsFrom')
  })

  test('a list deriving its fields twice is refused', () => {
    const page = {
      dataSource: { table: 'suppliers', mode: 'single', param: 'id' },
      components: [list([{ fieldsFrom: 'table' }, { fieldsFrom: 'table' }])],
    }
    expect(derivedFieldViolations(page, label)).toHaveLength(1)
  })

  test('a list naming its pairs needs no record binding from this rule', () => {
    const page = { components: [list([{ term: 'Opens', detail: '8:00' }])] }
    expect(derivedFieldViolations(page, label)).toEqual([])
  })
})
