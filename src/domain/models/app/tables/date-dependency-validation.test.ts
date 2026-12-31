/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateDateDependencies } from './date-dependency-validation'

const tasks = (dependencies: { start: string; end: string; predecessors: string }) => ({
  tables: [
    {
      name: 'tasks',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'starts_on', type: 'date' },
        { name: 'ends_on', type: 'date' },
        { name: 'due_at', type: 'datetime' },
        {
          name: 'after',
          type: 'relationship',
          relatedTable: 'tasks',
          relationType: 'many-to-many',
        },
        {
          name: 'project',
          type: 'relationship',
          relatedTable: 'projects',
          relationType: 'many-to-one',
        },
      ],
      dateDependencies: dependencies,
    },
  ],
})

const valid = { start: 'starts_on', end: 'ends_on', predecessors: 'after' }

describe('validateDateDependencies', () => {
  test('accepts two date fields and a many-to-many link to the table itself', () => {
    expect(validateDateDependencies(tasks(valid))).toBe(true)
  })

  test('refuses a start that is not a date, and an end the table lacks', () => {
    expect(validateDateDependencies(tasks({ ...valid, start: 'title' }))).toBe(
      'Table "tasks": dateDependencies.start names "title", which is not a date or datetime field of the table'
    )
    expect(validateDateDependencies(tasks({ ...valid, end: 'nope' }))).toContain(
      'dateDependencies.end names "nope"'
    )
  })

  test('refuses a date start with a datetime end', () => {
    expect(validateDateDependencies(tasks({ ...valid, end: 'due_at' }))).toBe(
      'Table "tasks": dateDependencies.start and end must both be date fields or both be datetime fields'
    )
  })

  test('refuses predecessors that are not a link to the table itself', () => {
    expect(validateDateDependencies(tasks({ ...valid, predecessors: 'project' }))).toBe(
      'Table "tasks": dateDependencies.predecessors names "project", which is not a link from the table to itself'
    )
  })
})
