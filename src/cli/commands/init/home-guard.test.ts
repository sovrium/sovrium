/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { homeGuardStep, projectNameOf } from './home-guard'

const home = '/Users/ana'

describe('homeGuardStep', () => {
  test('a folder given on purpose is written, in the home directory too', () => {
    for (const givenDir of ['my-app', '.', home]) {
      expect(homeGuardStep({ givenDir, cwd: home, home, interactive: false })).toBe('proceed')
    }
  })

  test('no folder outside the home directory writes into the current one', () => {
    expect(
      homeGuardStep({ givenDir: undefined, cwd: `${home}/code`, home, interactive: false })
    ).toBe('proceed')
  })

  test('no folder in the home directory asks a terminal and refuses a script', () => {
    expect(homeGuardStep({ givenDir: undefined, cwd: home, home, interactive: true })).toBe('ask')
    expect(homeGuardStep({ givenDir: undefined, cwd: home, home, interactive: false })).toBe(
      'refuse'
    )
  })
})

describe('projectNameOf', () => {
  test('a typed name is the folder, without the blanks around it', () => {
    expect(projectNameOf('  my shop ')).toBe('my shop')
  })

  test('an empty answer, Ctrl-D or Ctrl-C is no name', () => {
    expect(projectNameOf('')).toBeUndefined()
    expect(projectNameOf('   ')).toBeUndefined()
    expect(projectNameOf(undefined)).toBeUndefined()
  })
})
