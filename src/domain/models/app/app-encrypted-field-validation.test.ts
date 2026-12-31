/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateEncryptedFields } from './app-encrypted-field-validation'
import type { App } from './app'

const vaultTable = {
  id: 7,
  name: 'app_env',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' },
    { id: 2, name: 'secret_value', type: 'long-text', writeOnly: true, encrypted: true },
  ],
}

/** An app as decoded, and the raw config it came from (the same object here). */
const check = (config: Record<string, unknown>): readonly string[] =>
  validateEncryptedFields(config as unknown as App, config)

const step = (props: Record<string, unknown>) => ({
  name: 'read',
  type: 'record',
  operator: 'list',
  props: { table: 'app_env', ...props },
})

const automation = (actions: readonly unknown[], trigger: Record<string, unknown>) => ({
  name: 'vault',
  triggers: [trigger],
  actions,
})

const cron = { type: 'cron', expression: '0 2 * * *' }

describe('validateEncryptedFields', () => {
  test('accepts the table as written', () => {
    expect(check({ name: 'cloud', tables: [vaultTable] })).toEqual([])
  })

  test('refuses an encrypted field whose table id the author did not write', () => {
    const { id: _id, ...withoutId } = vaultTable
    const decoded = { name: 'cloud', tables: [vaultTable] } as unknown as App
    const [message] = validateEncryptedFields(decoded, { name: 'cloud', tables: [withoutId] })
    expect(message).toContain('app_env.secret_value')
    expect(message).toContain('explicit id on its table')
  })

  test('refuses an encrypted field whose own id the author did not write', () => {
    const raw = {
      name: 'cloud',
      tables: [{ ...vaultTable, fields: [vaultTable.fields[0], { name: 'secret_value' }] }],
    }
    const decoded = { name: 'cloud', tables: [vaultTable] } as unknown as App
    expect(validateEncryptedFields(decoded, raw)[0]).toContain('explicit id on the field')
  })

  test.each([
    ['a filter', { filter: { conditions: [{ field: 'secret_value', operator: 'isNotEmpty' }] } }],
    ['a sort', { sort: [{ field: 'secret_value', direction: 'asc' }] }],
    ['a batchUpsert matchField', { matchField: 'secret_value' }],
    ['an aggregate', { aggregations: [{ op: 'count', field: 'secret_value' }] }],
  ])('refuses a record step comparing it through %s', (_label, props) => {
    const [message] = check({
      name: 'cloud',
      tables: [vaultTable],
      automations: [automation([step(props)], cron)],
    })
    expect(message).toContain('app_env.secret_value')
    expect(message).toContain('encrypted')
    expect(message).toContain('step "read"')
  })

  test('refuses a record trigger watching it or testing it in a condition', () => {
    const watched = check({
      name: 'cloud',
      tables: [vaultTable],
      automations: [
        automation([], {
          type: 'record',
          table: 'app_env',
          events: ['update'],
          watchFields: ['secret_value'],
        }),
      ],
    })
    const tested = check({
      name: 'cloud',
      tables: [vaultTable],
      automations: [
        automation([], {
          type: 'record',
          table: 'app_env',
          events: ['update'],
          condition: { conditions: [{ field: 'secret_value', operator: 'isNotEmpty' }] },
        }),
      ],
    })
    expect(watched[0]).toContain('watchFields')
    expect(tested[0]).toContain('trigger condition')
  })

  test('leaves alone a step on another table and a field that is not encrypted', () => {
    expect(
      check({
        name: 'cloud',
        tables: [vaultTable],
        automations: [
          automation(
            [step({ filter: { conditions: [{ field: 'name', operator: 'equals', value: 'A' }] } })],
            cron
          ),
        ],
      })
    ).toEqual([])
  })
})
