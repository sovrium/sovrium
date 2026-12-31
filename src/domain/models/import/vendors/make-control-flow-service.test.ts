/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ifElsePiece, loopPiece, mergePiece, routerPiece } from './make-control-flow-service'
import { chainOf } from './make-module-service'

const scope = { trigger: '1' }
const set = (id: number, value: string) => ({
  id,
  module: 'util:SetVariable2',
  mapper: { name: 'v', value },
})

describe('ifElsePiece', () => {
  test('a disabled else branch is left out of an if-else', () => {
    const piece = chainOf(
      [
        {
          id: 2,
          module: 'builtin:BasicIfElse',
          branches: [
            {
              type: 'condition',
              label: 'A',
              merge: false,
              conditions: [[{ a: 'x', o: 'exist' }]],
              flow: [],
            },
            { type: 'else', label: '', merge: false, disabled: true, flow: [] },
          ],
        },
      ],
      scope
    )
    const step = piece.steps[0]
    expect(step?.kind === 'branch' ? step.branches.map((branch) => branch.name) : []).toEqual(['A'])
    expect(piece.exits).toEqual([])
  })

  test('merging branches leave by their last step; an empty one leaves by the branch itself', () => {
    const piece = ifElsePiece(
      {
        id: 2,
        module: 'builtin:BasicIfElse',
        branches: [
          {
            type: 'condition',
            label: 'A',
            merge: true,
            conditions: [[{ a: 'x', o: 'exist' }]],
            flow: [set(3, '1')],
          },
          { type: 'else', label: 'A', merge: true, flow: [] },
        ],
      },
      scope,
      chainOf
    )
    expect(piece.exits).toEqual([{ from: '3' }, { from: '2', branch: 'A 2' }])
  })
})

describe('routerPiece', () => {
  test('the else route has no condition; a route with mixed groups is gated by a quoted step', () => {
    const piece = routerPiece(
      {
        id: 2,
        module: 'builtin:BasicRouter',
        parameters: { else: 1 },
        routes: [
          {
            flow: [
              {
                ...set(3, '1'),
                filter: {
                  name: 'Mixed',
                  conditions: [
                    [
                      { a: 'x', o: 'exist' },
                      { a: 'y', o: 'exist' },
                    ],
                    [{ a: 'z', o: 'exist' }],
                  ],
                },
              },
            ],
          },
          { flow: [set(4, '2')] },
        ],
      },
      scope,
      chainOf
    )
    const [router] = piece.steps
    expect(router?.kind === 'branch' ? router.branches : []).toEqual([
      { name: 'Mixed', condition: { combinator: 'and', rules: [] } },
      { name: 'Route 2' },
    ])
    expect(piece.steps.find((step) => step.id === '3:filter')?.kind).toBe('unknown')
    expect(piece.exits).toEqual([])
  })
})

describe('mergePiece', () => {
  test('a merge with no outputs is only the join', () => {
    expect(mergePiece({ id: 5, module: 'builtin:BasicMerge', outputs: [] }).steps).toEqual([])
    expect(
      mergePiece({ id: 5, module: 'builtin:BasicMerge', outputs: [{ name: 'a', mappings: [] }] })
        .steps[0]?.kind
    ).toBe('unknown')
  })
})

describe('loopPiece', () => {
  test('the body runs per item and the rest continues on done', () => {
    const piece = loopPiece(
      { id: 2, module: 'builtin:BasicFeeder', mapper: { array: '{{1.items}}' } },
      [
        set(3, '{{2.value}}'),
        { id: 4, module: 'builtin:BasicAggregator', parameters: { feeder: 2 } },
      ],
      scope,
      chainOf
    )
    expect(piece.edges).toEqual([
      { from: '2', to: '3' },
      { from: '2', to: '4', branch: 'done' },
    ])
    expect(piece.exits).toEqual([{ from: '4' }])
    expect(loopPiece({ id: 2, module: 'builtin:BasicFeeder' }, [], scope, chainOf).exits).toEqual([
      { from: '2', branch: 'done' },
    ])
  })
})
