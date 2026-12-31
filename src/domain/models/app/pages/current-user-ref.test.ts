/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { valueNamesCurrentUser } from '@/domain/models/app/current-user-mention'
import {
  classifyCurrentUserValue,
  holdsUnresolvableCurrentUser,
  isCurrentUserRef,
  normalizeCurrentUserRef,
  parseCurrentUserRef,
  resolveCurrentUserList,
  resolveCurrentUserOperand,
  resolveCurrentUserScalar,
  resolveCurrentUserScalarValue,
  substituteCurrentUserScalars,
} from './current-user-ref'

describe('parseCurrentUserRef', () => {
  test('returns undefined for non-string input', () => {
    expect(parseCurrentUserRef(42)).toBeUndefined()
    expect(parseCurrentUserRef(null)).toBeUndefined()
    expect(parseCurrentUserRef(undefined)).toBeUndefined()
    expect(parseCurrentUserRef({ kind: 'currentUser' })).toBeUndefined()
    expect(parseCurrentUserRef([])).toBeUndefined()
  })

  test('returns undefined for strings without $currentUser prefix', () => {
    expect(parseCurrentUserRef('plain-value')).toBeUndefined()
    expect(parseCurrentUserRef('$record.id')).toBeUndefined()
    expect(parseCurrentUserRef('$user.id')).toBeUndefined()
    expect(parseCurrentUserRef('$currentUser')).toBeUndefined()
  })

  test('parses scalar `$currentUser.id`', () => {
    expect(parseCurrentUserRef('$currentUser.id')).toEqual({
      kind: 'currentUser',
      path: { kind: 'scalar', name: 'id' },
    })
  })

  test('parses scalar `$currentUser.email`', () => {
    expect(parseCurrentUserRef('$currentUser.email')).toEqual({
      kind: 'currentUser',
      path: { kind: 'scalar', name: 'email' },
    })
  })

  test('parses scalar `$currentUser.role`', () => {
    expect(parseCurrentUserRef('$currentUser.role')).toEqual({
      kind: 'currentUser',
      path: { kind: 'scalar', name: 'role' },
    })
  })

  test('parses scalar `$currentUser.isUnrestricted`', () => {
    expect(parseCurrentUserRef('$currentUser.isUnrestricted')).toEqual({
      kind: 'currentUser',
      path: { kind: 'scalar', name: 'isUnrestricted' },
    })
  })

  test('parses `$currentUser.activeAssignment`', () => {
    expect(parseCurrentUserRef('$currentUser.activeAssignment')).toEqual({
      kind: 'currentUser',
      path: { kind: 'activeAssignment' },
    })
  })

  test('parses `$currentUser.assignments.<tableSlug>`', () => {
    expect(parseCurrentUserRef('$currentUser.assignments.clients')).toEqual({
      kind: 'currentUser',
      path: { kind: 'assignment', tableSlug: 'clients' },
    })
    expect(parseCurrentUserRef('$currentUser.assignments.projects')).toEqual({
      kind: 'currentUser',
      path: { kind: 'assignment', tableSlug: 'projects' },
    })
  })

  test('parses `$currentUser.assignments.<tableSlug>.<role>`', () => {
    expect(parseCurrentUserRef('$currentUser.assignments.projects.project-manager')).toEqual({
      kind: 'currentUser',
      path: { kind: 'assignment', tableSlug: 'projects', role: 'project-manager' },
    })
  })

  test('returns undefined for an empty role or a third segment', () => {
    expect(parseCurrentUserRef('$currentUser.assignments.projects.')).toBeUndefined()
    expect(parseCurrentUserRef('$currentUser.assignments.projects.client.extra')).toBeUndefined()
  })

  test('returns undefined for unknown scalar names', () => {
    expect(parseCurrentUserRef('$currentUser.unknownProp')).toBeUndefined()
    expect(parseCurrentUserRef('$currentUser.firstName')).toBeUndefined()
  })

  test('returns undefined for empty assignment tableSlug', () => {
    expect(parseCurrentUserRef('$currentUser.assignments.')).toBeUndefined()
  })

  test('preserves tableSlug case-sensitivity', () => {
    expect(parseCurrentUserRef('$currentUser.assignments.MyTable')).toEqual({
      kind: 'currentUser',
      path: { kind: 'assignment', tableSlug: 'MyTable' },
    })
  })
})

describe('normalizeCurrentUserRef', () => {
  test('passes through valid object refs unchanged', () => {
    const objRef = {
      kind: 'currentUser' as const,
      path: { kind: 'scalar' as const, name: 'id' as const },
    }
    expect(normalizeCurrentUserRef(objRef)).toEqual(objRef)
  })

  test('converts string templates to refs', () => {
    expect(normalizeCurrentUserRef('$currentUser.email')).toEqual({
      kind: 'currentUser',
      path: { kind: 'scalar', name: 'email' },
    })
  })

  test('returns undefined for plain literals', () => {
    expect(normalizeCurrentUserRef('plain-string')).toBeUndefined()
    expect(normalizeCurrentUserRef(42)).toBeUndefined()
    expect(normalizeCurrentUserRef(null)).toBeUndefined()
    expect(normalizeCurrentUserRef({ unrelated: true })).toBeUndefined()
  })

  test('returns undefined for currentUser-shaped objects without path', () => {
    expect(normalizeCurrentUserRef({ kind: 'currentUser' })).toBeUndefined()
  })
})

describe('isCurrentUserRef', () => {
  test('returns true for object refs', () => {
    expect(isCurrentUserRef({ kind: 'currentUser', path: { kind: 'scalar', name: 'id' } })).toBe(
      true
    )
  })

  test('returns true for string templates', () => {
    expect(isCurrentUserRef('$currentUser.id')).toBe(true)
    expect(isCurrentUserRef('$currentUser.assignments.clients')).toBe(true)
    expect(isCurrentUserRef('$currentUser.activeAssignment')).toBe(true)
  })

  test('returns false for plain literals', () => {
    expect(isCurrentUserRef('plain')).toBe(false)
    expect(isCurrentUserRef(42)).toBe(false)
    expect(isCurrentUserRef(null)).toBe(false)
    expect(isCurrentUserRef({ kind: 'other' })).toBe(false)
  })
})

const READER = { userId: 'u-42', role: 'member', email: 'ines@harbor.example' }

describe('resolveCurrentUserScalar', () => {
  test('reads each scalar off the reader', () => {
    expect(resolveCurrentUserScalar('id', READER)).toBe('u-42')
    expect(resolveCurrentUserScalar('email', READER)).toBe('ines@harbor.example')
    expect(resolveCurrentUserScalar('role', READER)).toBe('member')
    expect(resolveCurrentUserScalar('isUnrestricted', READER)).toBe(false)
  })

  test('an account with no email reads as empty text', () => {
    expect(resolveCurrentUserScalar('email', { userId: 'u-1', role: 'viewer' })).toBe('')
  })
})

describe('resolveCurrentUserScalarValue', () => {
  test('a value naming no reference stands as written', () => {
    expect(resolveCurrentUserScalarValue('open', READER)).toEqual({ kind: 'literal' })
    expect(resolveCurrentUserScalarValue(3, undefined)).toEqual({ kind: 'literal' })
  })

  test('a scalar reference resolves to the reader value', () => {
    expect(resolveCurrentUserScalarValue('$currentUser.id', READER)).toEqual({
      kind: 'resolved',
      value: 'u-42',
    })
  })

  test('without a reader, or for a list reference, it resolves to nothing', () => {
    expect(resolveCurrentUserScalarValue('$currentUser.id', undefined)).toEqual({
      kind: 'unresolvable',
    })
    expect(resolveCurrentUserScalarValue('$currentUser.assignments.sites', READER)).toEqual({
      kind: 'unresolvable',
    })
  })

  test('a value the reader does not have resolves to nothing, never to empty text', () => {
    const noEmail = { userId: 'u-1', role: 'viewer' }
    expect(resolveCurrentUserScalarValue('$currentUser.email', noEmail)).toEqual({
      kind: 'unresolvable',
    })
    expect(substituteCurrentUserScalars('email:$currentUser.email', noEmail)).toBeUndefined()
  })
})

describe('substituteCurrentUserScalars', () => {
  test('replaces every scalar reference inside a longer text', () => {
    expect(substituteCurrentUserScalars('owner:$currentUser.id', READER)).toBe('owner:u-42')
    expect(
      substituteCurrentUserScalars(
        '{"and":[{"field":"owner","operator":"eq","value":"$currentUser.id"}]}',
        READER
      )
    ).toBe('{"and":[{"field":"owner","operator":"eq","value":"u-42"}]}')
  })

  test('a text naming no reference comes back as written', () => {
    expect(substituteCurrentUserScalars('status:open', undefined)).toBe('status:open')
  })

  test('a text naming the reader cannot be resolved without one', () => {
    expect(substituteCurrentUserScalars('owner:$currentUser.id', undefined)).toBeUndefined()
    expect(
      substituteCurrentUserScalars('site:$currentUser.activeAssignment', READER)
    ).toBeUndefined()
  })

  // A value written inside a JSON string must stay a JSON string: an email may
  // legally hold a quote or a backslash, and pasting it raw ends the string
  // early — the filter either fails to parse or reads a different condition.
  const QUOTED_READER = { userId: 'u-7', role: 'member', email: '"ops\\lead"@example.com' }

  test('a value inside a JSON string is escaped as JSON, so the filter parses to the literal value', () => {
    const filter = substituteCurrentUserScalars(
      '{"and":[{"field":"contact","operator":"eq","value":"$currentUser.email"}]}',
      QUOTED_READER
    )
    expect(filter).toBeDefined()
    const parsed = JSON.parse(filter ?? '') as {
      readonly and: readonly { readonly value: unknown }[]
    }
    expect(parsed.and[0]?.value).toBe('"ops\\lead"@example.com')
  })

  test('a value outside any JSON string is written as it is', () => {
    expect(substituteCurrentUserScalars('contact:$currentUser.email', QUOTED_READER)).toBe(
      'contact:"ops\\lead"@example.com'
    )
  })
})

describe('resolveCurrentUserOperand', () => {
  test('a single value resolves as a scalar does', () => {
    expect(resolveCurrentUserOperand('$currentUser.id', READER)).toEqual({
      kind: 'resolved',
      value: 'u-42',
    })
    expect(resolveCurrentUserOperand('open', READER)).toEqual({ kind: 'literal' })
  })

  test('a list resolves entry by entry, keeping the literal entries', () => {
    expect(resolveCurrentUserOperand(['$currentUser.id', 'shared'], READER)).toEqual({
      kind: 'resolved',
      value: ['u-42', 'shared'],
    })
    expect(resolveCurrentUserOperand(['a', 'b'], READER)).toEqual({ kind: 'literal' })
  })

  test('a list naming the reader unresolvably is unresolvable as a whole', () => {
    expect(resolveCurrentUserOperand(['$currentUser.id', 'shared'], undefined)).toEqual({
      kind: 'unresolvable',
    })
  })
})

describe('classifyCurrentUserValue', () => {
  const reader = { userId: 'u-1', role: 'member', email: 'ada@example.com', isUnrestricted: false }

  test('a known reference, in either form, is a reference', () => {
    expect(classifyCurrentUserValue('$currentUser.email').kind).toBe('reference')
    expect(
      classifyCurrentUserValue({ kind: 'currentUser', path: { kind: 'scalar', name: 'id' } }).kind
    ).toBe('reference')
  })

  test('a value naming no one is a literal', () => {
    expect(classifyCurrentUserValue('published')).toEqual({ kind: 'literal' })
    expect(classifyCurrentUserValue(12)).toEqual({ kind: 'literal' })
    expect(classifyCurrentUserValue(true)).toEqual({ kind: 'literal' })
  })

  test('a value naming $currentUser in a spelling the engine does not know is unresolvable', () => {
    for (const value of [
      '$currentUser.name',
      ' $currentUser.email',
      '$currentUser.email ',
      '$CurrentUser.email',
      '$currentuser.email',
      '$currentUser.assignment.reviews',
      'owner is $currentUser.id',
      { kind: 'currentUser' },
    ]) {
      expect(classifyCurrentUserValue(value), JSON.stringify(value)).toEqual({
        kind: 'unresolvable',
      })
    }
  })

  test('the per-reader resolution reads the same classification', () => {
    expect(resolveCurrentUserScalarValue('$currentUser.name', reader)).toEqual({
      kind: 'unresolvable',
    })
    expect(resolveCurrentUserOperand(['$CurrentUser.email', 'x'], reader)).toEqual({
      kind: 'unresolvable',
    })
    expect(substituteCurrentUserScalars('owner:$CurrentUser.email', reader)).toBeUndefined()
  })

  test('a list names $currentUser when one entry does', () => {
    expect(valueNamesCurrentUser(['a', '$currentUser.email'])).toBe(true)
    expect(valueNamesCurrentUser(['a', 'b'])).toBe(false)
  })

  test('a value or a list holding a spelling the engine does not resolve is held unresolvable', () => {
    expect(holdsUnresolvableCurrentUser('$currentUser.name')).toBe(true)
    expect(holdsUnresolvableCurrentUser(['a', '$CurrentUser.id'])).toBe(true)
    expect(holdsUnresolvableCurrentUser(['$currentUser.id', '$currentUser.nme'])).toBe(true)
  })

  test('a known reference, a list of them, and a literal are not held unresolvable', () => {
    expect(holdsUnresolvableCurrentUser('$currentUser.id')).toBe(false)
    expect(holdsUnresolvableCurrentUser(['$currentUser.id', 'x'])).toBe(false)
    expect(holdsUnresolvableCurrentUser(['a', 'b'])).toBe(false)
    expect(holdsUnresolvableCurrentUser(12)).toBe(false)
    expect(holdsUnresolvableCurrentUser(undefined)).toBe(false)
  })
})

const resolveFact = (ref: { readonly path: { readonly kind: string; readonly name?: string } }) =>
  ref.path.kind === 'assignment' ? ['p1', 'p2'] : ref.path.name === 'email' ? 'ada@x' : undefined

describe('resolveCurrentUserList', () => {
  test('keeps literals, resolves references and spreads a list of ids', () => {
    expect(
      resolveCurrentUserList(
        ['$currentUser.email', 'desk', '$currentUser.assignments.projects'],
        resolveFact
      )
    ).toEqual(['ada@x', 'desk', 'p1', 'p2'])
  })

  test('is unresolved as a whole when one entry has no value or is misspelled', () => {
    expect(resolveCurrentUserList(['$currentUser.role', 'desk'], resolveFact)).toBeUndefined()
    expect(resolveCurrentUserList(['$CurrentUser.email', 'desk'], resolveFact)).toBeUndefined()
  })

  test('hands each reference its index', () => {
    expect(resolveCurrentUserList(['a', '$currentUser.id'], (_ref, index) => `#${index}`)).toEqual([
      'a',
      '#1',
    ])
  })
})
