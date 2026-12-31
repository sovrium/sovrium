/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { tokeniseMakeValue } from '../vendors/make-expression-service'
import { emitBlock, type Emission } from './block-service'
import type { CanonicalStep } from '../canonical-flow'
import type { FlowBlock } from './graph-service'

const emission: Emission = {
  tool: 'make',
  names: new Map([
    ['route', 'route'],
    ['gate', 'only_vip'],
    ['a', 'a'],
    ['b', 'b'],
  ]),
  connection: () => undefined,
  loops: [],
  top: true,
}

const http = (id: string): CanonicalStep => ({
  id,
  name: id,
  kind: 'http',
  method: 'GET',
  url: `https://${id}.test`,
  headers: {},
})

const gate: CanonicalStep = {
  id: 'gate',
  name: 'Only VIP',
  kind: 'filter',
  condition: {
    combinator: 'and',
    rules: [{ left: tokeniseMakeValue('{{1.tier}}', '1'), operator: 'text:equal', right: 'vip' }],
  },
}

/** A condition with no rule always holds. */
const ALWAYS = { combinator: 'and', rules: [] } as const

const vip = (operator: string) => ({
  combinator: 'and' as const,
  rules: [{ left: tokeniseMakeValue('{{1.tier}}', '1'), operator, right: 'vip' }],
})

const branch = (mode: 'first-match' | 'all-matching'): CanonicalStep => ({
  id: 'route',
  name: 'route',
  kind: 'branch',
  mode,
  branches: [{ name: 'one' }, { name: 'two' }, { name: 'three' }],
})

describe('emitBlock', () => {
  test('a filter inside a path gates only the rest of that path', () => {
    const block: FlowBlock = [
      {
        kind: 'branch',
        step: branch('all-matching') as Extract<CanonicalStep, { kind: 'branch' }>,
        paths: [
          {
            name: 'one',
            condition: ALWAYS,
            block: [
              { kind: 'step', step: gate },
              { kind: 'step', step: http('a') },
            ],
          },
          { name: 'two', condition: ALWAYS, block: [{ kind: 'step', step: http('b') }] },
          { name: 'three', condition: ALWAYS, block: [] },
        ],
      },
    ]
    const [route] = emitBlock(block, emission).actions
    expect(route).toEqual({
      name: 'route',
      type: 'path',
      operator: 'branch',
      props: {
        mode: 'all-matching',
        paths: [
          {
            name: 'one',
            actions: [
              {
                name: 'only_vip',
                type: 'path',
                operator: 'branch',
                props: {
                  mode: 'first-match',
                  paths: [
                    {
                      name: 'Only VIP',
                      condition: {
                        logic: 'and',
                        conditions: [
                          { field: '{{trigger.data.tier}}', operator: 'equals', value: 'vip' },
                        ],
                      },
                      actions: [
                        {
                          name: 'a',
                          type: 'http',
                          operator: 'request',
                          props: { method: 'GET', url: 'https://a.test' },
                        },
                      ],
                    },
                    {
                      name: 'otherwise',
                      actions: [
                        {
                          name: 'only_vip__otherwise',
                          type: 'data',
                          operator: 'set',
                          props: { value: '' },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          },
          {
            name: 'two',
            actions: [
              {
                name: 'b',
                type: 'http',
                operator: 'request',
                props: { method: 'GET', url: 'https://b.test' },
              },
            ],
          },
        ],
      },
    })
  })

  test('under first-match an empty path keeps its place with a no-op, unless it is last', () => {
    const block: FlowBlock = [
      {
        kind: 'branch',
        step: branch('first-match') as Extract<CanonicalStep, { kind: 'branch' }>,
        paths: [
          { name: 'one', block: [] },
          { name: 'two', block: [{ kind: 'step', step: http('b') }] },
          { name: 'three', block: [] },
        ],
      },
    ]
    const [route] = emitBlock(block, emission).actions
    const paths = (
      route?.['props'] as {
        paths: readonly { name: string; actions: readonly { name: string }[] }[]
      }
    ).paths
    expect(paths.map((path) => [path.name, path.actions.map((action) => action.name)])).toEqual([
      ['one', ['route__skip_1']],
      ['two', ['b']],
    ])
  })

  test('a branch whose paths do nothing is dropped, and said so', () => {
    const block: FlowBlock = [
      {
        kind: 'branch',
        step: branch('first-match') as Extract<CanonicalStep, { kind: 'branch' }>,
        paths: [
          { name: 'one', block: [] },
          { name: 'two', block: [] },
        ],
      },
    ]
    const emitted = emitBlock(block, emission)
    expect(emitted.actions).toEqual([])
    expect(emitted.unmapped.map((note) => note.action)).toEqual(['route'])
  })

  test('a filter at the top ends the run when its condition fails', () => {
    const [filter] = emitBlock([{ kind: 'step', step: gate }], emission).actions
    expect(filter).toMatchObject({ name: 'only_vip', type: 'filter', operator: 'continue' })
  })
})

const router = (paths: number) => ({
  kind: 'branch' as const,
  step: branch('all-matching') as Extract<CanonicalStep, { kind: 'branch' }>,
  paths: [
    {
      name: 'VIP',
      condition: vip('text:equal'),
      block: [{ kind: 'step' as const, step: http('a') }],
    },
    ...(paths > 2
      ? [
          {
            name: 'Not VIP',
            condition: vip('text:notequal'),
            block: [{ kind: 'step' as const, step: http('b') }],
          },
        ]
      : []),
    { name: 'Everything else', block: [{ kind: 'step' as const, step: http('c') }] },
  ],
})
const names = (actions: readonly Record<string, unknown>[]) =>
  actions.map((action) => {
    const props = action['props'] as {
      mode: string
      paths: readonly { name: string; actions: readonly { name: string }[] }[]
    }
    return [
      action['name'],
      props.mode,
      props.paths.map((path) => [path.name, path.actions.map((one) => one.name)]),
    ]
  })

describe('emitBlock, a fallback under all-matching', () => {
  test('runs the fallback only when no other route matched, with a guard branch', () => {
    const { actions } = emitBlock([router(3)], {
      ...emission,
      names: new Map([
        ['route', 'route'],
        ['a', 'a'],
        ['b', 'b'],
        ['c', 'c'],
      ]),
    })
    expect(names(actions)).toEqual([
      [
        'route',
        'all-matching',
        [
          ['VIP', ['a']],
          ['Not VIP', ['b']],
        ],
      ],
      [
        'routeFallback',
        'first-match',
        [
          ['VIP', ['route__fallback_skip_1']],
          ['Not VIP', ['route__fallback_skip_2']],
          ['Everything else', ['c']],
        ],
      ],
    ])
  })

  test('with one other route, one first-match branch says it', () => {
    const { actions } = emitBlock([router(2)], {
      ...emission,
      names: new Map([
        ['route', 'route'],
        ['a', 'a'],
        ['c', 'c'],
      ]),
    })
    expect(names(actions)).toEqual([
      [
        'route',
        'first-match',
        [
          ['VIP', ['a']],
          ['Everything else', ['c']],
        ],
      ],
    ])
  })
})
