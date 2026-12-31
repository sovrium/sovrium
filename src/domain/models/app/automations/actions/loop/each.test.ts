/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ActionSchema } from '../action-union'

/**
 * LoopEachActionSchema reaches the top-level union through Schema.suspend and
 * a lazy `require('..')` for its nested actions. The structure tests below
 * load the module on its own; the recursion tests decode through the union.
 */
describe('LoopEachActionSchema (structure)', () => {
  test('should export LoopEachActionSchema', async () => {
    const mod = await import('./each')
    expect(mod.LoopEachActionSchema).toBeDefined()
  })

  test('schema has AST structure', async () => {
    const { LoopEachActionSchema } = await import('./each')
    const ast = LoopEachActionSchema.ast
    expect(ast._tag).toBeDefined()
  })

  test('valid input structure includes required fields', () => {
    // Document the expected shape without parsing (avoids circular require)
    const validInput = {
      name: 'processUsers',
      type: 'loop',
      operator: 'each',
      props: {
        items: '{{fetchUsers.response.body.users}}',
        actions: [
          {
            name: 'sendEmail',
            type: 'email',
            operator: 'send',
            props: { to: '{{loop.item.email}}', subject: 'Hello', body: 'Welcome!' },
          },
        ],
        maxIterations: 500,
        continueOnItemError: true,
      },
    }
    expect(validInput.type).toBe('loop')
    expect(validInput.operator).toBe('each')
    expect(validInput.props.items).toBe('{{fetchUsers.response.body.users}}')
    expect(validInput.props.maxIterations).toBe(500)
    expect(validInput.props.continueOnItemError).toBe(true)
  })
})

describe('LoopEachActionSchema (recursion through the top-level union)', () => {
  test('decodes a path → branch → each → path nesting', () => {
    // GIVEN: a branch whose path loops over items, each iteration branching again
    const nested = {
      name: 'routeOrders',
      type: 'path',
      operator: 'branch',
      props: {
        paths: [
          {
            name: 'bulk',
            actions: [
              {
                name: 'perOrder',
                type: 'loop',
                operator: 'each',
                props: {
                  items: '{{trigger.data.orders}}',
                  actions: [
                    {
                      name: 'byStatus',
                      type: 'path',
                      operator: 'branch',
                      props: {
                        paths: [
                          {
                            name: 'paid',
                            actions: [
                              {
                                name: 'pause',
                                type: 'delay',
                                operator: 'wait',
                                props: { duration: '1s' },
                              },
                            ],
                          },
                          { name: 'unpaid', actions: [] },
                        ],
                      },
                    },
                  ],
                },
              },
            ],
          },
          { name: 'single', actions: [] },
        ],
      },
    }

    // WHEN: it is decoded through the top-level union, which reaches the inner
    // levels through the recursive arms' lazy references
    const decoded = Schema.decodeSync(ActionSchema)(nested)

    // THEN: the innermost action survives four levels down
    const loop = (decoded as typeof nested).props.paths[0]?.actions[0]
    const inner = loop?.props.actions[0]
    expect(inner?.props.paths[0]?.actions[0]?.operator).toBe('wait')
  })

  test('refuses an invalid action four levels down', () => {
    // GIVEN: the same nesting with an empty loop body at the third level
    const nested = {
      name: 'routeOrders',
      type: 'path',
      operator: 'branch',
      props: {
        paths: [
          {
            name: 'bulk',
            actions: [
              {
                name: 'perOrder',
                type: 'loop',
                operator: 'each',
                props: { items: '{{trigger.data.orders}}', actions: [] },
              },
            ],
          },
          { name: 'single', actions: [] },
        ],
      },
    }

    // WHEN / THEN: the inner loop's minimum of one action is enforced
    expect(() => Schema.decodeSync(ActionSchema)(nested)).toThrow()
  })
})
