/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { termOf, translatePolicy, withRowSecurity } from './row-security-mapper-service'
import { planTables } from './table-mapper-service'
import type { CanonicalBase, CanonicalTable } from './canonical-base'

type Policy = NonNullable<CanonicalTable['rowSecurity']>['policies'][number]

const policy = (overrides: Partial<Policy>): Policy => ({
  name: 'p',
  permissive: true,
  roles: ['authenticated'],
  command: 'SELECT',
  using: 'true',
  ...overrides,
})

const OWNERS: ReadonlySet<string> = new Set(['owner_id'])

describe('termOf', () => {
  test('reads `true`, `auth.role()` and the three owner spellings as pg_policies deparses them', () => {
    expect(termOf('true')).toEqual({ kind: 'true' })
    expect(termOf("(auth.role() = 'authenticated'::text)")).toEqual({ kind: 'authenticated' })
    for (const expression of [
      '(auth.uid() = owner_id)',
      '(owner_id = auth.uid())',
      '(( SELECT auth.uid() AS uid) = owner_id)',
      '(select auth.uid()) = "owner_id"',
    ])
      expect(termOf(expression)).toEqual({ kind: 'owner', column: 'owner_id' })
  })

  test('anything else is outside the table', () => {
    for (const expression of [
      'false',
      "(owner_id = '7b1c6a52-1f0e-4f43-9a51-2a3f6d0e8c11'::uuid)",
      '(team_id IN ( SELECT m.team_id FROM memberships m WHERE (m.user_id = auth.uid())))',
      "(auth.jwt() ->> 'role' = 'admin')",
      '((auth.uid())::text = owner_id)',
    ])
      expect(termOf(expression)).toBeUndefined()
  })
})

describe('translatePolicy', () => {
  test('`true` opens to everyone under anon or public, to signed-in users under authenticated', () => {
    expect(translatePolicy(policy({ roles: ['anon'] }), OWNERS)).toEqual({ grant: 'all' })
    expect(translatePolicy(policy({ roles: ['public'] }), OWNERS)).toEqual({ grant: 'all' })
    expect(translatePolicy(policy({}), OWNERS)).toEqual({ grant: 'authenticated' })
  })

  test("`auth.role() = 'authenticated'` opens to signed-in users under any role", () => {
    const check = "(auth.role() = 'authenticated'::text)"
    expect(
      translatePolicy(
        policy({ roles: ['public'], command: 'INSERT', using: undefined, check }),
        OWNERS
      )
    ).toEqual({ grant: 'authenticated' })
  })

  test('an owner rule needs a user column, and an authenticated or public role', () => {
    const using = '(auth.uid() = owner_id)'
    expect(translatePolicy(policy({ using }), OWNERS)).toEqual({
      grant: 'authenticated',
      owner: 'owner_id',
    })
    expect(translatePolicy(policy({ using, roles: ['anon'] }), OWNERS)).toHaveProperty('unmapped')
    expect(translatePolicy(policy({ using }), new Set())).toHaveProperty('unmapped')
  })

  test('an update maps only when its USING and WITH CHECK say the same', () => {
    const owner = '(owner_id = auth.uid())'
    expect(
      translatePolicy(policy({ command: 'UPDATE', using: owner, check: owner }), OWNERS)
    ).toEqual({ grant: 'authenticated', owner: 'owner_id' })
    expect(
      translatePolicy(policy({ command: 'UPDATE', using: owner, check: 'true' }), OWNERS)
    ).toHaveProperty('unmapped')
  })

  test('a restrictive policy, a custom role or an untranslated expression is closed', () => {
    for (const unmapped of [
      policy({ permissive: false }),
      policy({ roles: ['service_role'] }),
      policy({ using: '(team_id IN ( SELECT 1))' }),
      policy({ command: 'INSERT', using: undefined, check: undefined }),
    ]) {
      const result = translatePolicy(unmapped, OWNERS)
      expect(result).toHaveProperty('unmapped')
      expect('unmapped' in result ? result.unmapped : '').toMatch(/closed to admin/)
    }
  })
})

/** A base of one table with an owner column and the given row-level security. */
const baseOf = (rowSecurity: CanonicalTable['rowSecurity']): CanonicalBase => ({
  tool: 'supabase',
  sourceId: 'supabase',
  name: 'Supabase',
  tables: [
    {
      sourceId: 'public.tasks',
      name: 'tasks',
      fields: [
        { sourceId: 'title', name: 'title', sourceType: 'text' },
        { sourceId: 'owner_id', name: 'owner_id', sourceType: 'auth.users' },
        { sourceId: 'editor_id', name: 'editor_id', sourceType: 'auth.users' },
      ],
      views: [],
      records: [],
      ...(rowSecurity === undefined ? {} : { rowSecurity }),
    },
  ],
  users: [],
  neverImportable: [],
})

const secured = (rowSecurity: CanonicalTable['rowSecurity']) =>
  withRowSecurity(planTables(baseOf(rowSecurity), { tool: 'supabase', into: EMPTY_APP }))

const CLOSED = { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] }

describe('withRowSecurity', () => {
  test('leaves a plan with no row-level security unchanged', () => {
    const plan = planTables(baseOf(undefined), { tool: 'supabase', into: EMPTY_APP })
    expect(withRowSecurity(plan)).toBe(plan)
  })

  test('closes every operation of a table with row-level security off, and says so', () => {
    const plan = secured({ enabled: false, policies: [policy({})] })
    expect(plan.tables[0]?.entry['permissions']).toEqual(CLOSED)
    expect(plan.permissions?.tables[0]?.rowSecurity).toBe('disabled')
    expect(plan.todo.some((item) => /row-level security/i.test(item.reason))).toBe(true)
  })

  test('closes an operation no policy covers', () => {
    const plan = secured({ enabled: true, policies: [] })
    expect(plan.tables[0]?.entry['permissions']).toEqual(CLOSED)
  })

  test('joins the owner rules of several mapped policies on one operation with or', () => {
    const plan = secured({
      enabled: true,
      policies: [
        policy({ name: 'owner', using: '(auth.uid() = owner_id)' }),
        policy({ name: 'editor', using: '(editor_id = auth.uid())' }),
      ],
    })
    expect(plan.tables[0]?.entry['rowLevelPermissions']).toEqual({
      read: {
        when: {
          logic: 'or',
          conditions: [
            { field: 'owner_id', operator: 'eq', value: '$currentUser.id' },
            { field: 'editor_id', operator: 'eq', value: '$currentUser.id' },
          ],
        },
      },
    })
  })

  test('one mapped policy with no row rule makes the operation unconditional', () => {
    const plan = secured({
      enabled: true,
      policies: [policy({ name: 'owner', using: '(auth.uid() = owner_id)' }), policy({})],
    })
    expect(plan.tables[0]?.entry['permissions']).toMatchObject({ read: 'authenticated' })
    expect(plan.tables[0]?.entry['rowLevelPermissions']).toBeUndefined()
  })

  test('policies under different grants on one operation close it, and are reported unmapped', () => {
    const plan = secured({
      enabled: true,
      policies: [
        policy({ name: 'anyone', roles: ['anon'] }),
        policy({ name: 'owner', using: '(auth.uid() = owner_id)' }),
      ],
    })
    expect(plan.tables[0]?.entry['permissions']).toEqual(CLOSED)
    expect(plan.permissions?.tables[0]?.policies.map((one) => one.outcome)).toEqual([
      'unmapped',
      'unmapped',
    ])
  })

  test('an ALL owner policy writes the owner rule on the four operations, update as write', () => {
    const plan = secured({
      enabled: true,
      policies: [policy({ command: 'ALL', using: '(auth.uid() = owner_id)' })],
    })
    const rule = { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } }
    expect(plan.tables[0]?.entry['rowLevelPermissions']).toEqual({
      read: rule,
      create: rule,
      write: rule,
      delete: rule,
    })
    expect(plan.permissions?.tables[0]?.operations[0]).toEqual({
      operation: 'read',
      outcome: 'translated',
      grant: 'authenticated',
      ownerField: 'owner_id',
    })
  })
})
