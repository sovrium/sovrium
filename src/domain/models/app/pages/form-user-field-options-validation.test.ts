/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formUserFieldOptionWarnings } from './form-user-field-options-validation'

const tables = [
  {
    name: 'projects',
    fields: [
      { name: 'title', type: 'single-line-text' },
      { name: 'lead_engineer', type: 'user' },
      { name: 'client_contact', type: 'user' },
    ],
  },
]

const pageWith = (fields: readonly unknown[]) => ({
  tables,
  pages: [
    {
      name: 'project',
      components: [
        {
          type: 'section',
          children: [
            {
              type: 'form',
              dataSource: { table: 'projects', mode: 'single' },
              fields,
            },
          ],
        },
      ],
    },
  ],
})

describe('formUserFieldOptionWarnings', () => {
  test('warns once per user field carrying options or optionsSource, naming the key', () => {
    const warnings = formUserFieldOptionWarnings(
      pageWith([
        { field: 'title', options: [{ value: 'a' }] },
        { field: 'lead_engineer', options: [{ value: 'u1' }] },
        { field: 'client_contact', optionsSource: { system: {} } },
      ])
    )
    expect(warnings).toHaveLength(2)
    expect(warnings[0]).toContain('"lead_engineer"')
    expect(warnings[0]).toContain('options does not apply to a user column')
    expect(warnings[1]).toContain('"client_contact"')
    expect(warnings[1]).toContain('optionsSource')
  })

  test('a form taking its table from its action is swept too', () => {
    const app = {
      tables,
      pages: [
        {
          name: 'new',
          components: [
            {
              type: 'form',
              action: { type: 'crud', table: 'projects' },
              fields: [{ field: 'lead_engineer', options: [], optionsSource: {} }],
            },
          ],
        },
      ],
    }
    expect(formUserFieldOptionWarnings(app)[0]).toContain('options and optionsSource do not apply')
  })

  test('nothing to say without those keys', () => {
    expect(formUserFieldOptionWarnings(pageWith([{ field: 'lead_engineer' }]))).toEqual([])
    expect(formUserFieldOptionWarnings({})).toEqual([])
  })
})
