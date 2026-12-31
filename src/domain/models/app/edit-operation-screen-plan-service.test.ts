/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeAppConfigObject } from '@/application/use-cases/config/decode-app-config'
import { readAppParts } from './edit-operation-app-parts-service'
import {
  planAddEntitiesWithPages,
  planAddPage,
  planSetAccess,
  wrongWhoWords,
} from './edit-operation-screen-plan-service'
import type { EditPlan, PlanInput } from './edit-operation-plan-service'

const TEXT = `name: atelier
tables:
  - id: 1
    name: clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text }
      - { id: 2, name: email, label: Email, type: email }
  - id: 2
    name: invoices
    fields:
      - { id: 1, name: reference, label: Reference, type: single-line-text }
      - { id: 2, name: amount, label: Amount, type: currency, currency: EUR }
      - { id: 3, name: status, label: Status, type: single-select, options: [Draft, Paid] }
    permissions:
      read: authenticated
pages:
  - name: invoices
    path: /invoices
    components:
      - type: table
        dataSource:
          table: invoices
`

const inputOf = (text: string): PlanInput => ({
  text,
  parts: readAppParts(Bun.YAML.parse(text)),
  roles: ['admin', 'member', 'viewer'],
  signIn: true,
})

const INPUT = inputOf(TEXT)

/** The document a write plan would leave. */
const written = (plan: EditPlan): unknown => {
  expect(plan.kind).toBe('write')
  return plan.kind === 'write' ? Bun.YAML.parse(plan.content) : undefined
}

/** The answer a plan gives without writing. */
const answered = (plan: EditPlan) => {
  expect(plan.kind).toBe('answer')
  return plan.kind === 'answer' ? plan.result : undefined
}

describe('planSetAccess', () => {
  test('keep one detail to the roles named', () => {
    expect(
      written(
        planSetAccess(INPUT, {
          entity: 'Invoices',
          field: 'Amount',
          can: 'see',
          who: 'roles',
          roles: ['admins'],
        })
      )
    ).toMatchObject({
      tables: [
        {},
        { permissions: { read: 'authenticated', fields: [{ field: 'amount', read: ['admin'] }] } },
      ],
    })
  })

  test('set who may add a whole kind of thing', () => {
    expect(
      written(planSetAccess(INPUT, { entity: 'Clients', can: 'add', who: 'signed-in' }))
    ).toMatchObject({
      tables: [{ permissions: { create: 'authenticated' } }, {}],
    })
  })

  test('refuse a role the app does not have and a rule on adding one detail', () => {
    expect(
      answered(
        planSetAccess(INPUT, {
          entity: 'Invoices',
          field: 'Amount',
          can: 'see',
          who: 'roles',
          roles: ['managers'],
        })
      )
    ).toMatchObject({ reason: 'unknown-name', suggestions: ['admin', 'member', 'viewer'] })
    expect(
      answered(
        planSetAccess(INPUT, {
          entity: 'Invoices',
          field: 'Amount',
          can: 'delete',
          who: 'signed-in',
        })
      )
    ).toMatchObject({ reason: 'invalid-arguments' })
  })
})

describe('planAddPage', () => {
  test('add a list at a free path for signed-in members', () => {
    const plan = planAddPage(INPUT, { pattern: 'list', entity: 'Invoices' })
    expect(written(plan)).toMatchObject({
      pages: [
        {},
        {
          path: '/invoices-2',
          access: { require: 'authenticated' },
          components: [{ type: 'table' }],
        },
      ],
    })
  })

  test('add a board grouped by a choice detail, and refuse one without', () => {
    expect(written(planAddPage(INPUT, { pattern: 'board', entity: 'Invoices' }))).toMatchObject({
      pages: [{}, { components: [{ type: 'kanban', kanbanGroupBy: { field: 'status' } }] }],
    })
    expect(answered(planAddPage(INPUT, { pattern: 'board', entity: 'Clients' }))).toMatchObject({
      reason: 'missing-prerequisite',
    })
  })

  test('add a public form that sends to the kind of thing', () => {
    const app = written(planAddPage(INPUT, { pattern: 'form', entity: 'Clients', who: 'anyone' }))
    expect(app).toMatchObject({
      forms: [{ id: 1, path: '/clients', submitTo: { table: 'clients' } }],
    })
  })

  test('say what anyone can still do with a page for signed-in people', () => {
    const plan = planAddPage(INPUT, { pattern: 'list', entity: 'Invoices' })
    expect(plan.kind === 'write' && plan.openToAnyone).toBeFalsy()

    const open = inputOf(TEXT.replace('read: authenticated', 'read: all'))
    const seen = planAddPage({ ...open, signUpOpen: true }, { pattern: 'list', entity: 'Invoices' })
    expect(seen.kind === 'write' ? seen.openToAnyone : undefined).toEqual(['records', 'sign-up'])

    const forAnyone = planAddPage(
      { ...open, signUpOpen: true },
      { pattern: 'list', entity: 'Invoices', who: 'anyone' }
    )
    expect(forAnyone.kind === 'write' && forAnyone.openToAnyone).toBeFalsy()
  })

  test('write no button label, so the engine words it in the app language', () => {
    const app = written(planAddPage(INPUT, { pattern: 'form', entity: 'Clients', who: 'anyone' }))
    const [form] = (app as { forms: ReadonlyArray<Readonly<Record<string, unknown>>> }).forms
    expect(form).not.toHaveProperty('display')
  })
})

describe('an app nobody signs in to', () => {
  const NO_SIGN_IN = { ...INPUT, signIn: false }

  test('a rule for admins turns sign-in on, closed to sign-up; a role not named is refused', () => {
    const app = written(
      planSetAccess(NO_SIGN_IN, { entity: 'Invoices', can: 'see', who: 'roles', roles: ['admin'] })
    )
    expect(app).toMatchObject({
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      tables: [{}, { permissions: { read: ['admin'] } }],
    })
    expect(app).not.toHaveProperty('auth.allowSignUp')
    expect(
      answered(
        planSetAccess(NO_SIGN_IN, {
          entity: 'Invoices',
          can: 'see',
          who: 'roles',
          roles: ['manager'],
        })
      )
    ).toMatchObject({ status: 'refused', reason: 'unknown-name' })
  })

  test('a rule for signed-in people turns sign-in on; one for anyone leaves it off', () => {
    const plan = planSetAccess(NO_SIGN_IN, { entity: 'Invoices', can: 'see', who: 'signed-in' })
    expect(written(plan)).toMatchObject({ auth: { strategies: [{ type: 'emailAndPassword' }] } })
    expect(plan.kind === 'write' ? plan.summary : '').toMatch(/^Sign-in is now on/)
    expect(plan.kind === 'write' ? plan.changed[0] : undefined).toEqual({
      kind: 'sign-in',
      name: 'Sign-in',
      showMe: '/login',
    })
    const open = written(
      planSetAccess(NO_SIGN_IN, { entity: 'Invoices', can: 'see', who: 'anyone' })
    )
    expect(open).toMatchObject({ tables: [{}, { permissions: { read: 'all' } }] })
    expect(open).not.toHaveProperty('auth')
  })

  test('a page for signed-in people, the default, turns sign-in on and sends visitors to sign in', () => {
    for (const who of [undefined, 'signed-in'] as const) {
      const app = written(
        planAddPage(NO_SIGN_IN, {
          pattern: 'list',
          entity: 'Clients',
          ...(who === undefined ? {} : { who }),
        })
      )
      expect(app).toMatchObject({
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {},
          { path: '/clients', access: { require: 'authenticated', redirectTo: '/login' } },
        ],
      })
    }
    const open = written(
      planAddPage(NO_SIGN_IN, { pattern: 'list', entity: 'Clients', who: 'anyone' })
    )
    expect(open).toMatchObject({ pages: [{}, { path: '/clients' }] })
    expect(open).not.toHaveProperty('auth')
  })
})

test('a rule already so still writes sign-in, lists it alone, and never says nothing changed', () => {
  // The invoices are already kept for signed-in people; nobody signs in yet.
  const plan = planSetAccess(
    { ...INPUT, signIn: false, loginPage: '/connexion' },
    { entity: 'Invoices', can: 'see', who: 'signed-in' }
  )
  expect(written(plan)).toMatchObject({ auth: { strategies: [{ type: 'emailAndPassword' }] } })
  if (plan.kind !== 'write') return
  expect(plan.changed).toEqual([{ kind: 'sign-in', name: 'Sign-in', showMe: '/connexion' }])
  expect(plan.summary).toMatch(/^Sign-in is now on/)
  expect(plan.summary).not.toMatch(/nothing was changed/i)
  // POSITIVE CONTROL: with sign-in on, the same ask writes nothing and lists nothing.
  expect(
    answered(planSetAccess(INPUT, { entity: 'Invoices', can: 'see', who: 'signed-in' }))
  ).toMatchObject({ status: 'done', changed: [] })
})

describe('planAddEntitiesWithPages', () => {
  test('each new kind of thing gets a list page for signed-in people, the first offered', () => {
    const plan = planAddEntitiesWithPages(INPUT, {
      entities: [{ name: 'Invoice lines' }, { name: 'Projects' }],
    })
    expect(written(plan)).toMatchObject({
      pages: [
        { name: 'invoices' },
        {
          name: 'invoice-lines',
          path: '/invoice-lines',
          access: { require: 'authenticated', redirectTo: '/login' },
          components: [{ type: 'table', dataSource: { table: 'invoice_lines' } }],
        },
        { name: 'projects', path: '/projects' },
      ],
    })
    expect(plan.kind === 'write' ? plan.showMe : undefined).toBe('/invoice-lines')
    expect(plan.kind === 'write' ? plan.changed : []).toContainEqual({
      kind: 'page',
      name: 'Projects',
      showMe: '/projects',
    })
  })

  test('says that the pages open from the menu, once each has its line there', () => {
    const menu =
      'components: [{ type: sidebar, groups: [{ items: [{ label: Home, href: /home }] }] }]'
    const app = inputOf(`name: atelier\npages:\n  - { name: home, path: /home, ${menu} }\n`)
    const saying = (...names: readonly string[]): string => {
      const plan = planAddEntitiesWithPages(app, { entities: names.map((name) => ({ name })) })
      return plan.kind === 'write' ? plan.summary : ''
    }
    expect(saying('Rooms')).toEndWith(' Its list page: /rooms. It opens from the menu.')
    expect(saying('Rooms', 'Stays')).toEndWith(
      ' Their list pages: /rooms and /stays. They open from the menu.'
    )
    // An app without a menu has nothing to say of one.
    const bare = planAddEntitiesWithPages(INPUT, { entities: [{ name: 'Rooms' }] })
    expect(bare.kind === 'write' ? bare.summary : '').not.toContain('menu')
  })

  test('a page reads the name its kind of thing is stored under, its address staying plain', () => {
    const plan = planAddEntitiesWithPages(
      {
        ...INPUT,
        stored: { kind: 'read', relations: new Map(), recordedTables: [{ name: 'projects' }] },
      },
      { entities: [{ name: 'Projects' }] }
    )
    expect(written(plan)).toMatchObject({
      pages: [
        {},
        {
          name: 'projects',
          path: '/projects',
          components: [{ dataSource: { table: 'projects_2' } }],
        },
      ],
    })
  })

  test('a path already taken gets the next free one', () => {
    const empty = inputOf('name: atelier\npages:\n  - name: clients\n    path: /clients\n')
    const plan = planAddEntitiesWithPages(empty, { entities: [{ name: 'Clients' }] })
    expect(plan.kind === 'write' ? plan.showMe : undefined).toBe('/clients-2')
  })

  test('no page where nobody signs in', () => {
    const plan = planAddEntitiesWithPages(
      { ...inputOf('name: atelier\n'), signIn: false },
      { entities: [{ name: 'Rooms' }] }
    )
    expect(plan.kind === 'write' ? plan.changed : []).toEqual([{ kind: 'entity', name: 'Rooms' }])
    expect((written(plan) as { pages?: unknown }).pages).toBeUndefined()
  })
})

describe('a "who" the app does not know', () => {
  const DEALS = inputOf(`name: atelier
tables:
  - id: 1
    name: deals
    fields:
      - { id: 1, name: name, label: Name, type: single-line-text }
      - { id: 2, name: owner, label: Owner, type: user }
`)
  const SEE_DEALS = { entity: 'Deals', can: 'see' }
  const OWN_CALL =
    'set_access {"entity":"Deals","can":"see","who":"signed-in","if":[{"detail":"Owner","is":"equal-to","value":"me"}]}'

  test('hands the whole call keeping each person to their own records', () => {
    expect(wrongWhoWords(DEALS, SEE_DEALS, 'me')).toContain(`Only their own deals: ${OWN_CALL}.`)
  })

  test('hands a role of the app back as the whole roles call, keeping the action and detail sent', () => {
    expect(
      wrongWhoWords(DEALS, { ...SEE_DEALS, can: 'change', field: 'Owner' }, 'members')
    ).toContain(
      '"members" is a role: set_access {"entity":"Deals","field":"Owner","can":"change","who":"roles","roles":["member"]}.'
    )
  })

  test('adds nothing to the words on a kind of thing with no person detail', () => {
    expect(wrongWhoWords(INPUT, { entity: 'Clients', can: 'see' }, 'salesperson')).toBeUndefined()
  })

  test('roles with none named keep the roles and hand the own-records call', () => {
    const result = answered(planSetAccess(DEALS, { entity: 'Deals', can: 'see', who: 'roles' }))
    expect(result?.summary).toContain('admin, member and viewer')
    expect(result?.summary).toContain(OWN_CALL)
  })
})

/** An app that tracks clients holding `fields`, and that nobody signs in to. */
const clientsWith = (...fields: readonly string[]): PlanInput => ({
  ...inputOf(`name: atelier
tables:
  - id: 1
    name: clients
    fields:
${fields.map((field, index) => `      - { id: ${index + 1}, ${field} }`).join('\n')}
`),
  signIn: false,
})
const OWN_DATES = [
  'name: created_at, label: Created at, type: datetime',
  'name: updated_at, label: Updated at, type: date',
  'name: deleted_at, label: Deleted at, type: single-line-text',
  'name: arrived, label: Arrived, type: created-at',
]
const formOver = (input: PlanInput): EditPlan =>
  planAddPage(input, { pattern: 'form', entity: 'Clients', who: 'anyone' })

describe("planAddPage: a form over a kind of thing that holds its record's own dates", () => {
  test('ask an ordinary date, and none of the dates the engine keeps', () => {
    const app = written(
      formOver(
        clientsWith(
          'name: company, label: Company, type: single-line-text',
          ...OWN_DATES,
          'name: birthday, label: Birthday, type: date'
        )
      )
    )
    expect(decodeAppConfigObject(app)).toMatchObject({ valid: true })
    const [form] = (app as { forms: ReadonlyArray<{ readonly fields: unknown }> }).forms
    expect(form?.fields).toEqual([
      { kind: 'table-field', column: 'company' },
      { kind: 'table-field', column: 'birthday' },
    ])
  })

  test('refuse a form over a kind of thing that holds nothing else', () => {
    expect(answered(formOver(clientsWith(...OWN_DATES)))).toMatchObject({
      reason: 'missing-prerequisite',
      summary: 'Clients have no detail a person can fill in. Add one first.',
    })
  })
})
