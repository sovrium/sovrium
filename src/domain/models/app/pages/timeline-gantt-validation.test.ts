/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateTimelineGantts } from './timeline-gantt-validation'

const tables = [
  {
    name: 'jobs',
    fields: [
      { name: 'title', type: 'single-line-text' },
      { name: 'owner', type: 'single-line-text' },
      { name: 'estimate', type: 'integer' },
      { name: 'capacity', type: 'lookup' },
    ],
  },
]

const appWith = (props: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  tables,
  pages: [
    {
      name: 'plan',
      components: [
        {
          type: 'container',
          children: [{ type: 'timeline', dataSource: { table: 'jobs' }, props, ...extra }],
        },
      ],
    },
  ],
})

const base = { startField: 'starts_on', groupBy: 'owner' }

describe('validateTimelineGantts', () => {
  test('accepts a timeline without the Gantt keys', () => {
    expect(validateTimelineGantts(appWith(base))).toBe(true)
  })

  test('accepts a count summary with no field', () => {
    expect(validateTimelineGantts(appWith({ ...base, summary: { function: 'count' } }))).toBe(true)
  })

  test('refuses a sum with no field, naming the page and the function', () => {
    expect(validateTimelineGantts(appWith({ ...base, summary: { function: 'sum' } }))).toBe(
      'Page "plan": a timeline summary of sum needs a field'
    )
  })

  test('refuses a field that is not a number field', () => {
    expect(
      validateTimelineGantts(appWith({ ...base, summary: { function: 'max', field: 'title' } }))
    ).toBe(
      'Page "plan": a timeline summary reads "title", which is not a number field of table "jobs"'
    )
  })

  test('refuses a field the table does not declare', () => {
    expect(
      validateTimelineGantts(appWith({ ...base, summary: { function: 'sum', field: 'ghost' } }))
    ).toBe(
      'Page "plan": a timeline summary reads "ghost", which is not a number field of table "jobs"'
    )
  })

  test('accepts a lookup capacity on a grouped utilization', () => {
    const summary = { function: 'utilization', field: 'estimate', capacityField: 'capacity' }
    expect(validateTimelineGantts(appWith({ ...base, summary }))).toBe(true)
  })

  test('refuses a utilization without a capacityField or without a groupBy', () => {
    const sentence = 'Page "plan": a timeline utilization needs a capacityField and a groupBy'
    expect(
      validateTimelineGantts(
        appWith({ ...base, summary: { function: 'utilization', field: 'estimate' } })
      )
    ).toBe(sentence)
    expect(
      validateTimelineGantts(
        appWith({
          startField: 'starts_on',
          summary: { function: 'utilization', field: 'estimate', capacityField: 'capacity' },
        })
      )
    ).toBe(sentence)
  })

  test('refuses a critical path without showDependencies', () => {
    expect(validateTimelineGantts(appWith({ ...base, criticalPath: true }))).toBe(
      'Page "plan": a timeline\'s criticalPath needs showDependencies'
    )
    expect(
      validateTimelineGantts(appWith({ ...base, criticalPath: true, showDependencies: true }))
    ).toBe(true)
  })

  test('ignores a timeline with no table binding', () => {
    const app = {
      tables,
      pages: [{ name: 'rail', components: [{ type: 'timeline', props: { criticalPath: true } }] }],
    }
    expect(validateTimelineGantts(app)).toBe(true)
  })
})
