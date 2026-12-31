/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateRecordEventLoops } from './record-loop-validation'

const updateAutomation = (watchFields: readonly string[] | undefined, writes: string) => ({
  automations: [
    {
      name: 'stamp-ticket',
      trigger: {
        type: 'record',
        table: 'tickets',
        events: ['update'],
        ...(watchFields === undefined ? {} : { watchFields }),
      },
      actions: [
        {
          name: 'stamp',
          type: 'record',
          operator: 'update',
          props: { table: 'tickets', data: { [writes]: 'x' } },
        },
      ],
    },
  ],
})

const createAutomation = (into: string) => ({
  automations: [
    {
      name: 'echo-new-lead',
      trigger: { type: 'record', table: 'leads', events: ['create'] },
      actions: [
        {
          name: 'echo',
          type: 'record',
          operator: 'create',
          props: { table: into, data: { name: 'x' } },
        },
      ],
    },
  ],
})

const reviewAutomation = (
  writes: unknown,
  operator: 'equals' | 'notEquals' = 'equals',
  logic?: 'and' | 'or',
  field = '{{trigger.data.record.status}}'
) => ({
  automations: [
    {
      name: 'schedule-reviewed-piece',
      trigger: {
        type: 'record',
        table: 'pieces',
        events: ['update'],
        watchFields: ['status'],
        condition: {
          ...(logic === undefined ? {} : { logic }),
          conditions: [{ field, operator, value: 'Review' }],
        },
      },
      actions: [
        {
          name: 'schedule',
          type: 'record',
          operator: 'update',
          props: { table: 'pieces', data: { status: writes } },
        },
      ],
    },
  ],
})

/** The loops of an automation whose condition names its field by the column. */
const byColumn = (writes: string, field = 'status') =>
  validateRecordEventLoops(reviewAutomation(writes, 'equals', 'and', field))

const hop = (name: string, from: string, to: string, conditioned: boolean) => ({
  name,
  trigger: {
    type: 'record',
    table: from,
    events: ['update'],
    ...(conditioned
      ? {
          condition: {
            conditions: [
              { field: '{{trigger.data.record.amount}}', operator: 'greaterThan', value: 0 },
            ],
          },
        }
      : {}),
  },
  actions: [
    {
      name: 'mirror',
      type: 'record',
      operator: 'update',
      props: { table: to, data: { amount: '{{trigger.data.record.amount}}' } },
    },
  ],
})

const pingPong = (conditioned: boolean) => ({
  automations: [
    hop('order-to-invoice', 'orders', 'invoices', false),
    hop('invoice-to-order', 'invoices', 'orders', conditioned),
  ],
})

describe('validateRecordEventLoops', () => {
  test('refuses an update that writes a field its own trigger watches', () => {
    const [message] = validateRecordEventLoops(updateAutomation(['status'], 'status'))
    expect(message).toContain('stamp-ticket')
    expect(message).toContain("'status'")
  })

  test('accepts an update that writes a field the trigger does not watch', () => {
    expect(validateRecordEventLoops(updateAutomation(['status'], 'last_touched'))).toEqual([])
  })

  test('refuses an update into its own table when the trigger watches every field', () => {
    expect(validateRecordEventLoops(updateAutomation(undefined, 'last_touched'))).toHaveLength(1)
  })

  test('refuses a create into the table whose creations start it', () => {
    const [message] = validateRecordEventLoops(createAutomation('leads'))
    expect(message).toContain('echo-new-lead')
    expect(message).toContain("'leads'")
  })

  test('accepts a create into another table', () => {
    expect(validateRecordEventLoops(createAutomation('lead_echoes'))).toEqual([])
  })

  test('ignores a config without automations', () => {
    expect(validateRecordEventLoops({})).toEqual([])
  })

  describe('a self-write the trigger condition rules out (DEC-194)', () => {
    test('accepts a literal that can never equal the awaited value', () => {
      expect(validateRecordEventLoops(reviewAutomation('Scheduled'))).toEqual([])
    })

    test('reads a condition naming the field by its column the same way', () => {
      expect(byColumn('Scheduled')).toEqual([])
      expect(byColumn('Review')).toHaveLength(1)
      expect(byColumn('Scheduled', 'title')).toHaveLength(1)
    })

    test('refuses the awaited value itself', () => {
      expect(validateRecordEventLoops(reviewAutomation('Review'))).toHaveLength(1)
    })

    test('refuses a value resolved at run time', () => {
      expect(
        validateRecordEventLoops(reviewAutomation('{{trigger.data.record.next_status}}'))
      ).toHaveLength(1)
    })

    test('accepts writing the excluded value under notEquals', () => {
      expect(validateRecordEventLoops(reviewAutomation('Review', 'notEquals'))).toEqual([])
      expect(validateRecordEventLoops(reviewAutomation('Scheduled', 'notEquals'))).toHaveLength(1)
    })

    test('does not trust an or group', () => {
      expect(validateRecordEventLoops(reviewAutomation('Scheduled', 'equals', 'or'))).toHaveLength(
        1
      )
    })
  })

  describe('a cycle across two automations (DEC-204)', () => {
    test('refuses two unconditioned automations that rewrite each other, naming both', () => {
      const [message, ...rest] = validateRecordEventLoops(pingPong(false))
      expect(rest).toEqual([])
      expect(message).toContain("'order-to-invoice'")
      expect(message).toContain("'invoice-to-order'")
      expect(message).toContain("'orders'")
      expect(message).toContain("'invoices'")
    })

    test('leaves a pair with a condition on one hop to the depth limit', () => {
      expect(validateRecordEventLoops(pingPong(true))).toEqual([])
    })
  })

  describe('an automation with several triggers', () => {
    test('finds the loop through a record trigger that is not the first one', () => {
      const config = {
        automations: [
          {
            name: 'stamp-ticket',
            triggers: [
              { name: 'nightly', type: 'cron', expression: '0 2 * * *' },
              { name: 'ticket-change', type: 'record', table: 'tickets', events: ['update'] },
            ],
            actions: [
              {
                name: 'stamp',
                type: 'record',
                operator: 'update',
                props: { table: 'tickets', data: { stamped: 'x' } },
              },
            ],
          },
        ],
      }
      const [message, ...rest] = validateRecordEventLoops(config)
      expect(rest).toEqual([])
      expect(message).toContain("'stamp-ticket'")
    })

    test('finds nothing when no trigger of the list is a record trigger', () => {
      const config = {
        automations: [
          {
            name: 'stamp-ticket',
            triggers: [{ type: 'cron', expression: '0 2 * * *' }, { type: 'manual' }],
            actions: [
              {
                name: 'stamp',
                type: 'record',
                operator: 'update',
                props: { table: 'tickets', data: { stamped: 'x' } },
              },
            ],
          },
        ],
      }
      expect(validateRecordEventLoops(config)).toEqual([])
    })
  })
})
