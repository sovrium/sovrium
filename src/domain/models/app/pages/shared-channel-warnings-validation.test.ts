/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectSharedChannelWarnings } from './shared-channel-warnings-validation'

const page = (components: readonly unknown[]) => ({ pages: [{ name: 'p', components }] })

const grid = (channel: string) => ({
  type: 'table',
  dataSource: { table: 'deals', bindTo: channel, sharedFilter: {} },
})

const control = (channel: string) => ({
  type: 'select',
  publishes: { bindTo: channel, field: 'stage', operator: 'eq' },
})

const exportButton = (channel: string) => ({
  type: 'button',
  content: 'Export CSV',
  action: { type: 'fetch', mode: 'download', url: '/export', bindTo: channel },
})

/** A grid placed through a template whose whole `dataSource` is an input. */
const placedGrid = (channel: string) => ({
  components: [
    {
      name: 'deals-list',
      type: 'table',
      inputs: { rows: { kind: 'json', required: true } },
      dataSource: '$rows',
    },
  ],
  pages: [
    {
      name: 'p',
      components: [
        control('deals'),
        { component: 'deals-list', vars: { rows: grid(channel).dataSource } },
      ],
    },
  ],
})

/** A grid placed through a template naming its channel by a variable. */
const channelledGrid = (channel: string) => ({
  components: [{ name: 'deals-list', ...grid('$channel') }],
  pages: [
    {
      name: 'p',
      components: [control('deals'), { component: 'deals-list', vars: { channel } }],
    },
  ],
})

describe('collectSharedChannelWarnings', () => {
  test('says nothing about a channel with both sides', () => {
    expect(collectSharedChannelWarnings(page([control('deals'), grid('deals')]))).toEqual([])
  })

  test('warns about a channel nobody publishes on, and one nobody listens to', () => {
    const messages = collectSharedChannelWarnings(
      page([control('orphan-control'), grid('orphan-subscription')])
    ).map((warning) => warning.message)
    expect(messages).toHaveLength(2)
    expect(messages.find((m) => m.includes('orphan-subscription'))).toContain(
      'no control publishes'
    )
    expect(messages.find((m) => m.includes('orphan-control'))).toContain('nothing listens')
  })

  test('counts a control named by its id as the publisher of that channel', () => {
    const warnings = collectSharedChannelWarnings(
      page([{ type: 'filter-bar', fieldsFrom: { table: 'deals' }, props: { id: 's' } }, grid('s')])
    )
    expect(warnings.map((warning) => warning.message).join('\n')).not.toContain('no control')
  })

  test('reads a control placed through a component reference', () => {
    const config = {
      components: [{ name: 'toolbar', ...control('deals') }],
      pages: [{ name: 'p', components: [{ component: 'toolbar' }, grid('deals')] }],
    }
    expect(collectSharedChannelWarnings(config)).toEqual([])
  })

  test('counts a listener whose data source a placement passes as an input', () => {
    expect(collectSharedChannelWarnings(placedGrid('deals'))).toEqual([])
  })

  test('reports a channel misspelled on the placement from both sides', () => {
    const messages = collectSharedChannelWarnings(placedGrid('dealz')).map(
      (warning) => warning.message
    )
    expect(messages).toHaveLength(2)
    expect(messages.find((m) => m.includes('"dealz"'))).toContain('no control publishes')
    expect(messages.find((m) => m.includes('"deals"'))).toContain('nothing listens')
  })

  test('reads a channel a template without inputs names by a variable', () => {
    expect(collectSharedChannelWarnings(channelledGrid('deals'))).toEqual([])
    expect(collectSharedChannelWarnings(channelledGrid('dealz'))).toHaveLength(2)
  })

  test('warns about a fetch button reading a channel nothing publishes, by its name', () => {
    const messages = collectSharedChannelWarnings(
      page([control('deals'), grid('deals'), exportButton('dealz')])
    ).map((warning) => warning.message)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain("'Export CSV'")
    expect(messages[0]).toContain('"dealz"')
    expect(messages[0]).toContain('check the spelling')
  })

  test('counts a fetch button as a listener, so a channel only it reads is heard', () => {
    expect(collectSharedChannelWarnings(page([control('deals'), exportButton('deals')]))).toEqual(
      []
    )
  })
})
