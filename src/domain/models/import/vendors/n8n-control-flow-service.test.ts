/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { adaptN8nExport } from './n8n-adapter-service'
import { controlStepOf, edgeLabelOf, type N8nNode } from './n8n-control-flow-service'

/** The upstream workflow files the n8n fixture folder pins verbatim. */
const SAMPLES = join(
  import.meta.dir,
  '..',
  '..',
  '..',
  '..',
  '..',
  'scripts',
  'baselines',
  'import-sources',
  'n8n',
  'api-v1-2026-10-19',
  'samples'
)
const sample = (file: string): unknown => JSON.parse(readFileSync(join(SAMPLES, file), 'utf-8'))

const scope = { upstream: 'Code', trigger: 'Start' }
const node = (type: string, typeVersion: number, parameters: Record<string, unknown>): N8nNode => ({
  name: 'Node',
  type,
  typeVersion,
  parameters,
})

const rule = (key: string) => ({
  conditions: {
    conditions: [
      { leftValue: 'a', rightValue: 'b', operator: { type: 'string', operation: 'equals' } },
    ],
  },
  renameOutput: true,
  outputKey: key,
})

describe('controlStepOf', () => {
  test('reads an IF v2 node as a true/false branch, case-insensitive text keyed :ci', () => {
    const [flow] = adaptN8nExport(sample('workflow-if-v2.synthetic.json'))
    const branch = flow?.steps.find((step) => step.id === 'If')
    expect(branch).toMatchObject({ kind: 'branch', mode: 'first-match' })
    if (branch?.kind !== 'branch') throw new Error('not a branch')
    expect(branch.branches.map((one) => one.name)).toEqual(['true', 'false'])
    expect(branch.branches[0]?.condition?.rules.map((rule) => rule.operator)).toEqual([
      'string:startsWith:ci',
      'any:exists',
      'string:endsWith:ci',
    ])
    expect(flow?.edges).toContainEqual({ from: 'If', to: 'false', branch: 'false' })
  })

  test('reads a Switch v3 node, its renamed outputs, and a fallback onto the last rule', () => {
    const [flow] = adaptN8nExport(sample('workflow-switch-v3-rules.synthetic.json'))
    const branch = flow?.steps.find((step) => step.id === 'By stage')
    if (branch?.kind !== 'branch') throw new Error('not a branch')
    expect(branch.branches.map((one) => [one.name, one.condition === undefined])).toEqual([
      ['New', false],
      ['Open', false],
      ['Closed', true],
    ])
    expect(flow?.edges).toContainEqual({
      from: 'By stage',
      to: 'Assign',
      branch: 'Open',
    })
  })

  test('refuses a fallback onto an earlier output, or one beside all-matching outputs', () => {
    const rules = { values: [rule('A'), rule('B')] }
    expect(
      controlStepOf(
        node('n8n-nodes-base.switch', 3, { rules, options: { fallbackOutput: 0 } }),
        scope
      )
    ).toBeUndefined()
    expect(
      controlStepOf(
        node('n8n-nodes-base.switch', 3, {
          rules,
          options: { fallbackOutput: 'extra', allMatchingOutputs: true },
        }),
        scope
      )
    ).toBeUndefined()
    expect(
      controlStepOf(
        node('n8n-nodes-base.switch', 3, { rules, options: { allMatchingOutputs: true } }),
        scope
      )
    ).toMatchObject({ kind: 'branch', mode: 'all-matching' })
  })

  test('reads Loop Over Items v3, a Wait and a Filter; leaves older versions to the adapter', () => {
    const loop = controlStepOf(node('n8n-nodes-base.splitInBatches', 3, { batchSize: 5 }), scope)
    expect(loop).toMatchObject({ kind: 'loop' })
    expect(edgeLabelOf(loop, 0)).toBe('done')
    expect(edgeLabelOf(loop, 1)).toBe('body')
    expect(controlStepOf(node('n8n-nodes-base.splitInBatches', 1, {}), scope)).toBeUndefined()
    expect(
      controlStepOf(node('n8n-nodes-base.wait', 1, { amount: 15, unit: 'minutes' }), scope)
    ).toMatchObject({ kind: 'delay', duration: 'PT15M' })
    expect(
      controlStepOf(node('n8n-nodes-base.wait', 1, { resume: 'webhook' }), scope)
    ).toBeUndefined()
    expect(
      controlStepOf(
        node('n8n-nodes-base.filter', 2, {
          conditions: {
            combinator: 'or',
            conditions: [
              {
                leftValue: '={{ $json.ok }}',
                operator: { type: 'boolean', operation: 'true', singleValue: true },
              },
            ],
          },
        }),
        scope
      )
    ).toMatchObject({ kind: 'filter', condition: { combinator: 'or' } })
    expect(controlStepOf(node('n8n-nodes-base.if', 1, { conditions: {} }), scope)).toBeUndefined()
  })
})
