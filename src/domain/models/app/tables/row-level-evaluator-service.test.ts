/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  assignmentScopeKey,
  assignmentScopeKeysOfRule,
  evaluateRecordAgainstPredicate,
  mapRowLevelOperator,
  parseAssignmentScopeKey,
  projectPredicateToFilter,
  projectWhenToFilter,
  resolvePredicateValue,
  rowRuleNamesCurrentUser,
  ruleNamesCurrentUser,
  rulesNameCurrentUser,
  signedOutContext,
  type CurrentUserContext,
} from './row-level-evaluator-service'
import { withHeldFields } from './row-rule-held-fields-service'
import type { RowLevelPredicate, RowLevelWhen } from '@/domain/models/app/tables/permissions'

const baseCtx = (overrides: Partial<CurrentUserContext> = {}): CurrentUserContext => ({
  userId: 'user-1',
  email: 'alice@example.com',
  role: 'customer-admin',
  isUnrestricted: false,
  assignments: new Map([['clients', ['c1', 'c2']]]),
  activeAssignment: 'c1',
  heldFields: new Map(),
  ...overrides,
})

const inAssignmentsClients: RowLevelPredicate = {
  field: 'client_id',
  operator: 'in',
  value: '$currentUser.assignments.clients',
}

const eqUserId: RowLevelPredicate = {
  field: 'author_id',
  operator: 'eq',
  value: { kind: 'currentUser', path: { kind: 'scalar', name: 'id' } },
}

describe('mapRowLevelOperator', () => {
  test('maps eq -> equals', () => {
    expect(mapRowLevelOperator('eq')).toBe('equals')
  })
  test('maps neq -> notEquals', () => {
    expect(mapRowLevelOperator('neq')).toBe('notEquals')
  })
  test('maps in -> in', () => {
    expect(mapRowLevelOperator('in')).toBe('in')
  })
  test('returns undefined for unknown operator', () => {
    // @ts-expect-error -- exercising defensive path
    expect(mapRowLevelOperator('startsWith')).toBeUndefined()
  })
})

describe('resolvePredicateValue', () => {
  test('returns literal arrays unchanged', () => {
    expect(resolvePredicateValue(['a', 'b'], baseCtx())).toEqual(['a', 'b'])
  })

  test('returns literal strings unchanged', () => {
    expect(resolvePredicateValue('plain', baseCtx())).toBe('plain')
  })

  test('resolves string-template `$currentUser.assignments.<table>`', () => {
    expect(resolvePredicateValue('$currentUser.assignments.clients', baseCtx())).toEqual([
      'c1',
      'c2',
    ])
  })

  test('resolves typed currentUser scalar id', () => {
    const value = {
      kind: 'currentUser' as const,
      path: { kind: 'scalar' as const, name: 'id' as const },
    }
    expect(resolvePredicateValue(value, baseCtx())).toBe('user-1')
  })

  test('resolves typed currentUser scalar isUnrestricted', () => {
    const value = {
      kind: 'currentUser' as const,
      path: { kind: 'scalar' as const, name: 'isUnrestricted' as const },
    }
    expect(resolvePredicateValue(value, baseCtx({ isUnrestricted: true }))).toBe(true)
  })

  test('returns empty array when assignments scope is missing', () => {
    expect(resolvePredicateValue('$currentUser.assignments.unknown', baseCtx())).toEqual([])
  })
})

describe('projectPredicateToFilter', () => {
  test('projects in/assignments to a `in` query filter clause', () => {
    expect(projectPredicateToFilter(inAssignmentsClients, baseCtx())).toEqual({
      field: 'client_id',
      operator: 'in',
      value: ['c1', 'c2'],
    })
  })

  test('projects eq/$currentUser.id to an `equals` clause', () => {
    expect(projectPredicateToFilter(eqUserId, baseCtx())).toEqual({
      field: 'author_id',
      operator: 'equals',
      value: 'user-1',
    })
  })

  test('returns undefined when the reference cannot resolve', () => {
    const predicate: RowLevelPredicate = {
      field: 'x',
      operator: 'eq',
      // Object literal that is not a typed currentUser ref
      value: { kind: 'unknown' } as never,
    }
    expect(projectPredicateToFilter(predicate, baseCtx())).toBeUndefined()
  })

  test('coerces single non-array values for `in` operator', () => {
    const predicate: RowLevelPredicate = {
      field: 'author_id',
      operator: 'in',
      value: { kind: 'currentUser', path: { kind: 'scalar', name: 'id' } },
    }
    expect(projectPredicateToFilter(predicate, baseCtx())).toEqual({
      field: 'author_id',
      operator: 'in',
      value: ['user-1'],
    })
  })
})

describe('evaluateRecordAgainstPredicate', () => {
  test('returns true when in-scope record satisfies `in` predicate', () => {
    const record = { client_id: 'c1', title: 'Acme bug' }
    expect(evaluateRecordAgainstPredicate(record, inAssignmentsClients, baseCtx())).toBe(true)
  })

  test('returns false when out-of-scope record fails `in` predicate', () => {
    const record = { client_id: 'c9', title: 'Globex bug' }
    expect(evaluateRecordAgainstPredicate(record, inAssignmentsClients, baseCtx())).toBe(false)
  })

  test('returns true for `eq` against current user id', () => {
    const record = { author_id: 'user-1', title: 'mine' }
    expect(evaluateRecordAgainstPredicate(record, eqUserId, baseCtx())).toBe(true)
  })

  test('returns false for `eq` when ids differ', () => {
    const record = { author_id: 'someone-else' }
    expect(evaluateRecordAgainstPredicate(record, eqUserId, baseCtx())).toBe(false)
  })

  test('returns false when scoping field is missing', () => {
    const record = { title: 'incomplete' }
    expect(evaluateRecordAgainstPredicate(record, inAssignmentsClients, baseCtx())).toBe(false)
  })

  test('honours neq predicate', () => {
    const predicate: RowLevelPredicate = { ...eqUserId, operator: 'neq' }
    const sameUser = { author_id: 'user-1' }
    const otherUser = { author_id: 'someone-else' }
    expect(evaluateRecordAgainstPredicate(sameUser, predicate, baseCtx())).toBe(false)
    expect(evaluateRecordAgainstPredicate(otherUser, predicate, baseCtx())).toBe(true)
  })

  test.each([
    ['neq', { field: 'status', operator: 'neq', value: 'draft' }],
    ['eq', { field: 'status', operator: 'eq', value: 'draft' }],
    ['in', { field: 'status', operator: 'in', value: ['draft'] }],
  ] as const)('an empty or absent value fails %s, as the SQL list answers it', (_, predicate) => {
    expect(evaluateRecordAgainstPredicate({ status: null }, predicate, baseCtx())).toBe(false)
    expect(evaluateRecordAgainstPredicate({ title: 'no status' }, predicate, baseCtx())).toBe(false)
  })

  test('neq still admits a filled value that differs', () => {
    const neqDraft: RowLevelPredicate = { field: 'status', operator: 'neq', value: 'draft' }
    expect(evaluateRecordAgainstPredicate({ status: 'published' }, neqDraft, baseCtx())).toBe(true)
  })
})

describe('GAP-3: composite predicate group evaluation', () => {
  const orGroup = {
    logic: 'or' as const,
    conditions: [
      {
        field: 'client_id',
        operator: 'in' as const,
        value: '$currentUser.assignments.clients',
      },
      {
        field: 'id',
        operator: 'in' as const,
        value: '$currentUser.assignments.projets',
      },
    ],
  }

  const groupCtx = baseCtx({
    assignments: new Map([
      ['clients', ['c1']],
      ['projets', ['t3']],
    ]),
  })

  test('OR group: matches via the FIRST branch (clients)', () => {
    expect(evaluateRecordAgainstPredicate({ id: 't1', client_id: 'c1' }, orGroup, groupCtx)).toBe(
      true
    )
  })

  test('OR group: matches via the SECOND branch (projets id)', () => {
    expect(evaluateRecordAgainstPredicate({ id: 't3', client_id: 'c2' }, orGroup, groupCtx)).toBe(
      true
    )
  })

  test('OR group: matches NEITHER branch → false', () => {
    expect(evaluateRecordAgainstPredicate({ id: 't9', client_id: 'c2' }, orGroup, groupCtx)).toBe(
      false
    )
  })

  test('AND group (default logic): requires every condition', () => {
    const andGroup = {
      conditions: [
        { field: 'client_id', operator: 'in' as const, value: '$currentUser.assignments.clients' },
        { field: 'id', operator: 'in' as const, value: '$currentUser.assignments.projets' },
      ],
    }
    expect(evaluateRecordAgainstPredicate({ id: 't3', client_id: 'c1' }, andGroup, groupCtx)).toBe(
      true
    )
    expect(evaluateRecordAgainstPredicate({ id: 't3', client_id: 'c2' }, andGroup, groupCtx)).toBe(
      false
    )
  })

  test('nested group: an OR containing an AND sub-group', () => {
    const nested = {
      logic: 'or' as const,
      conditions: [
        { field: 'client_id', operator: 'in' as const, value: '$currentUser.assignments.clients' },
        {
          logic: 'and' as const,
          conditions: [
            { field: 'id', operator: 'in' as const, value: '$currentUser.assignments.projets' },
            { field: 'client_id', operator: 'eq' as const, value: 'c2' },
          ],
        },
      ],
    }
    // matches nested AND branch (id in projets AND client_id == c2)
    expect(evaluateRecordAgainstPredicate({ id: 't3', client_id: 'c2' }, nested, groupCtx)).toBe(
      true
    )
    // nested AND fails (client_id != c2), top OR clients branch also fails
    expect(evaluateRecordAgainstPredicate({ id: 't3', client_id: 'c9' }, nested, groupCtx)).toBe(
      false
    )
  })
})

describe('GAP-3: projectWhenToFilter', () => {
  const groupCtx = baseCtx({
    assignments: new Map([
      ['clients', ['c1']],
      ['projets', ['t3']],
    ]),
  })

  test('single triple projects to a flat leaf clause', () => {
    expect(projectWhenToFilter(inAssignmentsClients, groupCtx)).toEqual({
      field: 'client_id',
      operator: 'in',
      value: ['c1'],
    })
  })

  test('OR group projects to an { or: [...] } node', () => {
    const orGroup = {
      logic: 'or' as const,
      conditions: [
        { field: 'client_id', operator: 'in' as const, value: '$currentUser.assignments.clients' },
        { field: 'id', operator: 'in' as const, value: '$currentUser.assignments.projets' },
      ],
    }
    expect(projectWhenToFilter(orGroup, groupCtx)).toEqual({
      or: [
        { field: 'client_id', operator: 'in', value: ['c1'] },
        { field: 'id', operator: 'in', value: ['t3'] },
      ],
    })
  })
})

describe('rowRuleNamesCurrentUser', () => {
  const published = { field: 'status', operator: 'eq' as const, value: 'published' }

  test('a rule naming no one does not name the signed-in person', () => {
    expect(rowRuleNamesCurrentUser(published)).toBe(false)
  })

  test('a string `$currentUser` reference names them', () => {
    expect(
      rowRuleNamesCurrentUser({ field: 'role', operator: 'eq', value: '$currentUser.role' })
    ).toBe(true)
  })

  test('an object `$currentUser` reference names them', () => {
    expect(rowRuleNamesCurrentUser(eqUserId)).toBe(true)
  })

  test('a reference buried in a nested group names them', () => {
    expect(
      rowRuleNamesCurrentUser({
        logic: 'or',
        conditions: [published, { logic: 'and', conditions: [published, inAssignmentsClients] }],
      })
    ).toBe(true)
  })

  test('a group of literal leaves names no one', () => {
    expect(rowRuleNamesCurrentUser({ logic: 'and', conditions: [published, published] })).toBe(
      false
    )
  })

  test('a `$currentUser` reference inside a list is resolved entry by entry, and names them', () => {
    const listed = { field: 'owner', operator: 'in' as const, value: ['$currentUser.id', 'u-9'] }
    expect(rowRuleNamesCurrentUser(listed)).toBe(true)
    expect(resolvePredicateValue(listed.value, baseCtx())).toEqual(['user-1', 'u-9'])
  })

  test('an assignment entry of a list contributes its ids', () => {
    const value = ['$currentUser.assignments.clients', 'c9']
    expect(resolvePredicateValue(value, baseCtx())).toEqual(['c1', 'c2', 'c9'])
  })

  test('a list with one entry that does not resolve is unresolved as a whole', () => {
    expect(resolvePredicateValue(['$currentUser.name', 'u-9'], baseCtx())).toBeUndefined()
    expect(
      resolvePredicateValue(['$currentUser.email', 'u-9'], baseCtx({ email: undefined }))
    ).toBeUndefined()
  })

  test('a value naming `$currentUser` in a spelling the engine does not know names them', () => {
    for (const value of [
      '$currentUser.name',
      ' $currentUser.email',
      '$currentUser.email ',
      '$CurrentUser.email',
      '$currentuser.email',
      '$currentUser.assignment.reviews',
    ]) {
      const leaf = { field: 'author', operator: 'neq' as const, value }
      expect(rowRuleNamesCurrentUser(leaf), value).toBe(true)
      expect(resolvePredicateValue(value, baseCtx()), value).toBeUndefined()
    }
  })
})

describe('an unresolvable `$currentUser` value admits no row', () => {
  const row = { author: 'bruno@example.com' }
  const neqName: RowLevelPredicate = {
    field: 'author',
    operator: 'neq',
    value: '$currentUser.name',
  }

  test('in memory, under every operator', () => {
    for (const operator of ['eq', 'neq', 'in'] as const) {
      const leaf = { field: 'author', operator, value: '$currentUser.name' }
      expect(evaluateRecordAgainstPredicate(row, leaf, baseCtx()), operator).toBe(false)
    }
  })

  test('in SQL: a lone leaf projects to nothing, a branch of a group to no row', () => {
    expect(projectPredicateToFilter(neqName, baseCtx())).toBeUndefined()
    expect(
      projectWhenToFilter(
        { logic: 'or', conditions: [neqName, { field: 'status', operator: 'eq', value: 'x' }] },
        baseCtx()
      )
    ).toEqual({
      or: [
        { field: 'id', operator: 'in', value: [] },
        { field: 'status', operator: 'equals', value: 'x' },
      ],
    })
  })

  test('inside an `or`, only its own branch admits nothing', () => {
    const rule: RowLevelWhen = {
      logic: 'or',
      conditions: [neqName, { field: 'author', operator: 'eq', value: 'bruno@example.com' }],
    }
    expect(evaluateRecordAgainstPredicate(row, rule, baseCtx())).toBe(true)
    expect(evaluateRecordAgainstPredicate({ author: 'x' }, rule, baseCtx())).toBe(false)
  })
})

const priced = (operator: RowLevelPredicate['operator'], value: string): RowLevelPredicate => ({
  field: 'unit_price',
  operator,
  value,
})

describe('evaluateRecordAgainstPredicate — a stored number against a value written as text', () => {
  test('compares a stored number with its text as numbers, as the database does', () => {
    expect(
      evaluateRecordAgainstPredicate({ unit_price: 12.5 }, priced('eq', '12.50'), baseCtx())
    ).toBe(true)
    expect(
      evaluateRecordAgainstPredicate({ unit_price: 12.5 }, priced('neq', '12.50'), baseCtx())
    ).toBe(false)
    expect(
      evaluateRecordAgainstPredicate({ unit_price: 20 }, priced('neq', '12.50'), baseCtx())
    ).toBe(true)
  })

  test('a stored number never equals text that is not a number', () => {
    expect(evaluateRecordAgainstPredicate({ unit_price: 0 }, priced('eq', ''), baseCtx())).toBe(
      false
    )
    expect(
      evaluateRecordAgainstPredicate({ unit_price: 12.5 }, priced('eq', 'n/a'), baseCtx())
    ).toBe(false)
  })

  test('a numeric id still equals the same id written as text', () => {
    expect(
      evaluateRecordAgainstPredicate(
        { id: 7 },
        { field: 'id', operator: 'in', value: ['7', '8'] },
        baseCtx()
      )
    ).toBe(true)
  })
})

describe('a $currentUser value the reader does not have matches no row', () => {
  const eqEmail: RowLevelPredicate = {
    field: 'requester_email',
    operator: 'eq',
    value: '$currentUser.email',
  }
  const neqEmail: RowLevelPredicate = { ...eqEmail, operator: 'neq' }
  const eqActive: RowLevelPredicate = {
    field: 'tenant',
    operator: 'eq',
    value: '$currentUser.activeAssignment',
  }

  test('a missing or empty email resolves to nothing, never to the empty string', () => {
    expect(resolvePredicateValue('$currentUser.email', baseCtx({ email: undefined }))).toBe(
      undefined
    )
    expect(resolvePredicateValue('$currentUser.email', baseCtx({ email: '' }))).toBe(undefined)
  })

  test('a missing active assignment, id or role resolves to nothing', () => {
    expect(
      resolvePredicateValue(
        '$currentUser.activeAssignment',
        baseCtx({ activeAssignment: undefined })
      )
    ).toBe(undefined)
    expect(resolvePredicateValue('$currentUser.id', baseCtx({ userId: '' }))).toBe(undefined)
    expect(resolvePredicateValue('$currentUser.role', baseCtx({ role: '' }))).toBe(undefined)
  })

  test('in memory, a row with an empty field is not admitted to a reader with no email', () => {
    const ctx = baseCtx({ email: undefined })
    expect(evaluateRecordAgainstPredicate({ requester_email: '' }, eqEmail, ctx)).toBe(false)
    expect(evaluateRecordAgainstPredicate({ requester_email: 'x@y.z' }, neqEmail, ctx)).toBe(false)
    expect(
      evaluateRecordAgainstPredicate(
        { tenant: '' },
        eqActive,
        baseCtx({ activeAssignment: undefined })
      )
    ).toBe(false)
  })

  test('in SQL, the same rule projects to nothing a query could match', () => {
    const ctx = baseCtx({ email: undefined })
    expect(projectPredicateToFilter(eqEmail, ctx)).toBeUndefined()
    expect(projectWhenToFilter({ logic: 'or', conditions: [eqEmail] }, ctx)).toEqual({
      or: [{ field: 'id', operator: 'in', value: [] }],
    })
  })

  test('a reader with an email still matches her own rows', () => {
    const ctx = baseCtx()
    expect(
      evaluateRecordAgainstPredicate({ requester_email: 'alice@example.com' }, eqEmail, ctx)
    ).toBe(true)
    expect(projectPredicateToFilter(eqEmail, ctx)).toEqual({
      field: 'requester_email',
      operator: 'equals',
      value: 'alice@example.com',
    })
  })
})

describe('ruleNamesCurrentUser / rulesNameCurrentUser', () => {
  const eqEmail: RowLevelPredicate = {
    field: 'requester',
    operator: 'eq',
    value: '$currentUser.email',
  }
  const typedEmail: RowLevelPredicate = {
    field: 'requester',
    operator: 'eq',
    value: { kind: 'currentUser', path: { kind: 'scalar', name: 'email' } },
  }

  test('finds the email in either spelling, at any depth of a group', () => {
    expect(ruleNamesCurrentUser(eqEmail, 'email')).toBe(true)
    expect(ruleNamesCurrentUser(typedEmail, 'email')).toBe(true)
    const nested: RowLevelWhen = {
      logic: 'or',
      conditions: [eqUserId, { logic: 'and', conditions: [inAssignmentsClients, eqEmail] }],
    }
    expect(ruleNamesCurrentUser(nested, 'email')).toBe(true)
  })

  test('a rule that never names the email does not ask for it', () => {
    expect(ruleNamesCurrentUser(eqUserId, 'email')).toBe(false)
    expect(ruleNamesCurrentUser(inAssignmentsClients, 'email')).toBe(false)
    expect(ruleNamesCurrentUser(eqUserId, 'id')).toBe(true)
    // A reference inside a list is resolved entry by entry, so it asks for the email.
    expect(
      ruleNamesCurrentUser(
        { field: 'requester', operator: 'in', value: ['$currentUser.email'] },
        'email'
      )
    ).toBe(true)
  })

  test('reads every operation of a table, and nothing when there are no rules', () => {
    expect(rulesNameCurrentUser(undefined, 'email')).toBe(false)
    expect(rulesNameCurrentUser({ read: { when: eqUserId } }, 'email')).toBe(false)
    expect(rulesNameCurrentUser({ write: { when: eqEmail } }, 'email')).toBe(true)
    expect(rulesNameCurrentUser({ delete: { when: typedEmail } }, 'email')).toBe(true)
  })
})

describe('a signed-out visitor never satisfies a rule naming the signed-in person', () => {
  const visitor = withHeldFields(signedOutContext('guest', 'guest'), { fields: [] }, {})
  const audienceIsRole: RowLevelPredicate = {
    field: 'audience',
    operator: 'eq',
    value: '$currentUser.role',
  }
  const ownedBySomeoneElse: RowLevelPredicate = {
    field: 'owner',
    operator: 'neq',
    value: '$currentUser.id',
  }
  const published: RowLevelPredicate = { field: 'status', operator: 'eq', value: 'published' }
  const row = { id: 1, audience: 'guest', owner: 'u-ops', status: 'published' }

  test('the placeholder identity is not a value: none of her references resolves', () => {
    expect(resolvePredicateValue('$currentUser.role', visitor)).toBeUndefined()
    expect(resolvePredicateValue('$currentUser.id', visitor)).toBeUndefined()
    expect(resolvePredicateValue('$currentUser.isUnrestricted', visitor)).toBeUndefined()
    expect(resolvePredicateValue('$currentUser.assignments.clients', visitor)).toBeUndefined()
  })

  test('in memory: the rule admits no row, even through an `or` with a branch naming no one', () => {
    expect(evaluateRecordAgainstPredicate(row, audienceIsRole, visitor)).toBe(false)
    expect(evaluateRecordAgainstPredicate(row, ownedBySomeoneElse, visitor)).toBe(false)
    expect(
      evaluateRecordAgainstPredicate(
        row,
        { logic: 'or', conditions: [published, ownedBySomeoneElse] },
        visitor
      )
    ).toBe(false)
  })

  test('in SQL: the projection matches nothing', () => {
    expect(projectPredicateToFilter(audienceIsRole, visitor)).toBeUndefined()
    expect(
      projectWhenToFilter({ logic: 'or', conditions: [published, ownedBySomeoneElse] }, visitor)
    ).toEqual({ field: 'id', operator: 'in', value: [] })
  })

  test('a rule naming no one still applies to her as written', () => {
    expect(evaluateRecordAgainstPredicate(row, published, visitor)).toBe(true)
    expect(projectWhenToFilter(published, visitor)).toEqual({
      field: 'status',
      operator: 'equals',
      value: 'published',
    })
  })
})

describe('a rule reading through one relationship', () => {
  const ownedApp: RowLevelPredicate = {
    field: 'app_ref.created_by',
    operator: 'eq',
    value: '$currentUser.id',
  }
  const withMatches = baseCtx({
    chainMatches: new Map([[JSON.stringify(['app_ref.created_by', 'eq', '$currentUser.id']), [1]]]),
  })

  test('projects to the rows whose relationship points at an admitted related row', () => {
    expect(projectPredicateToFilter(ownedApp, withMatches)).toEqual({
      field: 'app_ref',
      operator: 'in',
      value: [1],
    })
  })

  test('admits a record whose relationship points at an admitted related row', () => {
    expect(evaluateRecordAgainstPredicate({ app_ref: '1' }, ownedApp, withMatches)).toBe(true)
    expect(evaluateRecordAgainstPredicate({ app_ref: 2 }, ownedApp, withMatches)).toBe(false)
  })

  test('an empty relationship matches nothing', () => {
    expect(evaluateRecordAgainstPredicate({ app_ref: null }, ownedApp, withMatches)).toBe(false)
  })

  test('admits no row when the related rows were not looked up', () => {
    expect(projectPredicateToFilter(ownedApp, baseCtx())).toBeUndefined()
    expect(evaluateRecordAgainstPredicate({ app_ref: 1 }, ownedApp, baseCtx())).toBe(false)
  })
})

describe('assignments narrowed to one grant role', () => {
  const ctx = baseCtx({
    assignments: new Map([
      ['projects', ['p1', 'p2']],
      ['projects.project-manager', ['p1']],
    ]),
  })

  test('the key is the table, or the table and the role', () => {
    expect(assignmentScopeKey({ tableSlug: 'projects' })).toBe('projects')
    expect(assignmentScopeKey({ tableSlug: 'projects', role: 'client' })).toBe('projects.client')
    expect(parseAssignmentScopeKey('projects.client')).toEqual({
      tableSlug: 'projects',
      role: 'client',
    })
    expect(parseAssignmentScopeKey('projects')).toEqual({ tableSlug: 'projects' })
  })

  test('a rule reads the key of its role, in either spelling', () => {
    const group: RowLevelWhen = {
      logic: 'or',
      conditions: [
        { field: 'project', operator: 'in', value: '$currentUser.assignments.projects.client' },
        {
          field: 'project',
          operator: 'in',
          value: {
            kind: 'currentUser',
            path: { kind: 'assignment', tableSlug: 'projects', role: 'project-manager' },
          },
        },
        { field: 'project', operator: 'in', value: '$currentUser.assignments.projects' },
      ],
    }
    expect(assignmentScopeKeysOfRule(group)).toEqual([
      'projects.client',
      'projects.project-manager',
      'projects',
    ])
  })

  test('only the records granted under the role resolve', () => {
    expect(resolvePredicateValue('$currentUser.assignments.projects.project-manager', ctx)).toEqual(
      ['p1']
    )
    expect(resolvePredicateValue('$currentUser.assignments.projects', ctx)).toEqual(['p1', 'p2'])
    expect(resolvePredicateValue('$currentUser.assignments.projects.client', ctx)).toEqual([])
  })
})

describe('a contains rule on the table’s own many-to-many field', () => {
  const labelled: RowLevelPredicate = { field: 'labels', operator: 'contains', value: 2 }
  const withHolders = baseCtx({
    chainMatches: new Map([[JSON.stringify(['labels', 'contains', 2]), [1, 4]]]),
  })

  test('projects to the rows whose links hold the value', () => {
    expect(projectPredicateToFilter(labelled, withHolders)).toEqual({
      field: 'id',
      operator: 'in',
      value: [1, 4],
    })
    expect(mapRowLevelOperator('contains')).toBeUndefined()
  })

  test('admits a record among the holders, by its id, never by a text match', () => {
    expect(evaluateRecordAgainstPredicate({ id: '4', labels: 'x' }, labelled, withHolders)).toBe(
      true
    )
    expect(evaluateRecordAgainstPredicate({ id: 2, labels: '2' }, labelled, withHolders)).toBe(
      false
    )
  })

  test('admits no row when the links were not looked up', () => {
    expect(projectPredicateToFilter(labelled, baseCtx())).toBeUndefined()
    expect(evaluateRecordAgainstPredicate({ id: 1 }, labelled, baseCtx())).toBe(false)
  })
})
