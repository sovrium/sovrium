/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  validateAggregateParam,
  validateFilterParam,
  validateGroupByParam,
} from './field-permission-validation'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

type StubResponse = { readonly status: number; readonly body: unknown }

/**
 * Minimal Context stub. The validator touches c.json(body, status), and reads
 * the day-window params (`?dayField=`, `?days=`), which no request here sends.
 */
function createStubContext(): { readonly c: Context; readonly captured: StubResponse[] } {
  const captured: StubResponse[] = []
  const c = {
    req: { query: () => undefined },
    json: (body: unknown, status: number) => {
      captured.push({ status, body })
      return { status, body } as unknown as Response
    },
  } as unknown as Context
  return { c, captured }
}

const FIELDS = [
  { name: 'name', type: 'single-line-text' },
  { name: 'salary', type: 'currency' },
  { name: 'email', type: 'email' },
  { name: 'notes', type: 'long-text' },
]

/** App whose table declares no `permissions.fields` — the built-in defaults apply. */
const defaultRulesApp = {
  name: 'test-app',
  tables: [{ id: 1, name: 'employees', fields: FIELDS }],
} as unknown as App

/**
 * App whose table restricts `notes` to admins explicitly. `notes` is long-text,
 * which no built-in default rule excludes for a member, so only the explicit
 * grant can deny it.
 */
const explicitFieldsApp = {
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'employees',
      fields: FIELDS,
      permissions: { read: 'authenticated', fields: [{ field: 'notes', read: ['admin'] }] },
    },
  ],
} as unknown as App

describe('validateGroupByParam', () => {
  test('returns undefined when groupBy is not provided', () => {
    const { c, captured } = createStubContext()
    const result = validateGroupByParam(undefined, {
      app: defaultRulesApp,
      tableName: 'employees',
      userRole: 'viewer',
      userGroups: [],
      c,
    })
    expect(result).toBeUndefined()
    expect(captured).toHaveLength(0)
  })

  test('returns undefined when groupBy is an empty string (after trim)', () => {
    const { c, captured } = createStubContext()
    const result = validateGroupByParam('   ', {
      app: defaultRulesApp,
      tableName: 'employees',
      userRole: 'viewer',
      userGroups: [],
      c,
    })
    expect(result).toBeUndefined()
    expect(captured).toHaveLength(0)
  })

  test('returns the hidden-field 404 when the field does not exist on the table (S1)', () => {
    const { c, captured } = createStubContext()
    validateGroupByParam('nonexistent', {
      app: defaultRulesApp,
      tableName: 'employees',
      userRole: 'admin',
      userGroups: [],
      c,
    })
    expect(captured).toHaveLength(1)
    expect(captured[0]?.status).toBe(404)
    expect(captured[0]?.body).toMatchObject({
      success: false,
      code: 'NOT_FOUND',
    })
  })

  test('returns 404 NOT_FOUND when viewer tries to group by a restricted field (S1 anti-enumeration)', () => {
    const { c, captured } = createStubContext()
    validateGroupByParam('email', {
      app: defaultRulesApp,
      tableName: 'employees',
      userRole: 'viewer',
      userGroups: [],
      c,
    })
    expect(captured).toHaveLength(1)
    expect(captured[0]?.status).toBe(404)
    expect(captured[0]?.body).toMatchObject({
      success: false,
      code: 'NOT_FOUND',
    })
  })

  test('returns 404 NOT_FOUND when member tries to group by salary (S1 anti-enumeration)', () => {
    const { c, captured } = createStubContext()
    validateGroupByParam('salary', {
      app: defaultRulesApp,
      tableName: 'employees',
      userRole: 'member',
      userGroups: [],
      c,
    })
    expect(captured).toHaveLength(1)
    expect(captured[0]?.status).toBe(404)
  })

  test('returns undefined for admin grouping by any field', () => {
    const { c, captured } = createStubContext()
    expect(
      validateGroupByParam('name', {
        app: defaultRulesApp,
        tableName: 'employees',
        userRole: 'admin',
        userGroups: [],
        c,
      })
    ).toBeUndefined()
    expect(
      validateGroupByParam('salary', {
        app: defaultRulesApp,
        tableName: 'employees',
        userRole: 'admin',
        userGroups: [],
        c,
      })
    ).toBeUndefined()
    expect(
      validateGroupByParam('email', {
        app: defaultRulesApp,
        tableName: 'employees',
        userRole: 'admin',
        userGroups: [],
        c,
      })
    ).toBeUndefined()
    expect(captured).toHaveLength(0)
  })

  test('returns undefined for viewer grouping by an allowed field (name)', () => {
    const { c, captured } = createStubContext()
    const result = validateGroupByParam('name', {
      app: defaultRulesApp,
      tableName: 'employees',
      userRole: 'viewer',
      userGroups: [],
      c,
    })
    expect(result).toBeUndefined()
    expect(captured).toHaveLength(0)
  })

  test('returns 404 NOT_FOUND when a member groups by a field restricted via permissions.fields', () => {
    const { c, captured } = createStubContext()
    validateGroupByParam('notes', {
      app: explicitFieldsApp,
      tableName: 'employees',
      userRole: 'member',
      userGroups: [],
      c,
    })
    expect(captured).toHaveLength(1)
    expect(captured[0]?.status).toBe(404)
    expect(captured[0]?.body).toMatchObject({
      success: false,
      code: 'NOT_FOUND',
    })
  })

  test('returns undefined when the same restricted field is grouped by an admin', () => {
    const { c, captured } = createStubContext()
    const result = validateGroupByParam('notes', {
      app: explicitFieldsApp,
      tableName: 'employees',
      userRole: 'admin',
      userGroups: [],
      c,
    })
    expect(result).toBeUndefined()
    expect(captured).toHaveLength(0)
  })

  test('an explicit permissions.fields block does not restrict fields it omits', () => {
    const { c, captured } = createStubContext()
    // `name` has no entry, so it inherits the table-level read permission.
    const result = validateGroupByParam('name', {
      app: explicitFieldsApp,
      tableName: 'employees',
      userRole: 'member',
      userGroups: [],
      c,
    })
    expect(result).toBeUndefined()
    expect(captured).toHaveLength(0)
  })
})

/** Access context for a member on the table that restricts `notes` to admins. */
const member = (c: Context) => ({
  app: explicitFieldsApp,
  tableName: 'employees',
  userRole: 'member',
  userGroups: [],
  c,
})

describe('validateFilterParam', () => {
  test('returns undefined when no filter is supplied', () => {
    const { c, captured } = createStubContext()
    expect(validateFilterParam(undefined, member(c))).toBeUndefined()
    expect(captured).toHaveLength(0)
  })

  test('returns 404 NOT_FOUND for a restricted field in a flat leaf (S1)', () => {
    const { c, captured } = createStubContext()
    validateFilterParam({ and: [{ field: 'notes', operator: 'equals', value: 'x' }] }, member(c))
    expect(captured).toHaveLength(1)
    expect(captured[0]?.status).toBe(404)
    expect(captured[0]?.body).toMatchObject({ success: false, code: 'NOT_FOUND' })
  })

  test('returns 404 for the SAME leaf wrapped in a nested group', () => {
    // A group node carries no `.field`, so the walker descends into it: a leaf
    // is judged the same at any depth.
    const { c, captured } = createStubContext()
    validateFilterParam(
      { and: [{ or: [{ field: 'notes', operator: 'equals', value: 'x' }] }] },
      member(c)
    )
    expect(captured).toHaveLength(1)
    expect(captured[0]?.status).toBe(404)
  })

  test('recurses through several levels and through `or` as well as `and`', () => {
    const { c, captured } = createStubContext()
    validateFilterParam(
      {
        and: [
          { field: 'name', operator: 'equals', value: 'Ada' },
          { or: [{ and: [{ field: 'notes', operator: 'contains', value: 'x' }] }] },
        ],
      },
      member(c)
    )
    expect(captured).toHaveLength(1)
    expect(captured[0]?.status).toBe(404)
  })

  test('allows a nested group that names only readable fields', () => {
    // The positive control: refusing every nested filter would satisfy the
    // denials above and break the composite predicates nesting exists for.
    const { c, captured } = createStubContext()
    const result = validateFilterParam(
      { and: [{ or: [{ field: 'name', operator: 'equals', value: 'Ada' }] }] },
      member(c)
    )
    expect(result).toBeUndefined()
    expect(captured).toHaveLength(0)
  })

  test('allows the system `id` field, which powers export-selected and record scoping', () => {
    const { c, captured } = createStubContext()
    const result = validateFilterParam(
      { and: [{ field: 'id', operator: 'in', value: ['1', '2'] }] },
      member(c)
    )
    expect(result).toBeUndefined()
    expect(captured).toHaveLength(0)
  })

  test('applies the built-in default rules, not only explicit permissions.fields', () => {
    // `salary` is currency and the table declares no `permissions.fields`, so
    // only the built-in member default can deny it.
    const { c, captured } = createStubContext()
    validateFilterParam(
      { and: [{ field: 'salary', operator: 'greaterThan', value: 1 }] },
      {
        app: defaultRulesApp,
        tableName: 'employees',
        userRole: 'member',
        userGroups: [],
        c,
      }
    )
    expect(captured).toHaveLength(1)
    expect(captured[0]?.status).toBe(404)
  })

  test('an admin outranks a read allowlist that does not name admin', () => {
    const { c, captured } = createStubContext()
    const result = validateFilterParam(
      { and: [{ or: [{ field: 'notes', operator: 'equals', value: 'x' }] }] },
      { app: explicitFieldsApp, tableName: 'employees', userRole: 'admin', userGroups: [], c }
    )
    expect(result).toBeUndefined()
    expect(captured).toHaveLength(0)
  })

  test('walks into the groups of a node that also names a readable field', () => {
    // The SQL builder reads a node with no operator as a group, so a group
    // under a node naming a field is compiled and must be checked too.
    const { c, captured } = createStubContext()
    validateFilterParam(
      { and: [{ field: 'name', and: [{ field: 'notes', operator: 'equals', value: 'x' }] }] },
      member(c)
    )
    expect(captured).toHaveLength(1)
    expect(captured[0]?.status).toBe(404)
  })

  test('refuses a field that is not a name, as a field that does not exist', () => {
    const { c, captured } = createStubContext()
    validateFilterParam({ and: [{ field: ['notes'], operator: 'equals', value: 'x' }] }, member(c))
    expect(captured).toHaveLength(1)
    expect(captured[0]?.status).toBe(404)
  })

  test('ignores non-object nodes rather than throwing (the filter is raw JSON.parse output)', () => {
    const { c, captured } = createStubContext()
    expect(validateFilterParam({ and: [null, 42, 'notes'] }, member(c))).toBeUndefined()
    expect(captured).toHaveLength(0)
  })
})

describe('a field read grant naming a group', () => {
  const groupGrantApp = {
    name: 'test-app',
    tables: [
      {
        id: 1,
        name: 'employees',
        fields: FIELDS,
        permissions: { read: 'authenticated', fields: [{ field: 'notes', read: ['group:hr'] }] },
      },
    ],
  } as unknown as App
  const asMember = (c: Context, userGroups: readonly string[]) => ({
    app: groupGrantApp,
    tableName: 'employees',
    userRole: 'member',
    userGroups,
    c,
  })
  const notesFilter = { and: [{ field: 'notes', operator: 'equals', value: 'x' }] }

  test('lets a member of the group filter and group by the field', () => {
    const { c, captured } = createStubContext()
    expect(validateFilterParam(notesFilter, asMember(c, ['hr']))).toBeUndefined()
    expect(validateGroupByParam('notes', asMember(c, ['hr']))).toBeUndefined()
    expect(captured).toHaveLength(0)
  })

  test('refuses a caller in another group or in none, as for a missing field', () => {
    const { c, captured } = createStubContext()
    validateFilterParam(notesFilter, asMember(c, ['sales']))
    validateGroupByParam('notes', asMember(c, []))
    expect(captured.map((response) => response.status)).toEqual([404, 404])
  })
})

describe('a distinct count over a masked field', () => {
  const maskedApp = {
    name: 'test-app',
    auth: { roles: [{ name: 'billing', level: 50 }] },
    tables: [
      {
        id: 1,
        name: 'employees',
        fields: FIELDS,
        permissions: { read: 'all' },
        dataProtection: [
          { detect: 'email', fields: ['email'], action: 'mask', revealTo: ['billing'] },
        ],
      },
    ],
  } as unknown as App
  const ask = (aggregate: Record<string, readonly string[]>, userRole: string) => {
    const { c, captured } = createStubContext()
    validateAggregateParam(aggregate, {
      app: maskedApp,
      tableName: 'employees',
      userRole,
      userGroups: [],
      c,
    })
    return captured.map((response) => response.status)
  }

  test('is refused with the hidden-field 404 for a reader the mask hides it from', () => {
    expect(ask({ countDistinct: ['email'] }, 'member')).toEqual([404])
  })

  test('is answered to a revealTo reader, and an empty count to everyone', () => {
    expect(ask({ countDistinct: ['email'] }, 'billing')).toEqual([])
    expect(ask({ countEmpty: ['email'] }, 'member')).toEqual([])
    expect(ask({ countDistinct: ['name'] }, 'member')).toEqual([])
  })
})
