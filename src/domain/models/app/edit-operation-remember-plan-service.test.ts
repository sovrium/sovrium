/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import { planRemember } from './edit-operation-remember-plan-service'
import type { EditPlan, PlanInput } from './edit-operation-plan-service'
import type { Glossary } from './glossary'

const input = (text: string): PlanInput => {
  const parsed = Bun.YAML.parse(text) as { readonly glossary?: Glossary }
  return {
    text,
    parts: { ...readAppParts(parsed), glossary: parsed.glossary },
    roles: ['admin', 'member', 'viewer'],
    signIn: true,
  }
}

const STUDIO = `name: atelier
tables:
  - id: 1
    name: clients
    labelPlural: Clients
    fields:
      - { id: 1, name: company, type: single-line-text }
  - id: 2
    name: invoices
    labelPlural: Invoices
    fields:
      - { id: 1, name: due_date, type: date }
`

const glossaryOf = (plan: EditPlan): unknown => {
  if (plan.kind !== 'write') throw new Error(`expected a write, got ${JSON.stringify(plan)}`)
  return (Bun.YAML.parse(plan.content) as { readonly glossary?: unknown }).glossary
}

const statusOf = (plan: EditPlan): string => (plan.kind === 'answer' ? plan.result.status : 'write')

const said = (plan: EditPlan): string => (plan.kind === 'write' ? plan.summary : '')

describe('planRemember', () => {
  test('adds the glossary with the word, standing for the table by its stored name', () => {
    const plan = planRemember(input(STUDIO), {
      term: 'Customer',
      meaning: 'Someone who has bought from us',
      for: 'Clients',
      avoid: ['client'],
    })
    expect(glossaryOf(plan)).toEqual([
      {
        term: 'Customer',
        meaning: 'Someone who has bought from us',
        table: 'clients',
        avoid: ['client'],
      },
    ])
    if (plan.kind === 'write') {
      expect(plan.summary.startsWith('Remembered Customer')).toBe(true)
      expect(plan.unseen).toBe(true)
      expect(plan.content.startsWith(STUDIO.trimEnd())).toBe(true)
    }
  })

  test('names a detail with its kind of thing, and a rule about nothing in particular', () => {
    const detail = planRemember(input(STUDIO), {
      term: 'Deadline',
      for: 'Due date',
      in: 'Invoices',
    })
    expect(glossaryOf(detail)).toEqual([{ term: 'Deadline', table: 'invoices', field: 'due_date' }])
    const rule = planRemember(input(STUDIO), { rule: 'A quote is valid for thirty days' })
    expect(glossaryOf(rule)).toEqual([{ rule: 'A quote is valid for thirty days' }])
  })

  test('says a rule is not enforced, naming what would hold it', () => {
    const rule = planRemember(input(STUDIO), { rule: 'A quote is valid for thirty days' })
    const summary = rule.kind === 'write' ? rule.summary : ''
    expect(summary).toMatch(/^Remembered the rule/)
    expect(summary).toContain('The app does not enforce it: change')
    expect(summary).toContain('set_access')
    const term = planRemember(input(STUDIO), { term: 'Deadline', for: 'Due date', in: 'Invoices' })
    expect(term.kind === 'write' ? term.summary : '').not.toContain('enforce')
  })

  test('says a word, a rule or one forgotten is a note for assistants, which changes nothing', () => {
    expect(said(planRemember(input(STUDIO), { term: 'VIP', meaning: 'Pays on time' }))).toBe(
      'Remembered VIP: Pays on time. This is a note for assistants, which the app does not apply. Nothing people see in the app changes.'
    )
    expect(said(planRemember(input(STUDIO), { rule: 'No invoice on Sundays' }))).toBe(
      'Remembered the rule: No invoice on Sundays. This is a note for assistants. The app does not enforce it: change (unique, required, default) on a detail, or set_access, would. Nothing people see in the app changes.'
    )
    const withWord = `${STUDIO}glossary:\n  - { term: Customer, table: clients }\n`
    expect(said(planRemember(input(withWord), { term: 'Customer', forget: true }))).toBe(
      'Forgot Customer. It was a note for assistants. Nothing people see in the app changes.'
    )
  })

  test('replaces a word said again, keeping its first spelling', () => {
    const withWord = `${STUDIO}glossary:\n  - { term: Customer, meaning: Old, table: clients }\n`
    const plan = planRemember(input(withWord), {
      term: 'customers',
      meaning: 'New',
      for: 'Clients',
    })
    expect(glossaryOf(plan)).toEqual([{ term: 'Customer', meaning: 'New', table: 'clients' }])
  })

  test('answers done with nothing written for the same rule again', () => {
    const withRule = `${STUDIO}glossary:\n  - { rule: No invoice on Sundays, table: invoices }\n`
    const plan = planRemember(input(withRule), { rule: 'no invoice on  sundays', for: 'Invoices' })
    expect(statusOf(plan)).toBe('done')
  })

  test('forgets an entry, removing the key with the last one', () => {
    const withWord = `${STUDIO}glossary:\n  - { term: Customer, table: clients }\n`
    const plan = planRemember(input(withWord), { term: 'Customer', forget: true })
    if (plan.kind !== 'write') throw new Error('expected a write')
    expect(plan.content).toBe(STUDIO)
  })

  test('refuses to forget what it does not hold, offering what it holds', () => {
    const withWord = `${STUDIO}glossary:\n  - { term: Customer, table: clients }\n`
    const plan = planRemember(input(withWord), { term: 'Supplier', forget: true })
    if (plan.kind !== 'answer' || plan.result.status !== 'refused')
      throw new Error('expected a refusal')
    expect(plan.result.reason).toBe('not-found')
    expect(plan.result.summary).toContain('Customer')
  })

  test('refuses both a word and a rule, neither, a bare word, and an unknown target', () => {
    const refusals = [
      planRemember(input(STUDIO), { term: 'Quote', rule: 'Valid for thirty days' }),
      planRemember(input(STUDIO), { meaning: 'Valid for thirty days' }),
      planRemember(input(STUDIO), { term: 'Quote' }),
      planRemember(input(STUDIO), { term: 'Quote', for: 'Quotes' }),
    ]
    expect(refusals.map(statusOf)).toEqual(['refused', 'refused', 'refused', 'refused'])
  })

  test('adds to, replaces in and removes from a glossary written on one line', () => {
    const held = `${STUDIO}"glossary": [{ term: Customer, table: clients }, { rule: 'Old, one' }] # words\n`
    const added = planRemember(input(held), { rule: 'No invoice on Sundays' })
    expect(glossaryOf(added)).toEqual([
      { term: 'Customer', table: 'clients' },
      { rule: 'Old, one' },
      { rule: 'No invoice on Sundays' },
    ])
    const replaced = planRemember(input(held), { term: 'Customer', meaning: 'New', for: 'Clients' })
    expect(glossaryOf(replaced)).toEqual([
      { term: 'Customer', meaning: 'New', table: 'clients' },
      { rule: 'Old, one' },
    ])
    const removed = planRemember(input(held), { term: 'Customer', forget: true })
    expect(glossaryOf(removed)).toEqual([{ rule: 'Old, one' }])
    expect(removed.kind === 'write' ? removed.content : '').toContain('# words')
  })

  test('refuses a glossary it cannot place safely', () => {
    const elsewhere = `${STUDIO}glossary: { $ref: ./glossary.yaml }\n`
    const plan = planRemember(
      { ...input(STUDIO), text: elsewhere },
      { rule: 'No invoice on Sundays' }
    )
    expect(statusOf(plan)).toBe('refused')
  })
})
