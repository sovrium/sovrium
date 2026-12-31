/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { deletionPlanOf, storedLinksOf } from './account-purge-link-order'

const link = (column: string, table: string) => ({ column, table })

describe('deletionPlanOf', () => {
  test('a table linking to another is swept before it, whatever the config order', () => {
    const plan = deletionPlanOf([
      { name: 'registrations', links: [] },
      { name: 'attendees', links: [link('registration', 'registrations')] },
    ])
    expect(plan.groups).toEqual([['attendees'], ['registrations']])
  })

  test('a chain is swept from its last child to its root', () => {
    const plan = deletionPlanOf([
      { name: 'projects', links: [] },
      { name: 'tasks', links: [link('project', 'projects')] },
      { name: 'checklist', links: [link('task', 'tasks')] },
    ])
    expect(plan.groups).toEqual([['checklist'], ['tasks'], ['projects']])
  })

  test('unlinked tables keep the config order', () => {
    const plan = deletionPlanOf([
      { name: 'notes', links: [] },
      { name: 'contacts', links: [] },
    ])
    expect(plan.groups).toEqual([['notes'], ['contacts']])
  })

  test('a link to the table itself is left to the one delete statement', () => {
    const plan = deletionPlanOf([{ name: 'tasks', links: [link('parent', 'tasks')] }])
    expect(plan.groups).toEqual([['tasks']])
  })

  test('the tables of a cycle are deleted together, no link emptied first', () => {
    const plan = deletionPlanOf([
      { name: 'credit_notes', links: [link('invoice', 'invoices')] },
      { name: 'invoices', links: [link('credit_note', 'credit_notes')] },
    ])
    expect(plan.groups).toEqual([['credit_notes', 'invoices']])
  })

  test('a cycle of three waits for the table linking into it, and goes before its target', () => {
    const plan = deletionPlanOf([
      { name: 'clients', links: [] },
      { name: 'a', links: [link('to_b', 'b'), link('client', 'clients')] },
      { name: 'b', links: [link('to_c', 'c')] },
      { name: 'c', links: [link('to_a', 'a')] },
      { name: 'notes', links: [link('about', 'b')] },
    ])
    expect(plan.groups).toEqual([['notes'], ['a', 'b', 'c'], ['clients']])
  })

  test('a link to a table the erasure does not sweep orders nothing', () => {
    const plan = deletionPlanOf([{ name: 'attendees', links: [link('event', 'events')] }])
    expect(plan.groups).toEqual([['attendees']])
  })
})

describe('storedLinksOf', () => {
  test('keeps the relationship columns a table stores, not the reverse or junction ones', () => {
    expect(
      storedLinksOf([
        { name: 'registration', type: 'relationship', relatedTable: 'registrations' },
        {
          name: 'attendees',
          type: 'relationship',
          relatedTable: 'attendees',
          relationType: 'one-to-many',
        },
        { name: 'tags', type: 'relationship', relatedTable: 'tags', relationType: 'many-to-many' },
        { name: 'title', type: 'single-line-text' },
      ])
    ).toEqual([{ column: 'registration', table: 'registrations' }])
  })
})
