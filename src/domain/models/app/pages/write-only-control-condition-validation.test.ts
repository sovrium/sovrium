/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectWriteOnlyControlRefusals } from './write-only-control-condition-validation'

type Place = 'button-field' | 'row-action' | 'record-button'

/** An integrations desk whose `api_key` is write-only, the condition written at `place`. */
const deskConfig = (place: Place, condition: unknown, option = 'disabledWhen') => ({
  tables: [
    {
      name: 'integrations',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'api_key', type: 'single-line-text', writeOnly: true },
        { name: 'status', type: 'single-line-text' },
        {
          name: 'sync_now',
          type: 'button',
          ...(place === 'button-field' ? { [option]: condition } : {}),
        },
      ],
    },
  ],
  pages: [
    {
      components: [
        {
          type: 'table',
          dataSource: { table: 'integrations' },
          columns: [
            {
              type: 'actions',
              actions: [
                { label: 'Sync', ...(place === 'row-action' ? { [option]: condition } : {}) },
              ],
            },
          ],
        },
      ],
    },
    {
      components: [
        {
          type: 'container',
          dataSource: { table: 'integrations', mode: 'single', param: 'id' },
          children: [
            { type: 'button', ...(place === 'record-button' ? { disabledWhen: condition } : {}) },
          ],
        },
      ],
    },
  ],
})

const keyMissing = { field: 'api_key', isEmpty: true }

describe('collectWriteOnlyControlRefusals', () => {
  test('refuses a button field condition on the write-only field, naming its place', () => {
    expect(collectWriteOnlyControlRefusals(deskConfig('button-field', keyMissing))).toEqual([
      '`disabledWhen` of button field "sync_now" on table "integrations" (tables[0].fields[3]) reads write-only field "api_key". A condition on a write-only field\'s own value tells every reader of the control whether a value is set: draw what depends on it with `visibility.record` on `_writeOnly.api_key`, and stop the run with a guard step in the automation.',
    ])
  })

  test('names a row action by its label and path, and a record button by its path', () => {
    const [action] = collectWriteOnlyControlRefusals(
      deskConfig('row-action', keyMissing, 'visibleWhen')
    )
    expect(action).toContain(
      '`visibleWhen` of row action "Sync" (pages[0].components[0].columns[0].actions[0])'
    )
    const [button] = collectWriteOnlyControlRefusals(deskConfig('record-button', keyMissing))
    expect(button).toContain('pages[1].components[0].children[0]')
  })

  test('reads a condition at any and / or depth', () => {
    const nested = { or: [{ field: 'status', eq: 'paused' }, { and: [keyMissing] }] }
    expect(collectWriteOnlyControlRefusals(deskConfig('button-field', nested))).toHaveLength(1)
  })

  test('says nothing about a plain field or a presence flag', () => {
    const plain = { field: 'status', eq: 'paused' }
    const flag = { field: '_writeOnly.api_key', eq: false }
    for (const place of ['button-field', 'row-action', 'record-button'] as const) {
      expect(collectWriteOnlyControlRefusals(deskConfig(place, plain))).toEqual([])
      expect(collectWriteOnlyControlRefusals(deskConfig(place, flag))).toEqual([])
    }
  })
})
