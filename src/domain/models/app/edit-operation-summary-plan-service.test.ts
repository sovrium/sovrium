/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import { planAddSummary } from './edit-operation-summary-plan-service'
import type { EditPlan, PlanInput } from './edit-operation-plan-service'
import type { AddSummaryArguments } from '@/domain/models/api/config'

const TEXT = `name: atelier
tables:
  - id: 1
    name: deals
    fields:
      - { id: 1, name: name, label: Name, type: single-line-text }
      - { id: 2, name: amount, label: Amount, type: currency, currency: EUR }
      - { id: 3, name: stage, label: Stage, type: single-select, options: [Open, Won, Lost] }
      - { id: 4, name: closed_on, label: Closed on, type: date }
pages:
  - name: sales
    path: /sales
    components:
      - type: table
        dataSource:
          table: deals
`

const inputOf = (text: string, signIn = true): PlanInput => ({
  text,
  parts: readAppParts(Bun.YAML.parse(text)),
  roles: ['admin', 'member', 'viewer'],
  signIn,
})

const INPUT = inputOf(TEXT)

type Page = { readonly name: string; readonly path: string; readonly components: unknown[] }

const pagesOf = (plan: EditPlan): readonly Page[] => {
  expect(plan.kind).toBe('write')
  return plan.kind === 'write' ? (Bun.YAML.parse(plan.content) as { pages: Page[] }).pages : []
}

const answered = (plan: EditPlan) => {
  expect(plan.kind).toBe('answer')
  return plan.kind === 'answer' ? plan.result : undefined
}

describe('planAddSummary', () => {
  test('a count with a condition is a figure on a new Dashboard for signed-in people', () => {
    const plan = planAddSummary(INPUT, {
      entity: 'Deals',
      show: 'count',
      if: [{ detail: 'Stage', is: 'equal-to', value: 'open' }],
      title: 'Open deals',
    })
    expect(pagesOf(plan)[1]).toEqual({
      name: 'dashboard',
      path: '/dashboard',
      access: { require: 'authenticated', redirectTo: '/login' },
      components: [
        {
          type: 'kpi',
          label: 'Open deals',
          dataSource: {
            table: 'deals',
            filter: [{ field: 'stage', operator: 'eq', value: 'Open' }],
          },
          kpiAggregate: { function: 'count' },
        },
      ],
    } as never)
    expect(plan.kind === 'write' ? plan.changed : []).toEqual([
      { kind: 'page', name: 'Dashboard', showMe: '/dashboard' },
    ])
  })

  test('the Dashboard is reused once made, and the same figure twice changes nothing', () => {
    const first = planAddSummary(INPUT, { entity: 'Deals', show: 'total', of: 'Amount' })
    const made = inputOf(first.kind === 'write' ? first.content : '')
    const second = planAddSummary(made, {
      entity: 'Deals',
      show: 'average',
      of: 'Amount',
      if: [{ detail: 'Closed on', is: 'before', value: 'today' }],
    })
    const dashboard = pagesOf(second).find((page) => page.name === 'dashboard')
    expect(dashboard?.components).toHaveLength(2)
    expect(dashboard?.components[1]).toMatchObject({
      dataSource: { filter: [{ field: 'closed_on', operator: 'lt', value: '$today' }] },
      kpiAggregate: { function: 'avg', field: 'amount' },
      kpiFormat: { type: 'currency', options: { currency: 'EUR' } },
    })
    expect(
      answered(planAddSummary(made, { entity: 'Deals', show: 'total', of: 'Amount' }))
    ).toMatchObject({ status: 'done', changed: [] })
  })

  test('by a date is a bar per month on the page named, beside what it shows', () => {
    const plan = planAddSummary(INPUT, {
      entity: 'Deals',
      show: 'total',
      of: 'Amount',
      by: 'Closed on',
      title: 'Won per month',
      page: 'Sales',
    })
    expect(pagesOf(plan)[0]?.components[1]).toMatchObject({
      type: 'chart',
      chartType: 'bar',
      chartAggregate: { function: 'sum', field: 'amount', groupBy: 'closed_on', interval: 'month' },
    })
    expect(plan.kind === 'write' ? plan.showMe : undefined).toBe('/sales')
  })

  test('by a choice is a bar per option', () => {
    const plan = planAddSummary(INPUT, {
      entity: 'Deals',
      show: 'count',
      by: 'stage',
      page: '/sales',
    })
    expect(pagesOf(plan)[0]?.components[1]).toMatchObject({
      chartAggregate: { function: 'count', groupBy: 'stage' },
    })
  })

  test('a total of text is refused naming what can be totalled', () => {
    const result = answered(planAddSummary(INPUT, { entity: 'Deals', show: 'total', of: 'Name' }))
    expect(result).toMatchObject({ reason: 'invalid-arguments', suggestions: ['Amount'] })
  })

  test('where nobody signs in, no page is refused with the call that names one', () => {
    const result = answered(
      planAddSummary(inputOf(TEXT, false), { entity: 'Deals', show: 'count' })
    )
    expect(result).toMatchObject({ status: 'refused', reason: 'missing-prerequisite' })
    expect(result?.summary).toContain('"page":"Sales"')
  })

  test('a page the app lacks is an unknown name', () => {
    const result = answered(planAddSummary(INPUT, { entity: 'Deals', show: 'count', page: 'Sals' }))
    expect(result).toMatchObject({ reason: 'unknown-name', suggestions: ['Sales'] })
  })
})

/** The app once each of `calls` was made on the Sales page, one after the other. */
const showing = (...calls: readonly Partial<AddSummaryArguments>[]): PlanInput =>
  calls.reduce<PlanInput>((input, call) => {
    const plan = planAddSummary(input, summary(call))
    expect(plan.kind).toBe('write')
    return inputOf(plan.kind === 'write' ? plan.content : '')
  }, INPUT)

const summary = (call: Partial<AddSummaryArguments>): AddSummaryArguments => ({
  entity: 'Deals',
  show: 'total',
  page: 'Sales',
  ...(call.show === 'count' ? {} : { of: 'Amount' }),
  ...call,
})

const OPEN = [{ detail: 'Stage', is: 'equal-to', value: 'Open' }] as const

describe('planAddSummary, asked for a figure the page already shows', () => {
  test.each([
    ['a figure', {}, 'the figure Sales so far.'],
    ['a figure with a condition', { if: OPEN }, 'the figure Sales so far where'],
    ['a chart', { by: 'Stage' }, 'a chart of Sales so far per Stage.'],
    // It has no title in the file: neither asked title is on the page.
    [
      'a count chart',
      { show: 'count', by: 'Stage' },
      'a chart of Number of deals per Stage. Nothing was changed.',
    ],
  ] as const)('%s under another title changes nothing, and names the one there', (_, call, has) => {
    const made = showing({ ...call, title: 'Sales so far' })
    const result = answered(planAddSummary(made, summary({ ...call, title: 'The total' })))
    expect(result).toMatchObject({ status: 'done', changed: [], showMe: '/sales' })
    expect(result?.summary).toStartWith(`The page Sales already shows ${has}`)
    expect(result?.summary).toEndWith('Nothing was changed.')
    expect(result?.summary).not.toContain('The total')
  })

  test.each([
    ['another condition', { if: OPEN }],
    ['another split', { by: 'Stage' }],
    ['another computation', { show: 'average' }],
    ['a count', { show: 'count' }],
  ] as const)('%s is another figure, even under the same title', (_, call) => {
    const made = showing({ title: 'Sales so far' })
    const plan = planAddSummary(made, summary({ ...call, title: 'Sales so far' }))
    expect(pagesOf(plan)[0]?.components).toHaveLength(3)
  })

  test('another detail read, or a split by another one, is another figure', () => {
    const other = inputOf(
      showing({}, { by: 'Stage' }).text.replace(
        '      - { id: 3,',
        '      - { id: 5, name: cost, label: Cost, type: currency, currency: EUR }\n      - { id: 3,'
      )
    )
    for (const call of [{ of: 'Cost' }, { by: 'Closed on' }])
      expect(pagesOf(planAddSummary(other, summary(call)))[0]?.components).toHaveLength(4)
  })
})
