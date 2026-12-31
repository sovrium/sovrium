/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { connectionUsesOf, latestRunOfUses, stepConnectionOf } from './connection-usage-service'

const call = (name: string, connection: string) => ({
  name,
  type: 'connection',
  operator: 'call',
  props: { connection, operation: 'list-invoices' },
})

/** A step of `type` authenticating through the `hubspot` connection. */
const through = (name: string, type: string, operator: string) => ({
  name,
  type,
  operator,
  props: { connection: 'hubspot' },
})

describe('connectionUsesOf', () => {
  test('lists the automations that call the connection, sorted by name, with their labels', () => {
    const uses = connectionUsesOf(
      [
        { name: 'sync-invoices', label: 'Sync invoices', actions: [call('fetch', 'pennylane')] },
        { name: 'export-ledger', actions: [call('read', 'pennylane')] },
        { name: 'welcome-email', actions: [{ name: 'compose', type: 'code', props: {} }] },
      ],
      'pennylane'
    )
    expect(uses).toEqual([
      { kind: 'automation', name: 'export-ledger', label: 'Export ledger', stepNames: ['read'] },
      { kind: 'automation', name: 'sync-invoices', label: 'Sync invoices', stepNames: ['fetch'] },
    ])
  })

  test('a call nested in a path names the top-level step holding it', () => {
    const uses = connectionUsesOf(
      [
        {
          name: 'route',
          actions: [
            {
              name: 'branch',
              type: 'path',
              props: { paths: [{ name: 'a', actions: [call('inner', 'stripe')] }] },
            },
          ],
        },
      ],
      'stripe'
    )
    expect(uses.map((use) => use.stepNames)).toEqual([['branch']])
  })

  test('another connection, or none declared, is no use', () => {
    expect(connectionUsesOf([{ name: 'x', actions: [call('s', 'other')] }], 'pennylane')).toEqual(
      []
    )
    expect(connectionUsesOf(undefined, 'pennylane')).toEqual([])
  })

  test('an http request, a webhook send and an ai step authenticating through it are uses', () => {
    const uses = connectionUsesOf(
      [
        { name: 'copy-contact', actions: [through('copy', 'http', 'post')] },
        { name: 'notify', actions: [through('send', 'webhook', 'send')] },
        { name: 'summarise', actions: [through('write', 'ai', 'generate')] },
        {
          name: 'other',
          actions: [{ name: 'x', type: 'record', props: { connection: 'hubspot' } }],
        },
      ],
      'hubspot'
    )
    expect(uses.map((use) => use.name)).toEqual(['copy-contact', 'notify', 'summarise'])
  })

  test('a list is walked for the calls it holds, never read as a step or as props itself', () => {
    const listedProps = { name: 'listed', type: 'connection', props: ['pennylane'] }
    const nested = {
      name: 'outer',
      type: 'loop',
      props: { actions: [[call('inner', 'pennylane')]] },
    }
    const uses = connectionUsesOf(
      [
        { name: 'as-props', actions: [listedProps] },
        { name: 'as-step', actions: [[call('wrapped', 'pennylane')]] },
        { name: 'in-a-list', actions: [nested] },
      ],
      'pennylane'
    )
    expect(uses).toEqual([
      { kind: 'automation', name: 'in-a-list', label: 'In a list', stepNames: ['outer'] },
    ])
  })
})

const uses = [
  { kind: 'automation' as const, name: 'sync', label: 'Sync', stepNames: ['push', 'pull'] },
]
/** One recorded step run, for the newest-run pick. */
const run = (stepName: string, id: string, startedAt: string | null, automationName = 'sync') => ({
  automationName,
  stepName,
  id,
  startedAt,
})

describe('latestRunOfUses', () => {
  test('picks the newest run among the steps the uses hold', () => {
    const runs = [
      run('push', 'a', '2026-10-01T09:00:00.000Z'),
      run('pull', 'b', '2026-10-02T09:00:00.000Z'),
    ]
    expect(latestRunOfUses(uses, runs)?.id).toBe('b')
  })

  test('ignores a run of a step no use holds, even of the same name in another automation', () => {
    const runs = [
      run('push', 'a', '2026-10-01T09:00:00.000Z'),
      run('push', 'z', '2026-10-09T09:00:00.000Z', 'export'),
      run('other', 'y', '2026-10-09T09:00:00.000Z'),
    ]
    expect(latestRunOfUses(uses, runs)?.id).toBe('a')
  })

  test('breaks a tie on the start by the larger id, and sorts a run with no start oldest', () => {
    const runs = [
      run('push', 'a', '2026-10-01T09:00:00.000Z'),
      run('pull', 'c', '2026-10-01T09:00:00.000Z'),
      run('pull', 'd', null),
    ]
    expect(latestRunOfUses(uses, runs)?.id).toBe('c')
  })

  test('answers undefined when no step of the uses ran', () => {
    expect(latestRunOfUses(uses, [])).toBeUndefined()
    expect(latestRunOfUses([], [run('push', 'a', '2026-10-01T09:00:00.000Z')])).toBeUndefined()
  })
})

describe('stepConnectionOf', () => {
  const automations = [
    {
      name: 'copy-contact',
      actions: [
        { name: 'copy', type: 'http', operator: 'post', props: { connection: 'hubspot' } },
        { name: 'log', type: 'code', props: {} },
      ],
    },
  ]

  test('names the connection a step reaches, by its declared label', () => {
    expect(
      stepConnectionOf(automations, [{ name: 'hubspot', label: 'HubSpot' }], 'copy-contact', 'copy')
    ).toEqual({ connection: 'hubspot', connectionLabel: 'HubSpot' })
  })

  test('falls back to the name when the connection declares no label', () => {
    expect(stepConnectionOf(automations, [{ name: 'hubspot' }], 'copy-contact', 'copy')).toEqual({
      connection: 'hubspot',
      connectionLabel: 'hubspot',
    })
  })

  test('is empty for a step naming no connection, or one no longer declared', () => {
    expect(stepConnectionOf(automations, [], 'copy-contact', 'log')).toEqual({})
    expect(stepConnectionOf(automations, [], 'copy-contact', 'gone')).toEqual({})
    expect(stepConnectionOf(undefined, [], 'copy-contact', 'copy')).toEqual({})
  })
})
