/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  currentUserLookalikePath,
  namesCurrentUser,
  valueNamesCurrentUser,
} from './current-user-mention'
import { classifyCurrentUserValue } from './pages/current-user-ref'

const RECOGNISED = ['$currentUser.id', '$currentUser.isUnrestricted', '$currentUser.assignments.p']
const UNRESOLVABLE = ['$CurrentUser.id', ' $currentUser.email', '$currentuser', '$currentUser.nme']
const LITERAL = ['open', '$user.id', 'currentUser.id', '']

describe('namesCurrentUser', () => {
  test('names the reader in every spelling, recognised or not', () => {
    for (const value of [...RECOGNISED, ...UNRESOLVABLE]) {
      expect(namesCurrentUser(value), value).toBe(true)
    }
    expect(namesCurrentUser({ kind: 'currentUser', path: { kind: 'scalar', name: 'id' } })).toBe(
      true
    )
  })

  test('names no reader in a literal', () => {
    for (const value of LITERAL) expect(namesCurrentUser(value), value).toBe(false)
    expect(namesCurrentUser({ kind: 'routeParam' })).toBe(false)
    expect(namesCurrentUser(42)).toBe(false)
    expect(namesCurrentUser(null)).toBe(false)
  })

  test('agrees with the classification the runtime reads', () => {
    for (const value of [...RECOGNISED, ...UNRESOLVABLE, ...LITERAL]) {
      expect(namesCurrentUser(value), value).toBe(
        classifyCurrentUserValue(value).kind !== 'literal'
      )
    }
  })
})

describe('valueNamesCurrentUser', () => {
  test('a list names the reader when one entry does', () => {
    expect(valueNamesCurrentUser(['a', '$CurrentUser.email'])).toBe(true)
    expect(valueNamesCurrentUser(['a', 'b'])).toBe(false)
  })
})

describe('currentUserLookalikePath', () => {
  test('reads the path of each spelling compared as text', () => {
    const lookalikes: readonly (readonly [string, string])[] = [
      ['{{currentUser.email}}', 'email'],
      ['{{ currentUser.email }}', 'email'],
      ['${currentUser.email}', 'email'],
      ['currentUser.email', 'email'],
      ['$curentUser.email', 'email'],
      ['$current_user.email', 'email'],
      ['$currentUsr.id', 'id'],
      ['$curent_user.role', 'role'],
    ]
    for (const [value, path] of lookalikes)
      expect(currentUserLookalikePath(value), value).toBe(path)
  })

  test('says nothing of a reference, a refused spelling or a plain value', () => {
    for (const value of [
      '$currentUser.email',
      '$CurrentUser.email',
      '$currentUser.mail',
      'editors@journal.example',
      '$user.email',
      '$created_by.email',
      '{{record.title}}',
      'currentUser',
      '',
    ]) {
      expect(currentUserLookalikePath(value), value).toBeUndefined()
    }
    expect(currentUserLookalikePath(42)).toBeUndefined()
  })
})
