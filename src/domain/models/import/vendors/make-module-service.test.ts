/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { chainOf } from './make-module-service'

const scope = { trigger: '1' }

describe('chainOf', () => {
  test('chains modules in order, entering at the first', () => {
    const piece = chainOf(
      [
        { id: 2, module: 'util:SetVariable2', mapper: { value: '{{1.a}}' } },
        { id: 3, module: 'util:SetVariable2', mapper: { value: '{{2.value}}' } },
      ],
      scope
    )
    expect(piece.entry).toBe('2')
    expect(piece.edges).toEqual([{ from: '2', to: '3' }])
    expect(piece.exits).toEqual([{ from: '3' }])
  })

  test('an HTTP module with a query string, or basic auth, stays an app step', () => {
    const piece = chainOf(
      [
        { id: 2, module: 'http:ActionSendData', mapper: { url: 'https://x', qs: [{ name: 'a' }] } },
        { id: 3, module: 'http:ActionSendDataBasicAuth', mapper: { url: 'https://x' } },
      ],
      scope
    )
    expect(piece.steps.map((step) => step.kind)).toEqual(['app-action', 'app-action'])
  })

  test('a credential header is never copied into an http step', () => {
    const piece = chainOf(
      [
        {
          id: 2,
          module: 'http:ActionSendData',
          mapper: {
            url: 'https://x',
            method: 'get',
            headers: [
              { name: 'Authorization', value: 'Bearer secret' },
              { name: 'Accept', value: 'application/json' },
            ],
          },
        },
      ],
      scope
    )
    expect(piece.steps[0]).toMatchObject({
      kind: 'http',
      method: 'GET',
      headers: { Accept: 'application/json' },
    })
    expect(JSON.stringify(piece.steps)).not.toContain('secret')
  })

  test('a templated sleep is not a constant pause', () => {
    const piece = chainOf(
      [{ id: 2, module: 'util:FunctionSleep', mapper: { duration: '{{1.wait}}' } }],
      scope
    )
    expect(piece.steps[0]?.kind).toBe('app-action')
  })
})

describe('source credentials (DEC-758)', () => {
  test('a connection reference is the step credential, read before it leaves the inputs', () => {
    const piece = chainOf(
      [
        {
          id: 2,
          module: 'slack:CreateMessage',
          parameters: { __IMTCONN__: 5531 },
          mapper: { channel: '#sales' },
        },
      ],
      scope
    )
    expect(piece.steps[0]).toMatchObject({
      kind: 'app-action',
      credential: 'make:5531',
      inputs: { channel: '#sales' },
    })
    expect(JSON.stringify(piece.steps[0])).not.toContain('__IMTCONN__')
  })
})
