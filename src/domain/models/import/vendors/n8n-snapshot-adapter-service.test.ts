/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { adaptN8nSnapshot, adaptN8nWorkflows } from './n8n-snapshot-adapter-service'

const workflow = (id: string, name: string, extra: Readonly<Record<string, unknown>> = {}) => ({
  id,
  name,
  active: false,
  nodes: [
    {
      name: 'Every day',
      type: 'n8n-nodes-base.scheduleTrigger',
      typeVersion: 1.2,
      parameters: { rule: { interval: [{ field: 'cronExpression', expression: '0 8 * * *' }] } },
    },
  ],
  connections: {},
  ...extra,
})

describe('adaptN8nSnapshot', () => {
  test('reads the list pages in order, as the export file would be read', () => {
    const read = adaptN8nSnapshot(
      new Map<string, unknown>([
        ['raw/workflows/page-0002.json', { data: [workflow('b', 'Second')], nextCursor: null }],
        ['raw/workflows/page-0001.json', { data: [workflow('a', 'First')], nextCursor: 'x' }],
      ])
    )
    expect(read.flows.map((flow) => flow.name)).toEqual(['First', 'Second'])
    expect(read.flows[0]?.trigger).toEqual({ kind: 'schedule', cron: '0 8 * * *' })
    expect(read.notes).toEqual([])
  })

  test('a workflow read in full replaces the list entry that lacked its nodes', () => {
    const read = adaptN8nSnapshot(
      new Map<string, unknown>([
        ['raw/workflows/page-0001.json', { data: [{ id: 'a', name: 'Bare' }], nextCursor: null }],
        ['raw/workflows/a.json', workflow('a', 'Full')],
      ])
    )
    expect(read.flows.map((flow) => flow.name)).toEqual(['Full'])
  })

  test('an archived workflow is imported, and noted', () => {
    const read = adaptN8nSnapshot(
      new Map<string, unknown>([
        [
          'raw/workflows/page-0001.json',
          { data: [workflow('a', 'Old sync', { isArchived: true })], nextCursor: null },
        ],
      ])
    )
    expect(read.flows.map((flow) => flow.name)).toEqual(['Old sync'])
    expect(read.notes).toEqual([
      expect.objectContaining({ domain: 'automations', source: 'Old sync', kind: 'other' }),
    ])
    expect(read.notes[0]?.reason).toContain('Archived in n8n')
  })
})

describe('adaptN8nWorkflows', () => {
  test('an export file reads the same flows and notes as the snapshot of the same workflows', () => {
    const data = [workflow('a', 'Live'), workflow('b', 'Old sync', { isArchived: true })]
    const fromFile = adaptN8nWorkflows([data])
    const fromSnapshot = adaptN8nSnapshot(
      new Map<string, unknown>([['raw/workflows/page-0001.json', { data, nextCursor: null }]])
    )
    expect(fromFile).toEqual(fromSnapshot)
    expect(fromFile.notes.map((note) => note.source)).toEqual(['Old sync'])
  })

  test('an editor export, which never carries isArchived, is not noted', () => {
    const read = adaptN8nWorkflows([workflow('a', 'One'), [workflow('b', 'Two')]])
    expect(read.flows.map((flow) => flow.name)).toEqual(['One', 'Two'])
    expect(read.notes).toEqual([])
  })
})
