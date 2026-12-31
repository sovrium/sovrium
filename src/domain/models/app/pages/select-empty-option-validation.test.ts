/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllSelectEmptyOptions } from './select-empty-option-validation'

/** One page holding one component, in the shape the walk expects. */
const pageWith = (component: Record<string, unknown>) => ({
  pages: [{ id: 'p', path: '/', components: [component] }],
})

describe('validateAllSelectEmptyOptions', () => {
  test('an app with no pages is valid', () => {
    expect(validateAllSelectEmptyOptions({})).toBe(true)
  })

  test('a select with no emptyOption is valid', () => {
    const app = pageWith({ type: 'select', options: [{ label: 'A', value: 'a' }] })
    expect(validateAllSelectEmptyOptions(app)).toBe(true)
  })

  test('emptyOption beside a system option source is valid', () => {
    const app = pageWith({
      type: 'select',
      native: true,
      emptyOption: { label: 'All automations' },
      dataSource: { system: { endpoint: '/api/admin/automations' }, labelKey: 'name' },
    })
    expect(validateAllSelectEmptyOptions(app)).toBe(true)
  })

  test('emptyOption beside a static list with no empty value is valid', () => {
    const app = pageWith({
      type: 'select',
      emptyOption: { label: 'Any status' },
      options: [{ label: 'Failed', value: 'failed' }],
    })
    expect(validateAllSelectEmptyOptions(app)).toBe(true)
  })

  test('refuses emptyOption with multiple: true, naming the control', () => {
    const app = pageWith({
      type: 'select',
      multiple: true,
      emptyOption: { label: 'All' },
      props: { id: 'status-filter' },
    })
    const result = validateAllSelectEmptyOptions(app)
    expect(result).toContain("Select 'status-filter'")
    expect(result).toContain('multiple')
  })

  test('refuses emptyOption beside a static option already submitting the empty string', () => {
    const app = pageWith({
      type: 'select',
      emptyOption: { label: 'All' },
      options: [
        { label: 'Everything', value: '' },
        { label: 'Failed', value: 'failed' },
      ],
    })
    const result = validateAllSelectEmptyOptions(app)
    expect(result).toContain('Everything')
    expect(result).toContain('empty string')
  })

  test('names an unnamed control as "A select"', () => {
    const app = pageWith({ type: 'select', multiple: true, emptyOption: { label: 'All' } })
    expect(validateAllSelectEmptyOptions(app)).toContain('A select')
  })

  test('finds a select nested inside a form and a container', () => {
    const app = {
      pages: [
        {
          id: 'p',
          path: '/',
          components: [
            {
              type: 'container',
              children: [
                {
                  type: 'form',
                  children: [{ type: 'select', multiple: true, emptyOption: { label: 'All' } }],
                },
              ],
            },
          ],
        },
      ],
    }
    expect(validateAllSelectEmptyOptions(app)).toContain('multiple')
  })

  test('an emptyOption on a NON-select node is not a select declaration', () => {
    const app = pageWith({ type: 'text', multiple: true, emptyOption: { label: 'All' } })
    expect(validateAllSelectEmptyOptions(app)).toBe(true)
  })
})
