/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  chosenConnectionAccess,
  isConnectionAccess,
  storedConnectionAccess,
} from './oauth-connection-access-service'

describe('storedConnectionAccess', () => {
  test('a consent with no choice recorded reads only', () => {
    expect(storedConnectionAccess(null)).toBe('read')
    expect(storedConnectionAccess(undefined)).toBe('read')
    expect(storedConnectionAccess('')).toBe('read')
  })

  test('a recorded choice is read back', () => {
    expect(storedConnectionAccess('read')).toBe('read')
    expect(storedConnectionAccess('full')).toBe('full')
  })

  test('an unreadable value is the narrower answer', () => {
    expect(storedConnectionAccess('admin')).toBe('read')
    expect(storedConnectionAccess(1)).toBe('read')
  })
})

describe('chosenConnectionAccess', () => {
  test('an account that may change nothing is recorded read, whatever was posted', () => {
    expect(chosenConnectionAccess('full', true)).toBe('read')
    expect(chosenConnectionAccess(undefined, true)).toBe('read')
  })

  test('the person’s choice otherwise', () => {
    expect(chosenConnectionAccess('read', false)).toBe('read')
    expect(chosenConnectionAccess('full', false)).toBe('full')
  })

  test('no choice, or one it does not know, is recorded read', () => {
    expect(chosenConnectionAccess(undefined, false)).toBe('read')
    expect(chosenConnectionAccess(null, false)).toBe('read')
    expect(chosenConnectionAccess('', false)).toBe('read')
    expect(chosenConnectionAccess('admin', false)).toBe('read')
    expect(chosenConnectionAccess('FULL', false)).toBe('read')
    expect(chosenConnectionAccess(['full'], false)).toBe('read')
  })
})

describe('isConnectionAccess', () => {
  test('accepts the two words only', () => {
    expect(isConnectionAccess('read')).toBe(true)
    expect(isConnectionAccess('full')).toBe(true)
    expect(isConnectionAccess('admin')).toBe(false)
    expect(isConnectionAccess(undefined)).toBe(false)
  })
})
