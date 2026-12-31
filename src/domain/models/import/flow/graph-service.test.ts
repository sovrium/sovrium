/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { structureFlow, type FlowBlock } from './graph-service'
import type { CanonicalFlow, CanonicalStep } from '../canonical-flow'

const step = (id: string): CanonicalStep => ({
  id,
  name: id,
  kind: 'unknown',
  sourceType: 'x',
  raw: {},
})

const flowOf = (steps: readonly CanonicalStep[], edges: CanonicalFlow['edges']): CanonicalFlow => ({
  tool: 'n8n',
  sourceId: '1',
  name: 'Flow',
  active: false,
  trigger: { kind: 'manual' },
  steps,
  edges,
})

/** A block as nested ids, to compare shapes. */
const shape = (block: FlowBlock): unknown =>
  block.map((item) => {
    if (item.kind === 'branch') {
      return { [item.step.id]: item.paths.map((path) => [path.name, shape(path.block)]) }
    }
    if (item.kind === 'loop') return { [item.step.id]: shape(item.body) }
    return item.step.id
  })

describe('structureFlow', () => {
  test('walks a chain from the trigger, then appends the unreached steps', () => {
    const flow = flowOf(
      [step('c'), step('orphan'), step('a'), step('b')],
      [
        { from: 'trigger', to: 'a' },
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
      ]
    )
    expect(shape(structureFlow(flow))).toEqual(['a', 'b', 'c', 'orphan'])
  })

  test('nests each branch path, and resumes after the branch where the paths join', () => {
    const branch: CanonicalStep = {
      id: 'route',
      name: 'route',
      kind: 'branch',
      branches: [{ name: 'yes' }, { name: 'no' }],
    }
    const flow = flowOf(
      [branch, step('a'), step('b'), step('c'), step('join'), step('end')],
      [
        { from: 'trigger', to: 'route' },
        { from: 'route', to: 'a', branch: 'yes' },
        { from: 'a', to: 'b' },
        { from: 'b', to: 'join' },
        { from: 'route', to: 'c', branch: 'no' },
        { from: 'c', to: 'join' },
        { from: 'join', to: 'end' },
      ]
    )
    expect(shape(structureFlow(flow))).toEqual([
      {
        route: [
          ['yes', ['a', 'b']],
          ['no', ['c']],
        ],
      },
      'join',
      'end',
    ])
  })

  test('an unlabelled edge leaves a branch by its first path', () => {
    const branch: CanonicalStep = {
      id: 'route',
      name: 'route',
      kind: 'branch',
      branches: [{ name: 'only' }, { name: 'other' }],
    }
    const flow = flowOf(
      [branch, step('a')],
      [
        { from: 'trigger', to: 'route' },
        { from: 'route', to: 'a' },
      ]
    )
    expect(shape(structureFlow(flow))).toEqual([
      {
        route: [
          ['only', ['a']],
          ['other', []],
        ],
      },
    ])
  })

  test('nests a loop body up to the edge back to the loop, then continues after done', () => {
    const loop: CanonicalStep = { id: 'each', name: 'each', kind: 'loop', over: [] }
    const flow = flowOf(
      [loop, step('a'), step('b'), step('after')],
      [
        { from: 'trigger', to: 'each' },
        { from: 'each', to: 'after', branch: 'done' },
        { from: 'each', to: 'a', branch: 'body' },
        { from: 'a', to: 'b' },
        { from: 'b', to: 'each' },
      ]
    )
    expect(shape(structureFlow(flow))).toEqual([{ each: ['a', 'b'] }, 'after'])
  })

  test('runs the targets of one output one after the other', () => {
    const flow = flowOf(
      [step('a'), step('b'), step('c')],
      [
        { from: 'trigger', to: 'a' },
        { from: 'a', to: 'b' },
        { from: 'a', to: 'c' },
      ]
    )
    expect(shape(structureFlow(flow))).toEqual(['a', 'b', 'c'])
  })
})
