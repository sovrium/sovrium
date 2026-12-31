/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { coerceScalarsForArrayColumns } from './coerce-array-columns'
import type { App } from '@/domain/models/app'

const link = (name: string, relationType: string) => ({
  name,
  type: 'relationship',
  relatedTable: 'programmes',
  relationType,
})

const app = {
  tables: [
    {
      name: 'enrolments',
      fields: [
        { name: 'topics', type: 'multi-select' },
        link('programmes', 'many-to-many'),
        link('mentor', 'many-to-one'),
      ],
    },
  ],
} as unknown as App

describe('coerceScalarsForArrayColumns', () => {
  test('one chosen option, or one record of a link to several, is a list of one', () => {
    expect(
      coerceScalarsForArrayColumns(
        { topics: 'Hono', programmes: '3', mentor: '7' },
        app,
        'enrolments'
      )
    ).toEqual({ topics: ['Hono'], programmes: ['3'], mentor: '7' })
  })

  test('a list, and an answer of nothing, pass as they are', () => {
    const answers = { topics: ['Hono', 'Bun'], programmes: null }
    expect(coerceScalarsForArrayColumns(answers, app, 'enrolments')).toEqual(answers)
  })
})
