/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import { frenchOf, inBoth } from './edit-operation-loss-words-service'
import { planRemove } from './edit-operation-remove-plan-service'
import type { EditPlan, PlanInput } from './edit-operation-plan-service'

const TEXT = `name: atelier
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text }
  - id: 2
    name: invoices
    fields:
      - { id: 1, name: reference, label: Reference, type: single-line-text }
      - { id: 2, name: client, label: Client, type: relationship, relatedTable: clients, relationType: many-to-one }
      - { id: 3, name: purchase_order, label: Purchase order, type: single-line-text }
pages:
  - name: invoices
    path: /invoices
    components:
      - type: table
        dataSource:
          table: invoices
        columns:
          - { field: reference, label: Reference }
          - { field: purchase_order, label: Purchase order }
automations:
  - name: thank-the-client
    trigger: { type: database, params: { table: invoices, events: [create] } }
    actions:
      - { name: send_email, type: email, operator: send, props: { to: a@b-co.example, subject: Hi, body: Hi } }
`

const inputOf = (text: string): PlanInput => ({
  text,
  parts: readAppParts(Bun.YAML.parse(text)),
  roles: ['admin', 'member', 'viewer'],
  signIn: true,
})

const INPUT = inputOf(TEXT)

/** The plan once its counts are read as `counts`. */
const counted = (plan: EditPlan, counts: readonly (number | undefined)[]): EditPlan =>
  plan.kind === 'count' ? plan.then(counts) : plan

const parsed = (plan: EditPlan): Readonly<Record<string, unknown>> => {
  expect(plan.kind).toBe('write')
  return plan.kind === 'write' ? (Bun.YAML.parse(plan.content) as Record<string, unknown>) : {}
}

/** The names left in one list of the app. */
const names = (plan: EditPlan, key: string): readonly string[] =>
  (parsed(plan)[key] as readonly { readonly name: string }[]).map(({ name }) => name)

describe('remove', () => {
  test('a detail no record holds goes, with the column showing it', () => {
    const plan = counted(planRemove(INPUT, { thing: 'Purchase order', in: 'Invoices' }), [0, 0])
    const app = parsed(plan) as {
      tables: { fields: { name: string }[] }[]
      pages: { components: { columns: { field: string }[] }[] }[]
    }
    expect(app.tables[1]?.fields.map((field) => field.name)).toEqual(['reference', 'client'])
    expect(app.pages[0]?.components[0]?.columns.map((column) => column.field)).toEqual([
      'reference',
    ])
    expect(plan.kind === 'write' ? plan.stakes : 'none').toBeUndefined()
  })

  test('a detail holding blank text alone goes unasked, its kind of thing letting it go', () => {
    const plan = counted(planRemove(INPUT, { thing: 'Purchase order', in: 'Invoices' }), [0, 1])
    const app = parsed(plan) as { tables: { allowDestructive?: boolean }[] }
    expect(app.tables[1]?.allowDestructive).toBe(true)
    expect(plan.kind === 'write' && plan.summary).toStartWith(
      'Removed Purchase order from Invoices; no invoice held one.'
    )
    const stakes = plan.kind === 'write' ? plan.stakes : undefined
    expect(stakes?.losses).toEqual([expect.objectContaining({ count: 0 })])
  })

  test('a detail two records hold is asked first, counting them', () => {
    const plan = counted(planRemove(INPUT, { thing: 'Purchase order', in: 'Invoices' }), [2])
    expect(plan.kind === 'write' ? plan.stakes?.losses : []).toEqual([
      { ...inBoth('Purchase order of 2 invoices', 'Purchase order de 2 invoices'), count: 2 },
    ])
    expect(
      (parsed(plan) as { tables: { allowDestructive?: boolean }[] }).tables[1]?.allowDestructive
    ).toBe(true)
  })

  test('a detail whose records nobody could count is said so, in both languages', () => {
    const plan = counted(planRemove(INPUT, { thing: 'Purchase order', in: 'Invoices' }), [
      undefined,
    ])
    const [loss] = plan.kind === 'write' ? (plan.stakes?.losses ?? []) : []
    expect(loss?.what).toBe('Purchase order of an unknown number of invoices')
    expect(loss && frenchOf(loss)).toBe('Purchase order d’un nombre inconnu de invoices')
  })

  test('a kind of thing with no record yet is still asked first, naming it', () => {
    const plan = counted(
      planRemove(inputOf(TEXT.replace(/^ {6}- \{ id: 2, name: client,.*\n/m, '')), {
        thing: 'Clients',
      }),
      [0]
    )
    const stakes = plan.kind === 'write' ? plan.stakes : undefined
    expect(stakes?.always).toBe(true)
    expect(stakes?.losses).toEqual([expect.objectContaining({ count: 0 })])
    expect(stakes?.summary).toContain('Clients')
    expect(stakes?.losses.map(frenchOf)).toEqual(['Clients, où rien n’est encore enregistré'])
  })

  test('a kind of thing that holds records is refused before any question, with their number', () => {
    const alone = inputOf(TEXT.replace(/^ {6}- \{ id: 2, name: client,.*\n/m, ''))
    const plan = counted(counted(planRemove(alone, { thing: 'Clients' }), [2]), [2])
    expect(plan).toMatchObject({ kind: 'answer', result: { reason: 'database-would-refuse' } })
    expect(plan.kind === 'answer' ? plan.result.summary : '').toContain('holds 2 clients.')
    const trashed = counted(counted(planRemove(alone, { thing: 'Clients' }), [1]), [0])
    expect(trashed.kind === 'answer' ? trashed.result.summary : '').toBe(
      "Clients cannot go while the app holds 1 client in the trash. Delete it for good first; the manual's Soft Delete and Restore page says how. Or keep Clients and remove its page alone, then call again. Nothing was changed."
    )
  })

  test('a kind of thing another links to is refused with the call removing the link', () => {
    const plan = planRemove(INPUT, { thing: 'Clients' })
    expect(plan).toMatchObject({ result: { reason: 'missing-prerequisite' } })
    expect(plan.kind === 'answer' ? plan.result.summary : '').toContain('"thing": "Client"')
  })

  test('a name a page and a kind of thing share is refused, showing the page by its address', () => {
    const plan = planRemove(INPUT, { thing: 'Invoices' })
    expect(plan).toMatchObject({ result: { reason: 'ambiguous-name' } })
    expect(plan.kind === 'answer' ? plan.result.summary : '').toContain('"thing": "/invoices"')
    const page = parsed(planRemove(INPUT, { thing: '/invoices' })) as { pages?: unknown[] }
    expect(page.pages).toBeUndefined()
  })

  test('an automation goes by the name it was given', () => {
    const plan = planRemove(INPUT, { thing: 'Thank the client' })
    expect(plan.kind === 'write' ? plan.changed : []).toEqual([
      { kind: 'automation', name: 'Thank the client' },
    ])
    expect((parsed(plan) as { automations?: unknown[] }).automations).toBeUndefined()
  })

  test('a name the app has nowhere is refused, naming the details by their kind of thing', () => {
    const plan = planRemove(INPUT, { thing: 'bon de commande' })
    expect(plan).toMatchObject({ result: { reason: 'unknown-name' } })
    const result = plan.kind === 'answer' ? plan.result : undefined
    expect(result?.summary).toContain('Invoices have Reference, Client, Purchase order.')
    expect(result?.status === 'refused' ? result.suggestions?.[0] : '').toBe('Purchase order')
  })

  describe('by an address, or a word only a page shows', () => {
    const WITH_FORM = inputOf(
      `${TEXT}  - name: other
    trigger: { type: manual }
    actions: []
forms:
  - name: enquiry
    title: Ask us
    submitTo: { table: clients }
  - { name: placed, path: /placed, submitTo: { table: clients } }
`.replace(
        'pages:\n',
        `pages:
  - name: purchases
    path: /bought
    meta: { title: Supplier bills }
    components: [{ type: form, formRef: placed }]
  - { name: purchases-2, path: /bought-2, meta: { title: Twice }, components: [] }
  - { name: purchases-3, path: /bought-3, meta: { title: Twice }, components: [] }
`
      )
    )
    test('a form goes by its address, what it collected kept', () => {
      const plan = planRemove(WITH_FORM, { thing: '/forms/enquiry' })
      expect(names(plan, 'forms')).toEqual(['placed'])
      expect(names(plan, 'tables')).toEqual(['clients', 'invoices'])
      expect(plan.kind === 'write' ? plan.summary : '').toContain('Removed the form Ask us')
    })

    test('a form a page shows stays until that page goes', () => {
      expect(planRemove(WITH_FORM, { thing: '/placed' })).toMatchObject({
        result: { reason: 'missing-prerequisite', summary: expect.stringContaining('"/bought"') },
      })
    })

    test('an address the app has nowhere is refused', () => {
      expect(planRemove(WITH_FORM, { thing: '/nowhere' })).toMatchObject({
        result: { reason: 'unknown-name' },
      })
    })

    test('a page goes by the title it shows, and by its name with "page" beside it', () => {
      expect(names(planRemove(WITH_FORM, { thing: 'Supplier bills' }), 'pages')).not.toContain(
        'purchases'
      )
      expect(names(planRemove(WITH_FORM, { thing: 'the invoices page' }), 'pages')).not.toContain(
        'invoices'
      )
    })

    test('two pages of the same name are told apart by their addresses', () => {
      expect(planRemove(WITH_FORM, { thing: 'Twice' })).toMatchObject({
        result: { reason: 'ambiguous-name', suggestions: ['/bought-2', '/bought-3'] },
      })
    })
  })
})
