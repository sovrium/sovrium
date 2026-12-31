/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormSchema } from '@/domain/models/app/forms/form'
import { validateAllFormsReferences } from '@/domain/models/app/forms/forms-validation'
import { ADDED_NUMBER_MIN } from '@/domain/models/app/tables/added-identity-service'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { TableSchema } from '@/domain/models/app/tables/table'
import { adaptFilloutSnapshot } from '../vendors/fillout-adapter-service'
import { adaptTallySnapshot } from '../vendors/tally-adapter-service'
import { adaptTypeformSnapshot } from '../vendors/typeform-adapter-service'
import { planForms } from './mapper-service'
import type { CanonicalForm } from '../canonical-form'

const ROOT = join(import.meta.dir, '../../../../../scripts/baselines/import-sources')
const sample = (tool: string, name: string): unknown =>
  JSON.parse(readFileSync(join(ROOT, tool, '2026-10-19', 'samples', name), 'utf-8')) as unknown

const snapshot = (form: unknown, page: unknown) =>
  new Map<string, unknown>([
    ['raw/form.json', form],
    ['raw/responses/page-0001.json', page],
  ])

const TYPEFORM = adaptTypeformSnapshot(
  snapshot(
    sample('typeform', 'form.synthetic.json'),
    sample('typeform', 'responses.synthetic.json')
  )
)
const TALLY = adaptTallySnapshot(
  snapshot(sample('tally', 'form.synthetic.json'), sample('tally', 'submissions.synthetic.json'))
)
const FILLOUT = adaptFilloutSnapshot(
  snapshot(
    sample('fillout', 'form.synthetic.json'),
    sample('fillout', 'submissions.synthetic.json')
  )
)

type Entry = Readonly<Record<string, unknown>>

const plan = planForms([TYPEFORM, TALLY, FILLOUT], { into: EMPTY_APP, maxFormId: 2 })
const formNamed = (name: string) => plan.forms.find((form) => form['name'] === name) as Entry
const fieldsOf = (form: Entry) => form['fields'] as readonly Entry[]

describe('planForms', () => {
  test('every form and responses table decodes, and every form binds to its own table', () => {
    for (const form of plan.forms) {
      expect(Schema.decodeUnknownResult(FormSchema)(form)._tag).toBe('Success')
    }
    for (const table of plan.tables) {
      expect(Schema.decodeUnknownResult(TableSchema)(table.entry)._tag).toBe('Success')
    }
    expect(
      validateAllFormsReferences({
        forms: plan.forms as never,
        tables: plan.tables.map((table) => table.entry) as never,
      })
    ).toBe(true)
    expect(plan.section.created.map((one) => [one.name, one.table])).toEqual([
      ['where-do-you-live', 'where_do_you_live_responses'],
      ['event-registration', 'event_registration_responses'],
      ['job-application', 'job_application_responses'],
    ])
    expect(plan.forms.map((form) => form['id'])).toEqual([3, 4, 5])
    const tableIds = plan.tables.map((table) => Number(table.entry['id']))
    expect(new Set(tableIds).size).toBe(3)
    expect(Math.min(...tableIds)).toBeGreaterThanOrEqual(ADDED_NUMBER_MIN)
  })

  test('groups become steps, jumps visibility, hidden fields prefill, the thank-you screen onSuccess', () => {
    const form = formNamed('where-do-you-live')
    expect((form['steps'] as readonly Entry[]).map((step) => step['title'])).toEqual([
      undefined,
      'About your city',
      undefined,
    ])
    expect(
      fieldsOf(form).filter((field) => field['visibleWhen'] !== undefined).length
    ).toBeGreaterThan(3)
    expect(form['prefill']).toEqual({
      utm_source: '$query.utm_source',
      referrer: '$query.referrer',
    })
    expect(form['onSuccess']).toEqual({
      type: 'successPage',
      title: 'Thanks for completing this typeform',
    })
    expect(fieldsOf(form)).toContainEqual({ kind: 'section', heading: 'Almost done.' })
  })

  test('what does not translate is a TODO quoting the source, never a guess', () => {
    const todos = plan.todo.filter((one) => one.target.startsWith('forms.where-do-you-live'))
    expect(todos.some((one) => one.original.includes('"score"'))).toBe(true)
    expect(plan.todo.some((one) => one.reason.includes('jumps back'))).toBe(true)
    expect(plan.unmapped).toContainEqual(
      expect.objectContaining({ domain: 'forms', kind: 'question', fallback: 'long-text' })
    )
    expect(plan.unmapped.some((one) => one.reason.includes("Fillout's API"))).toBe(true)
  })

  test('a show and a require rule become visibleWhen and requiredWhen', () => {
    const slides = fieldsOf(formNamed('event-registration')).find(
      (field) => field['column'] === 'upload_your_workshop_slides'
    )
    expect(slides?.['visibleWhen']).toBeDefined()
    expect(slides?.['requiredWhen']).toBeDefined()
  })

  test('an unconditional calculation becomes a calculation field', () => {
    const form: CanonicalForm = {
      tool: 'typeform',
      sourceId: 'f1',
      title: 'Order',
      questions: [{ sourceId: 'q1', title: 'Quantity', sourceType: 'number', required: true }],
      pages: [],
      rules: [
        {
          kind: 'calculate',
          target: 'price',
          operation: { operator: 'add', operand: { question: 'q1' } },
          raw: {},
        },
        {
          kind: 'calculate',
          target: 'price',
          operation: { operator: 'multiply', operand: { constant: 12 } },
          raw: {},
        },
      ],
      hiddenFields: [],
      variables: [{ name: 'price', initial: 0, kind: 'number' }],
      definitionInferred: false,
      responses: [],
    }
    const [entry] = planForms([form], { into: EMPTY_APP, maxFormId: 0 }).forms
    expect(fieldsOf(entry as Entry)).toContainEqual({
      kind: 'calculation',
      name: 'price',
      label: 'price',
      formula: '{{multiply (add 0 quantity) 12}}',
    })
  })
})
