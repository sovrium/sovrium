/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllSelectOptionSources } from './select-option-source-validation'

const categories = {
  name: 'categories',
  fields: [{ name: 'name' }, { name: 'archived' }],
}

const pageWith = (component: unknown) => [
  { name: 'dashboard', path: '/dashboard', components: [component] },
]

/** An app whose one filter bar reads its `category` choices through `optionsSource`. */
const bar = (optionsSource: unknown) => ({
  tables: [categories],
  pages: pageWith({
    type: 'filter-bar',
    fields: [{ name: 'category', kind: 'select', optionsSource }],
  }),
})

describe('validateAllSelectOptionSources', () => {
  test('passes when there are no pages', () => {
    expect(validateAllSelectOptionSources({})).toBe(true)
  })

  test('passes when no select declares a dataSource', () => {
    const app = {
      tables: [categories],
      pages: pageWith({ type: 'select', options: [{ label: 'A', value: 'a' }] }),
    }
    expect(validateAllSelectOptionSources(app)).toBe(true)
  })

  test('passes a valid binding', () => {
    const app = {
      tables: [categories],
      pages: pageWith({
        type: 'select',
        dataSource: { table: 'categories', displayField: 'name' },
      }),
    }
    expect(validateAllSelectOptionSources(app)).toBe(true)
  })

  test('rejects a select declaring BOTH options and dataSource', () => {
    const app = {
      tables: [categories],
      pages: pageWith({
        type: 'select',
        options: [{ label: 'A', value: 'a' }],
        dataSource: { table: 'categories', displayField: 'name' },
      }),
    }
    const result = validateAllSelectOptionSources(app)
    expect(result).toContain('mutually exclusive')
  })

  test('rejects a binding to an undeclared table and lists the available ones', () => {
    const app = {
      tables: [categories],
      pages: pageWith({ type: 'select', dataSource: { table: 'tags', displayField: 'name' } }),
    }
    const result = validateAllSelectOptionSources(app)
    expect(result).toContain("table 'tags'")
    expect(result).toContain('Available tables: categories')
  })

  test('names the no-tables case explicitly', () => {
    const app = {
      pages: pageWith({ type: 'select', dataSource: { table: 'tags', displayField: 'name' } }),
    }
    expect(validateAllSelectOptionSources(app)).toContain('No tables are declared')
  })

  test('rejects a displayField that does not exist on the table', () => {
    // What this check exists for: a typo resolves every row to `undefined` and
    // renders a dropdown of blank rows that boots and validates.
    const app = {
      tables: [categories],
      pages: pageWith({
        type: 'select',
        dataSource: { table: 'categories', displayField: 'nmae' },
      }),
    }
    const result = validateAllSelectOptionSources(app)
    expect(result).toContain("displayField 'nmae'")
  })

  test('rejects a valueField that does not exist on the table', () => {
    const app = {
      tables: [categories],
      pages: pageWith({
        type: 'select',
        dataSource: { table: 'categories', displayField: 'name', valueField: 'uuid' },
      }),
    }
    expect(validateAllSelectOptionSources(app)).toContain("valueField 'uuid'")
  })

  test("accepts the implicit 'id' field even though it is absent from fields[]", () => {
    const app = {
      tables: [categories],
      pages: pageWith({
        type: 'select',
        dataSource: { table: 'categories', displayField: 'name', valueField: 'id' },
      }),
    }
    expect(validateAllSelectOptionSources(app)).toBe(true)
  })

  test('finds a select nested inside a form — where the docs put form controls', () => {
    const app = {
      tables: [categories],
      pages: pageWith({
        type: 'form',
        children: [
          { type: 'input', props: { name: 'title' } },
          { type: 'select', dataSource: { table: 'tags', displayField: 'name' } },
        ],
      }),
    }
    expect(validateAllSelectOptionSources(app)).toContain("table 'tags'")
  })

  test('finds a select nested several containers deep', () => {
    const app = {
      tables: [categories],
      pages: pageWith({
        type: 'container',
        children: [
          {
            type: 'container',
            children: [{ type: 'select', dataSource: { table: 'tags', displayField: 'name' } }],
          },
        ],
      }),
    }
    expect(validateAllSelectOptionSources(app)).toContain("table 'tags'")
  })

  test('ignores a dataSource on a NON-select component', () => {
    const app = {
      tables: [categories],
      pages: pageWith({ type: 'table', dataSource: { table: 'categories' } }),
    }
    expect(validateAllSelectOptionSources(app)).toBe(true)
  })

  test('holds a filter bar field binding to the same check, naming the field', () => {
    expect(validateAllSelectOptionSources(bar({ table: 'categories', displayField: 'name' }))).toBe(
      true
    )
    const unknownTable = validateAllSelectOptionSources(
      bar({ table: 'programmes', displayField: 'name' })
    )
    expect(unknownTable).toContain("'programmes'")
    expect(unknownTable).toContain("Filter bar field 'category'")
    expect(
      validateAllSelectOptionSources(bar({ table: 'categories', displayField: 'title' }))
    ).toContain("displayField 'title'")
  })
})
