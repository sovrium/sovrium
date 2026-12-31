/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { asPageNode, withInputsInSchemaOrder } from './template-input-order-service'
import { expandTemplateInputs, substitutableInputsOf } from './template-input-service'

const GRID = {
  name: 'console-grid',
  type: 'table',
  render: 'transparent',
  inputs: {
    dataSource: { kind: 'json', required: true },
    columns: { kind: 'json', required: true },
  },
  dataSource: '$dataSource',
  columns: '$columns',
} as const

const expandGrid = (vars: Readonly<Record<string, unknown>>) => {
  const inputs = substitutableInputsOf(GRID)
  if (inputs === undefined) throw new Error('the template declares no inputs')
  return expandTemplateInputs(GRID, inputs, vars)
}

describe('withInputsInSchemaOrder', () => {
  test('puts a json value passed whole in the order the page schema writes its keys', () => {
    const { node, drawn } = expandGrid({
      dataSource: { table: 'factures' },
      columns: [{ label: 'Numéro', field: 'numero' }],
    })
    const ordered = withInputsInSchemaOrder(node, drawn)
    expect(Object.keys((ordered['columns'] as readonly object[])[0] ?? {})).toEqual([
      'field',
      'label',
    ])
    expect(ordered['columns']).toEqual([{ field: 'numero', label: 'Numéro' }])
  })

  test('keeps the template keys and every field no input filled as written', () => {
    const { node, drawn } = expandGrid({
      dataSource: { table: 'factures' },
      columns: [{ field: 'numero' }],
    })
    const ordered = withInputsInSchemaOrder(node, drawn)
    expect(Object.keys(ordered)).toEqual(Object.keys(node))
    expect(ordered['name']).toBe('console-grid')
    expect(ordered['inputs']).toBe(GRID.inputs)
  })

  test('returns the node itself when no input filled a field, or when it does not decode', () => {
    const { node } = expandGrid({ dataSource: { table: 'factures' }, columns: [] })
    expect(withInputsInSchemaOrder(node, [])).toBe(node)
    const refused = expandGrid({ dataSource: { table: 'factures' }, columns: 'numero' })
    expect(withInputsInSchemaOrder(refused.node, refused.drawn)).toBe(refused.node)
  })
})

describe('asPageNode', () => {
  test('drops the template keys at the root and empties the slot markers', () => {
    expect(
      asPageNode({
        name: 'shell',
        render: 'transparent',
        inputs: {},
        type: 'container',
        children: '$children',
        props: { name: 'kept below the root' },
      })
    ).toEqual({ type: 'container', children: [], props: { name: 'kept below the root' } })
  })
})
