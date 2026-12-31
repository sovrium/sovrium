/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateComputedFieldForeignKeys } from './computed-field-foreign-key-validation'

interface FieldLike {
  readonly name: string
  readonly type: string
  readonly relatedTable?: string
  readonly relationType?: string
  readonly relationshipField?: string
}

const project = (fields: readonly FieldLike[]) => ({
  name: 'projects',
  fields: [
    { name: 'tasks', type: 'relationship', relatedTable: 'tasks', relationType: 'one-to-many' },
    { name: 'taskCount', type: 'count', relationshipField: 'tasks' },
    ...fields,
  ],
})

const task = (fields: readonly FieldLike[]) => ({ name: 'tasks', fields })

const backReference = (name: string) => ({
  name,
  type: 'relationship',
  relatedTable: 'projects',
  relationType: 'many-to-one',
})

describe('validateComputedFieldForeignKeys', () => {
  test('accepts a count whose child declares exactly one relationship back', () => {
    const tables = [project([]), task([backReference('project')])]
    expect(validateComputedFieldForeignKeys({ tables })).toEqual([])
  })

  test('refuses a count whose child declares no relationship back', () => {
    const [message] = validateComputedFieldForeignKeys({ tables: [project([]), task([])] })
    expect(message).toContain("Table 'projects' field 'taskCount' cannot resolve the foreign key")
    expect(message).toContain('declares no relationship back')
  })

  test('refuses an ambiguous back reference and names the candidates', () => {
    const tables = [project([]), task([backReference('owner'), backReference('reviewer')])]
    const [message] = validateComputedFieldForeignKeys({ tables })
    expect(message).toContain('ambiguous')
  })

  test('leaves a relationship nobody aggregates over alone', () => {
    const tables = [{ name: 'a', fields: [{ name: 'b', type: 'relationship', relatedTable: 'c' }] }]
    expect(validateComputedFieldForeignKeys({ tables })).toEqual([])
    expect(validateComputedFieldForeignKeys({})).toEqual([])
  })

  test('refuses a lookup through a one-to-many whose child declares no relationship back', () => {
    const lookup = { name: 'taskTitles', type: 'lookup', relationshipField: 'tasks' }
    const messages = validateComputedFieldForeignKeys({ tables: [project([lookup]), task([])] })
    expect(messages).toHaveLength(2)
    expect(messages[1]).toContain(
      "field 'taskTitles' cannot resolve the foreign key for one-to-many relationship 'tasks'"
    )
  })

  test('accepts a lookup through a link whose key this table holds', () => {
    const tables = [
      {
        name: 'tasks',
        fields: [
          backReference('project'),
          { name: 'projectName', type: 'lookup', relationshipField: 'project' },
        ],
      },
      { name: 'projects', fields: [] },
    ]
    expect(validateComputedFieldForeignKeys({ tables })).toEqual([])
  })
})
