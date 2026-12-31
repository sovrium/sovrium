/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { presetIntercept } from './fault-presets'
import { takenAtShot, interceptBody, matchGlob, untilTaken } from './fault-steps'
import { globToRegExp } from './matrix'

describe('interceptBody', () => {
  test('"empty" is no body; an error status defaults to a JSON error; a body is sent as JSON', () => {
    expect(interceptBody(500, 'empty')).toBe('')
    expect(JSON.parse(interceptBody(500, undefined))).toEqual({
      error: 'Injected 500 (behaviour capture)',
    })
    expect(interceptBody(200, undefined)).toBe('{}')
    expect(
      JSON.parse(interceptBody(400, { code: 'VALIDATION_ERROR', field: 'email', message: 'Taken' }))
    ).toEqual({
      code: 'VALIDATION_ERROR',
      field: 'email',
      message: 'Taken',
    })
  })
})

describe('matchGlob', () => {
  test('a glob as written, or the glob of a named source endpoint', () => {
    expect(matchGlob('**/api/admin/overview*')).toBe('**/api/admin/overview*')
    expect(matchGlob({ source: '/api/admin/users' })).toBe('**/api/admin/users*')
    expect(
      globToRegExp(matchGlob({ source: '/api/admin/users' })).test(
        'http://localhost:1/api/admin/users?page=2'
      )
    ).toBe(true)
  })
})

describe('presetIntercept', () => {
  test('each preset installs the intercept the plan describes, GET only, unlimited', () => {
    expect(presetIntercept('source-500', '**/x*', undefined)).toMatchObject({
      status: 500,
      method: 'GET',
    })
    expect(presetIntercept('source-network', '**/x*', undefined)).toMatchObject({ abort: true })
    expect(presetIntercept('source-loading', '**/x*', undefined).delay).toBeGreaterThan(10_000)
    expect(presetIntercept('source-empty', '**/x*', 'users').body).toEqual({ users: [], total: 0 })
    expect(presetIntercept('source-404', '**/x*', undefined).times).toBeUndefined()
  })
})

describe('takenAtShot', () => {
  test('a delayed status intercept still waiting at the shot is taken and pending', () => {
    expect(
      takenAtShot({ intercepted: 1, responses: 0, holding: 0, releasedHolds: 0, aborted: 0 })
    ).toEqual({
      taken: 1,
      pending: 1,
    })
  })

  test('answered, aborted and released requests are taken but not pending', () => {
    expect(
      takenAtShot({ intercepted: 3, responses: 2, holding: 0, releasedHolds: 0, aborted: 1 })
    ).toEqual({
      taken: 3,
      pending: 0,
    })
    expect(
      takenAtShot({ intercepted: 0, responses: 0, holding: 0, releasedHolds: 0, aborted: 0 }).taken
    ).toBe(0)
  })
})

describe('untilTaken', () => {
  test('resolves as soon as the hold takes its first request, before the cap', async () => {
    let taken = false
    setTimeout(() => {
      taken = true
    }, 100)
    const start = performance.now()
    await untilTaken(() => taken, 3000)
    expect(taken).toBe(true)
    expect(performance.now() - start).toBeLessThan(1000)
  })

  test('gives up at the cap when nothing arrives', async () => {
    const start = performance.now()
    await untilTaken(() => false, 150)
    expect(performance.now() - start).toBeGreaterThanOrEqual(140)
  })
})
