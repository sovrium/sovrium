/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import {
  COLOUR_WORDS,
  FRENCH_COLOUR_WORDS,
  planChange,
} from './edit-operation-change-part-plan-service'
import type { EditPlan, PlanInput } from './edit-operation-plan-service'

const TEXT = `name: atelier
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: invoices
    fields:
      - { id: 1, name: reference, label: Reference, type: single-line-text }
      - { id: 2, name: amount, label: Amount, type: currency, currency: EUR }
      - { id: 3, name: due_date, label: Due date, type: date }
pages:
  - name: invoices
    path: /invoices
    components:
      - type: table
        dataSource:
          table: invoices
        columns:
          - { field: reference, label: Ref. }
          - { field: amount, label: Amount }
automations:
  - name: thank-the-client
    trigger: { type: database, params: { table: invoices, events: [create] } }
    actions:
      - { name: send_email, type: email, operator: send, props: { to: a@b-co.example, subject: Hi, body: Hi } }
`

const INPUT: PlanInput = {
  text: TEXT,
  parts: readAppParts(Bun.YAML.parse(TEXT)),
  roles: ['admin', 'member', 'viewer'],
  signIn: true,
}

const written = (plan: EditPlan): Readonly<Record<string, unknown>> => {
  expect(plan.kind).toBe('write')
  return plan.kind === 'write' ? (Bun.YAML.parse(plan.content) as Record<string, unknown>) : {}
}

/** The relative luminance of a `#rrggbb` shade (WCAG 2). */
const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255
    return c <= 0.039_28 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0)
}

describe('change a page, an automation or the app', () => {
  test('a page shows the details said, in that order, keeping the headings it had', () => {
    const app = written(
      planChange(INPUT, {
        thing: 'Invoices',
        setting: 'details',
        value: ['Reference', 'Due date', 'Amount'],
      })
    ) as { pages: { components: { columns: unknown[] }[] }[] }
    expect(app.pages[0]?.components[0]?.columns).toEqual([
      { field: 'reference', label: 'Ref.' },
      { field: 'due_date', label: 'Due date' },
      { field: 'amount', label: 'Amount' },
    ])
  })

  test('an automation turned off is kept, not run', () => {
    const app = written(
      planChange(INPUT, { thing: 'Thank the client', setting: 'on', value: false })
    ) as { automations: { enabled?: boolean }[] }
    expect(app.automations[0]?.enabled).toBe(false)
  })

  test('the main colour is written as the design primary colour, and a short hex is refused', () => {
    const app = written(
      planChange(INPUT, { thing: 'app', setting: 'colour', value: '#1F6F50' })
    ) as {
      design: { colors: { primary: string } }
    }
    expect(app.design.colors.primary).toBe('#1f6f50')
    expect(planChange(INPUT, { thing: 'app', setting: 'colour', value: '#fff' })).toMatchObject({
      result: { reason: 'invalid-arguments' },
    })
  })

  test('a colour word draws its shade, and a word outside the list is refused naming the words', () => {
    const app = written(
      planChange(INPUT, { thing: 'app', setting: 'colour', value: ' Green ' })
    ) as { design: { colors: { primary: string } } }
    expect(app.design.colors.primary).toBe(COLOUR_WORDS['green'] ?? '')
    const refused = planChange(INPUT, { thing: 'app', setting: 'colour', value: 'chartreuse' })
    expect(refused).toMatchObject({ result: { reason: 'invalid-arguments' } })
    const summary = refused.kind === 'answer' ? refused.result.summary : ''
    for (const word of Object.keys(COLOUR_WORDS)) expect(summary).toContain(word)
    expect(summary).toContain('#rrggbb')
  })

  test('each French colour word draws the shade of its English word', () => {
    expect(Object.keys(FRENCH_COLOUR_WORDS)).toHaveLength(Object.keys(COLOUR_WORDS).length)
    for (const [french, english] of Object.entries(FRENCH_COLOUR_WORDS)) {
      const app = written(
        planChange(INPUT, { thing: 'app', setting: 'colour', value: french })
      ) as { design: { colors: { primary: string } } }
      expect(app.design.colors.primary).toBe(COLOUR_WORDS[english] ?? 'missing')
    }
  })

  test('every colour word is a shade dark enough to carry white text', () => {
    for (const shade of Object.values(COLOUR_WORDS))
      expect(1.05 / (luminance(shade) + 0.05)).toBeGreaterThanOrEqual(4.5)
  })

  test('a role is added under sign-in, stored in lowercase', () => {
    const app = written(
      planChange(INPUT, { thing: 'app', setting: 'add-role', value: 'Managers' })
    ) as {
      auth: { roles: { name: string }[] }
    }
    expect(app.auth.roles).toEqual([{ name: 'managers' }])
  })

  test('a setting another part takes names the settings of the part named', () => {
    expect(
      planChange(INPUT, { thing: 'Thank the client', setting: 'title', value: 'x' })
    ).toMatchObject({
      result: { reason: 'invalid-arguments', summary: expect.stringContaining('subject') },
    })
  })
})

const summaryOf = (plan: EditPlan): string => (plan.kind === 'answer' ? plan.result.summary : '')

describe('a setting asked of a kind of thing itself', () => {
  const PROJECTS = `name: atelier
tables:
  - id: 1
    name: projects
    label: Project
    labelPlural: Projects
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text }
      - { id: 2, name: email, label: Email, type: email }
      - { id: 3, name: phase, label: Phase, type: single-select, options: [Draft, Final] }
      - { id: 4, name: status, label: Status, type: single-select, options: [Brief, In progress] }
`
  const PROJECTS_INPUT: PlanInput = {
    text: PROJECTS,
    parts: readAppParts(Bun.YAML.parse(PROJECTS)),
    roles: [],
    signIn: false,
  }

  test('a default is shown on the choice detail offering the value sent, never the first detail', () => {
    const summary = summaryOf(
      planChange(PROJECTS_INPUT, { thing: 'Projects', setting: 'default', value: 'In progress' })
    )
    expect(summary).toContain('"thing": "Status"')
    expect(summary).toContain('"setting": "default", "value": "In progress"')
    expect(summary).not.toContain('"thing": "Title"')
  })

  test('a default no choice offers is shown on the first choice detail with its first option', () => {
    const summary = summaryOf(
      planChange(PROJECTS_INPUT, { thing: 'Projects', setting: 'default', value: 'Urgent' })
    )
    expect(summary).toContain(
      '{"thing": "Phase", "in": "Projects", "setting": "default", "value": "Draft"}'
    )
  })

  test('unique is shown on a detail that tells records apart', () => {
    const summary = summaryOf(
      planChange(PROJECTS_INPUT, { thing: 'Projects', setting: 'unique', value: true })
    )
    expect(summary).toContain('"thing": "Title"')
    expect(summary).toContain('"setting": "unique"')
  })

  test('an "in" the app lacks is answered with the kinds of thing it has', () => {
    const plan = planChange(PROJECTS_INPUT, {
      thing: 'Email',
      in: 'clients',
      setting: 'unique',
      value: true,
    })
    expect(plan).toMatchObject({
      result: { reason: 'unknown-name', suggestions: ['Projects'] },
    })
    expect(summaryOf(plan)).toContain('It has Projects')
  })

  test('unique and required read the text "true" and "false" as yes and no', () => {
    const plan = planChange(PROJECTS_INPUT, {
      thing: 'Email',
      in: 'Projects',
      setting: 'unique',
      value: 'true',
    })
    expect(plan.kind).toBe('count')
    expect(
      written(planChange(PROJECTS_INPUT, { thing: 'Email', setting: 'required', value: 'false' }))
    ).toBeDefined()
    expect(
      planChange(PROJECTS_INPUT, { thing: 'Email', setting: 'required', value: 'maybe' })
    ).toMatchObject({ result: { reason: 'invalid-arguments' } })
  })
})
