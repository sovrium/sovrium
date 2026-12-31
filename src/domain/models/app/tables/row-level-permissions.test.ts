/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  RowLevelFilterOperatorSchema,
  RowLevelPermissionsSchema,
  RowLevelPredicateSchema,
} from './row-level-permissions'

describe('RowLevelFilterOperatorSchema', () => {
  const decode = Schema.decodeUnknownSync(RowLevelFilterOperatorSchema)

  test('accepts eq, neq, in and contains operators', () => {
    expect(decode('eq')).toBe('eq')
    expect(decode('neq')).toBe('neq')
    expect(decode('in')).toBe('in')
    expect(decode('contains')).toBe('contains')
  })

  test('rejects unknown operators', () => {
    expect(() => decode('includes')).toThrow()
    expect(() => decode('gt')).toThrow()
    expect(() => decode('like')).toThrow()
  })
})

describe('RowLevelPredicateSchema', () => {
  const decode = Schema.decodeUnknownSync(RowLevelPredicateSchema)

  test('accepts literal value with eq', () => {
    const result = decode({ field: 'status', operator: 'eq', value: 'published' })
    expect(result.value).toBe('published')
  })

  test('accepts array value with in', () => {
    const result = decode({ field: 'id', operator: 'in', value: ['a', 'b'] })
    expect(Array.isArray(result.value)).toBe(true)
  })

  test('accepts $currentUser scalar reference', () => {
    const result = decode({
      field: 'author_id',
      operator: 'eq',
      value: { kind: 'currentUser', path: { kind: 'scalar', name: 'id' } },
    })
    expect(result.field).toBe('author_id')
  })

  test('accepts $currentUser assignment reference', () => {
    const result = decode({
      field: 'client_id',
      operator: 'in',
      value: { kind: 'currentUser', path: { kind: 'assignment', tableSlug: 'clients' } },
    })
    expect(result.operator).toBe('in')
  })

  test('accepts a $currentUser assignment reference narrowed to one grant role', () => {
    const result = decode({
      field: 'project',
      operator: 'in',
      value: {
        kind: 'currentUser',
        path: { kind: 'assignment', tableSlug: 'projects', role: 'project-manager' },
      },
    })
    expect(result.value).toEqual({
      kind: 'currentUser',
      path: { kind: 'assignment', tableSlug: 'projects', role: 'project-manager' },
    })
  })

  test('rejects an empty grant role on an assignment reference', () => {
    expect(() =>
      decode({
        field: 'project',
        operator: 'in',
        value: {
          kind: 'currentUser',
          path: { kind: 'assignment', tableSlug: 'projects', role: '' },
        },
      })
    ).toThrow()
  })

  test('accepts contains with a $currentUser scalar reference', () => {
    const result = decode({
      field: 'project.managers',
      operator: 'contains',
      value: { kind: 'currentUser', path: { kind: 'scalar', name: 'id' } },
    })
    expect(result.operator).toBe('contains')
  })

  test('accepts $currentUser activeAssignment reference', () => {
    const result = decode({
      field: 'project_id',
      operator: 'eq',
      value: { kind: 'currentUser', path: { kind: 'activeAssignment' } },
    })
    expect(result.field).toBe('project_id')
  })

  test('rejects empty field', () => {
    expect(() => decode({ field: '', operator: 'eq', value: 'x' })).toThrow()
  })

  test('rejects unknown operator', () => {
    expect(() => decode({ field: 'x', operator: 'gte', value: 1 })).toThrow()
  })
})

describe('RowLevelPermissionsSchema', () => {
  const decode = Schema.decodeUnknownSync(RowLevelPermissionsSchema)

  test('accepts empty struct (all ops omitted)', () => {
    const result = decode({})
    expect(result.read).toBeUndefined()
  })

  test('accepts read.when predicate alone', () => {
    const result = decode({
      read: {
        when: {
          field: 'client_id',
          operator: 'in',
          value: { kind: 'currentUser', path: { kind: 'assignment', tableSlug: 'clients' } },
        },
      },
    })
    const when = result.read?.when
    expect(when && 'operator' in when ? when.operator : undefined).toBe('in')
  })

  test('accepts all four CRUD predicates simultaneously', () => {
    const predicate = {
      field: 'author_id',
      operator: 'eq' as const,
      value: {
        kind: 'currentUser' as const,
        path: { kind: 'scalar' as const, name: 'id' as const },
      },
    }
    const result = decode({
      read: { when: predicate },
      write: { when: predicate },
      create: { when: predicate },
      delete: { when: predicate },
    })
    expect(result.read).toBeDefined()
    expect(result.write).toBeDefined()
    expect(result.create).toBeDefined()
    expect(result.delete).toBeDefined()
  })

  test('accepts a composite OR read.when group', () => {
    const result = decode({
      read: {
        when: {
          logic: 'or',
          conditions: [
            { field: 'client_id', operator: 'in', value: '$currentUser.assignments.clients' },
            { field: 'id', operator: 'in', value: '$currentUser.assignments.projets' },
          ],
        },
      },
    })
    const when = result.read?.when
    expect(when && 'conditions' in when ? when.logic : undefined).toBe('or')
    expect(when && 'conditions' in when ? when.conditions.length : 0).toBe(2)
  })

  test('accepts a nested AND-inside-OR group', () => {
    const result = decode({
      read: {
        when: {
          logic: 'or',
          conditions: [
            { field: 'client_id', operator: 'in', value: '$currentUser.assignments.clients' },
            {
              logic: 'and',
              conditions: [
                { field: 'id', operator: 'in', value: '$currentUser.assignments.projets' },
                { field: 'client_id', operator: 'eq', value: 'c2' },
              ],
            },
          ],
        },
      },
    })
    expect(result.read?.when).toBeDefined()
  })

  test('rejects a group with an empty conditions array', () => {
    expect(() => decode({ read: { when: { logic: 'and', conditions: [] } } })).toThrow()
  })
})

describe('RowLevelPermissionsSchema exemptRoles', () => {
  const decode = Schema.decodeUnknownSync(RowLevelPermissionsSchema)
  const published = { field: 'status', operator: 'eq', value: 'Published' } as const

  test('accepts the roles an operation does not narrow, on each operation', () => {
    const rules = decode({
      read: { when: published, exemptRoles: ['editor'] },
      write: { when: published, exemptRoles: ['editor', 'admin'] },
    })
    expect(rules.read?.exemptRoles).toEqual(['editor'])
    expect(rules.write?.exemptRoles).toEqual(['editor', 'admin'])
  })

  test('refuses an empty list', () => {
    expect(() => decode({ read: { when: published, exemptRoles: [] } })).toThrow('lists no role')
  })

  test('refuses all and authenticated, since a visitor is never exempt', () => {
    for (const role of ['all', 'authenticated']) {
      expect(() => decode({ read: { when: published, exemptRoles: [role] } })).toThrow(
        `exemptRoles names ${JSON.stringify(role)}`
      )
    }
  })
})

describe('RowLevelPredicateSchema attribute reference', () => {
  test('accepts a typed reference to a value on the account', () => {
    const decode = Schema.decodeUnknownSync(RowLevelPredicateSchema)
    const predicate = decode({
      field: 'region',
      operator: 'eq',
      value: { kind: 'currentUser', path: { kind: 'attribute', name: 'region' } },
    })
    expect(predicate.value).toEqual({
      kind: 'currentUser',
      path: { kind: 'attribute', name: 'region' },
    })
  })
})
