/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { findRunDeletions } from './run-deletion-service'

const tables = [{ name: 'invoices', label: 'Invoice', labelPlural: 'Invoices', fields: [] }]

const app = (automations: readonly unknown[], actions: readonly unknown[] = []) => ({
  tables,
  actions,
  automations,
})

const weekly = (step: unknown) => ({
  name: 'clear-the-paid-invoices',
  trigger: { type: 'cron', expression: 'every Monday at 8:00' },
  actions: [step],
})

const deletePaid = {
  name: 'purge',
  type: 'record',
  operator: 'delete',
  props: {
    table: 'invoices',
    filter: { conditions: [{ field: 'status', operator: 'equals', value: 'Paid' }] },
  },
}

/** A reusable action named `purge-paid` running `step`. */
const template = (step: unknown) => ({ name: 'purge-paid', action: step })

describe('findRunDeletions', () => {
  test('finds a record deletion with the equals conditions that count it', () => {
    expect(findRunDeletions({ before: undefined, candidate: app([weekly(deletePaid)]) })).toEqual([
      {
        automation: 'clear-the-paid-invoices',
        does: 'delete',
        deletes: 'records',
        table: 'invoices',
        label: 'Invoices',
        where: [{ column: 'status', value: 'Paid' }],
      },
    ])
  })

  test('cannot count a deletion by another condition, nor of a table filled from the run', () => {
    const lessThan = {
      ...deletePaid,
      operator: 'batchDelete',
      props: {
        table: 'invoices',
        filter: { conditions: [{ field: 'amount', operator: 'lessThan', value: 100 }] },
      },
    }
    const fromRun = { ...deletePaid, props: { table: '{{trigger.data.table}}' } }
    const [some, any] = findRunDeletions({
      before: undefined,
      candidate: app([weekly(lessThan), { ...weekly(fromRun), name: 'any' }]),
    })
    expect(some?.where).toBeUndefined()
    expect(any?.table).toBeUndefined()
    expect(any?.where).toBeUndefined()
  })

  test('cannot count a deletion whose condition is filled in when it runs', () => {
    const likeIt = {
      ...deletePaid,
      props: {
        table: 'invoices',
        filter: {
          conditions: [
            { field: 'status', operator: 'equals', value: '{{trigger.data.record.status}}' },
          ],
        },
      },
    }
    const [found] = findRunDeletions({ before: undefined, candidate: app([weekly(likeIt)]) })
    expect(found?.table).toBe('invoices')
    expect(found?.where).toBeUndefined()
  })

  test('finds a seed, an instance removal and a file deleted for good, uncounted', () => {
    const seed = { name: 'seed', type: 'app', operator: 'seed', props: {} }
    const remove = { name: 'drop', type: 'instance', operator: 'remove', props: { slug: 'demo' } }
    const file = { name: 'drop_file', type: 'file', operator: 'delete', props: { key: 'a.pdf' } }
    const found = findRunDeletions({
      before: undefined,
      candidate: app([
        weekly(seed),
        { ...weekly(remove), name: 'drop' },
        { ...weekly(file), name: 'file' },
      ]),
    })
    expect(found.map((each) => [each.does, each.deletes, each.label, each.where])).toEqual([
      ['delete', 'other', "the app's records a seed replaces", undefined],
      ['delete', 'other', 'an instance and its data', undefined],
      ['delete', 'other', 'stored files, for good', undefined],
    ])
  })

  test('finds an update given a filter and a batch update as changes in bulk, and a ban', () => {
    const update = { ...deletePaid, operator: 'update', props: { ...deletePaid.props, data: {} } }
    const batch = { name: 'all', type: 'record', operator: 'batchUpdate', props: { table: 'x' } }
    const ban = { name: 'ban', type: 'auth', operator: 'banUser', props: { userId: '1' } }
    const found = findRunDeletions({
      before: undefined,
      candidate: app([
        weekly(update),
        { ...weekly(batch), name: 'batch' },
        { ...weekly(ban), name: 'ban' },
      ]),
    })
    expect(found.map((each) => [each.does, each.where])).toEqual([
      ['change', [{ column: 'status', value: 'Paid' }]],
      ['change', undefined],
      ['ban', undefined],
    ])
  })

  test('finds a deletion inside a reusable action an automation uses, changed alone', () => {
    const uses = {
      name: 'clear',
      trigger: { type: 'cron', expression: 'every Monday at 8:00' },
      actions: [{ name: 'run', type: 'ref', $ref: 'purge-paid' }],
    }
    const keep = { name: 'noop', type: 'data', operator: 'set', props: {} }
    const [found] = findRunDeletions({
      before: app([uses], [template(keep)]),
      candidate: app([uses], [template(deletePaid)]),
    })
    expect(found?.automation).toBe('clear')
    expect(found?.table).toBe('invoices')
  })

  test('leaves out an unchanged automation, reordered or not, and a step changing one record', () => {
    const one = {
      name: 'one',
      type: 'record',
      operator: 'update',
      props: { table: 'invoices', id: '{{trigger.data.record.id}}', data: {} },
    }
    const reordered = {
      actions: [deletePaid],
      trigger: weekly(deletePaid).trigger,
      name: 'clear-the-paid-invoices',
    }
    expect(
      findRunDeletions({ before: app([weekly(deletePaid)]), candidate: app([reordered]) })
    ).toEqual([])
    expect(findRunDeletions({ before: undefined, candidate: app([weekly(one)]) })).toEqual([])
  })
})
