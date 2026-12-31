/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateGlossaryReferences, type GlossaryCheckedApp } from './glossary-validation'
import type { GlossaryEntry } from './glossary'

const APP: GlossaryCheckedApp = {
  auth: { roles: [{ name: 'manager' }] },
  tables: [
    { name: 'clients', fields: [{ name: 'company' }] },
    { name: 'invoices', fields: [{ name: 'due_date' }] },
  ],
  pages: [{ name: 'invoices' }],
  forms: [{ name: 'contact' }],
}

const issuesOf = (entries: readonly GlossaryEntry[], app: GlossaryCheckedApp = APP) =>
  validateGlossaryReferences({ ...app, glossary: entries })

describe('validateGlossaryReferences', () => {
  test('passes a glossary whose every word stands for something the app has', () => {
    expect(
      issuesOf([
        { term: 'Customer', table: 'clients', avoid: ['client'] },
        { term: 'Deadline', table: 'invoices', field: 'due_date' },
        { term: 'Billing', page: 'invoices' },
        { term: 'Enquiry', page: 'contact' },
        { term: 'Head of team', role: 'manager' },
        { term: 'Owner', role: 'admin' },
        { term: 'Quiet week', meaning: 'A slow week' },
      ])
    ).toEqual([])
    expect(validateGlossaryReferences(APP)).toEqual([])
  })

  test('refuses a target the app does not have, at its path, naming the nearest name', () => {
    const [table] = issuesOf([{ term: 'Key account', table: 'clents' }])
    expect(table?.path).toEqual(['glossary', 0, 'table'])
    expect(table?.issue).toContain('Key account')
    expect(table?.issue).toContain('"clients"')
    expect(
      issuesOf([{ term: 'Pay day', table: 'invoices', field: 'due_dat' }])[0]?.issue
    ).toContain('due_date')
    expect(issuesOf([{ term: 'Bill', page: 'invoice' }])[0]?.issue).toContain('"invoices"')
    expect(issuesOf([{ term: 'Boss', role: 'manger' }])[0]?.issue).toContain('"manager"')
  })

  test('lists what the app has when no name is near', () => {
    expect(issuesOf([{ term: 'Fleet', table: 'vehicles' }])[0]?.issue).toContain(
      'The tables it has: clients, invoices.'
    )
  })

  test('refuses a field without its table, and an entry standing for two things', () => {
    expect(issuesOf([{ term: 'Pay day', field: 'due_date' }])[0]?.path).toEqual([
      'glossary',
      0,
      'field',
    ])
    expect(issuesOf([{ term: 'Studio', table: 'clients', page: 'invoices' }])[0]?.issue).toContain(
      'two things'
    )
  })

  test('refuses an entry that says nothing beyond its word', () => {
    expect(issuesOf([{ term: 'Retainer' }])[0]?.issue).toContain('says nothing')
  })

  test('refuses a role in an app nobody signs in to', () => {
    const [issue] = issuesOf([{ term: 'Owner', role: 'admin' }], { tables: [] })
    expect(issue?.issue).toContain('nobody signs in')
  })

  test('refuses the same term twice, ignoring case and number, at the later one', () => {
    const [issue] = issuesOf([
      { term: 'Customer', table: 'clients' },
      { term: 'customers', table: 'clients' },
    ])
    expect(issue?.path).toEqual(['glossary', 1, 'term'])
    expect(issue?.issue).toContain('"customers"')
  })

  test("refuses an avoided word that is another entry's term", () => {
    const [issue] = issuesOf([
      { term: 'Job', table: 'clients' },
      { term: 'Session', table: 'clients', avoid: ['jobs'] },
    ])
    expect(issue?.path).toEqual(['glossary', 1, 'avoid', 0])
    expect(issue?.issue).toContain('"jobs"')
  })

  test('accepts a rule about a table the app has, and a rule about nothing in particular', () => {
    expect(
      issuesOf([
        { rule: 'We never invoice on a Sunday', table: 'invoices' },
        { rule: 'A quote is valid for thirty days' },
      ])
    ).toEqual([])
  })

  test('refuses a rule about a table the app does not have, naming the nearest one', () => {
    const [issue] = issuesOf([{ rule: 'We never invoice on a Sunday', table: 'invoice' }])
    expect(issue?.path).toEqual(['glossary', 0, 'table'])
    expect(issue?.issue).toContain('rule "We never invoice on a Sunday" is about the table')
    expect(issue?.issue).toContain('"invoices"')
  })

  test('refuses an entry that is both a word and a rule, naming the word', () => {
    const [issue] = issuesOf([{ term: 'Retainer', rule: 'Billed on the first of the month' }])
    expect(issue?.path).toEqual(['glossary', 0, 'rule'])
    expect(issue?.issue).toContain('"Retainer"')
  })

  test('leaves rules out of the duplicate-term and avoided-word checks', () => {
    expect(issuesOf([{ term: 'Job', table: 'clients' }, { rule: 'Job' }])).toEqual([])
  })
})
