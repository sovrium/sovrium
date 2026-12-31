/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { describeStep, executeStep, gotoUrl, type StepEnv } from './step-actions'

const env = (surface: 'app' | 'console' | 'auth', captured: Record<string, string> = {}) => ({
  baseUrl: 'http://localhost:6000',
  mount: '/_admin',
  surface,
  captured: new Map(Object.entries(captured)),
})

describe('gotoUrl', () => {
  test('console and auth routes are mounted; app routes are not', () => {
    expect(gotoUrl(env('console'), '/users')).toBe('http://localhost:6000/_admin/users')
    expect(gotoUrl(env('auth'), '/')).toBe('http://localhost:6000/_admin')
    expect(gotoUrl(env('app'), '/users')).toBe('http://localhost:6000/users')
  })

  test('app: escapes the mount from a console file', () => {
    expect(gotoUrl(env('console'), 'app:/accept-invitation')).toBe(
      'http://localhost:6000/accept-invitation'
    )
  })

  test('$captured.<name> is the captured address, as read, never re-mounted', () => {
    const e = env('console', { ticket: '/_admin/tables/tickets?record=7' })
    expect(gotoUrl(e, '$captured.ticket')).toBe(
      'http://localhost:6000/_admin/tables/tickets?record=7'
    )
    expect(() => gotoUrl(e, '$captured.nope')).toThrow('nothing was captured as `nope`')
  })

  test('a captured query parameter inside a path keeps the mount rules', () => {
    const e = env('console', { rec: '14' })
    expect(gotoUrl(e, '/tables/deals?record=$captured.rec')).toBe(
      'http://localhost:6000/_admin/tables/deals?record=14'
    )
  })
})

describe('describeStep', () => {
  test('names the kind and the payload, truncated', () => {
    expect(describeStep({ kind: 'click', target: { css: '[data-x]' } })).toBe(
      'click {"target":{"css":"[data-x]"}}'
    )
    expect(describeStep({ kind: 'goto', path: `/${'a'.repeat(300)}` }).length).toBeLessThan(180)
  })
})

/** A StepEnv whose page only answers `request.post`, recording each call. */
const postEnv = (status: number, extra: Partial<StepEnv> = {}) => {
  const calls: { url: string; data: unknown }[] = []
  const page = {
    request: {
      post: (url: string, options: { data: unknown }) => {
        calls.push({ url, data: options.data })
        return Promise.resolve({
          ok: () => status < 300,
          status: () => status,
          text: () => Promise.resolve('refused'),
        })
      },
    },
  }
  const stepEnv = {
    page,
    baseUrl: 'http://localhost:6000',
    mount: '/_admin',
    surface: 'console',
    mail: undefined,
    startedAt: new Date(0),
    ignoreForSettle: () => false,
    captured: new Map(),
    matched: {},
    responses: () => [],
    ...extra,
  } as unknown as StepEnv
  return { stepEnv, calls }
}

describe('signIn', () => {
  test('signs the setup in as the named account with the seed password', async () => {
    const { stepEnv, calls } = postEnv(200, { seedPassword: 'pw' })
    await executeStep(stepEnv, { kind: 'signIn', email: 'lea@atelier-nord.example' })
    expect(calls).toEqual([
      {
        url: 'http://localhost:6000/api/auth/sign-in/email',
        data: { email: 'lea@atelier-nord.example', password: 'pw' },
      },
    ])
  })

  test('a refused sign-in and a run without a seed password both throw', async () => {
    const refused = postEnv(401, { seedPassword: 'pw' }).stepEnv
    await expect(executeStep(refused, { kind: 'signIn', email: 'x@y.z' })).rejects.toThrow(
      'signIn x@y.z answered 401'
    )
    const unseeded = postEnv(200).stepEnv
    await expect(executeStep(unseeded, { kind: 'signIn', email: 'x@y.z' })).rejects.toThrow(
      'no seed password'
    )
  })
})

describe('aiMock', () => {
  test('refuses to run without --ai mock', async () => {
    const { stepEnv } = postEnv(200)
    await expect(
      executeStep(stepEnv, { kind: 'aiMock', seed: { pattern: 'x', response: 'y' } })
    ).rejects.toThrow('needs --ai mock')
  })
})
