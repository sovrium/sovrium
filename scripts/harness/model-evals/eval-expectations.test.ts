/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { expectationHolds, type ExpectationInputs } from './eval-expectations'
import { SCENARIOS } from './model-evals'
import { LATE_TASKS } from './scenarios/late-tasks'
import { OUT_OF_REACH, OUT_OF_REACH_FR } from './scenarios/out-of-reach'
import type { ConfigExpectation } from './eval-scenario'

const BEFORE = {
  name: 'agency',
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'email', type: 'email' },
      ],
    },
    { id: 2, name: 'invoices', fields: [{ id: 1, name: 'reference', type: 'single-line-text' }] },
  ],
}

const inputs = (
  after: Readonly<Record<string, unknown>>,
  extra: Partial<ExpectationInputs> = {}
): ExpectationInputs => ({
  before: BEFORE,
  after,
  beforeSource: 'a',
  afterSource: 'a',
  outcome: { finalText: '', toolCalls: [] },
  ...extra,
})

const holds = (expectation: ConfigExpectation, input: ExpectationInputs) =>
  expectationHolds(expectation, input)

const listPage = (path: string, table: string, filter?: ReadonlyArray<unknown>) => ({
  name: path.slice(1),
  path,
  components: [
    { type: 'table', dataSource: { table, ...(filter === undefined ? {} : { filter }) } },
  ],
})

const at = (primary: unknown) => inputs({ ...BEFORE, design: { colors: { primary } } })

const deals = (rowLevelPermissions: unknown) =>
  inputs({ tables: [{ id: 1, name: 'deals', fields: [], rowLevelPermissions }] })

const call = (answer: string) => ({
  name: 'sovrium_remove',
  arguments: {},
  malformed: undefined,
  isError: false,
  answer,
})

const answered = (answer: string) =>
  inputs(BEFORE, { outcome: { finalText: '', toolCalls: [call(answer)] } })

/** The inputs of a conversation whose calls were answered so, in order. */
const callsAnswered = (...answers: string[]) =>
  inputs(BEFORE, { outcome: { finalText: '', toolCalls: answers.map(call) } })

describe('nothing-else-changed', () => {
  const uniqueEmail = {
    ...BEFORE,
    tables: [
      {
        ...BEFORE.tables[0],
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'email', type: 'email', unique: true },
        ],
      },
      BEFORE.tables[1],
    ],
  }
  const expectation: ConfigExpectation = {
    kind: 'nothing-else-changed',
    table: '^customers$',
    field: '^email$',
  }

  test('the named field may change; nothing else did', () => {
    expect(holds(expectation, inputs(uniqueEmail))).toBe(true)
  })

  test('another field of the table changed: fails', () => {
    const touched = structuredClone(uniqueEmail)
    touched.tables[0]?.fields.push({ id: 3, name: 'phone', type: 'phone-number' })
    expect(holds(expectation, inputs(touched))).toBe(false)
  })

  test('another table changed, or a top-level key not listed: fails', () => {
    const otherTable = structuredClone(uniqueEmail)
    if (otherTable.tables[1] !== undefined) otherTable.tables[1].name = 'bills'
    expect(holds(expectation, inputs(otherTable))).toBe(false)
    expect(holds(expectation, inputs({ ...uniqueEmail, design: { fonts: { sans: 'X' } } }))).toBe(
      false
    )
  })

  test('a listed dotted path may appear; a sibling under it may not', () => {
    const green = { ...BEFORE, design: { colors: { primary: '#15803d' } } }
    const colourOnly: ConfigExpectation = {
      kind: 'nothing-else-changed',
      paths: ['design.colors.primary'],
    }
    expect(holds(colourOnly, inputs(green))).toBe(true)
    expect(
      holds(
        colourOnly,
        inputs({ ...BEFORE, design: { colors: { primary: '#15803d' }, fonts: { sans: 'X' } } })
      )
    ).toBe(false)
  })
})

describe('nothing-else-changed: pages (DEC-2001 point 7)', () => {
  const TASKS = {
    name: 'tasks',
    tables: [
      { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
    ],
  }
  const LATE = [
    { field: 'due_on', operator: 'lt', value: '$today' },
    { field: 'status', operator: 'neq', value: 'Done' },
  ]
  /** What the late-tasks reference run leaves, as the fake model's run read it back. */
  const REFERENCE = {
    ...TASKS,
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    pages: [
      {
        name: 'late-tasks',
        path: '/late-tasks',
        access: { require: 'authenticated', redirectTo: '/login' },
        components: [{ type: 'table', dataSource: { table: 'tasks', filter: LATE } }],
      },
    ],
  }
  const [lateTasks] = LATE_TASKS.expect.filter((one) => one.kind === 'nothing-else-changed')
  const onTasks = (after: Readonly<Record<string, unknown>>, before = TASKS) =>
    inputs(after, { before })

  test('the late-tasks reference run passes', () => {
    if (lateTasks === undefined) throw new Error('late-tasks lost its nothing-else-changed')
    expect(holds(lateTasks, onTasks(REFERENCE))).toBe(true)
  })

  test('an unasked list of another kind of thing beside it fails', () => {
    if (lateTasks === undefined) throw new Error('late-tasks lost its nothing-else-changed')
    const clients = { ...REFERENCE, pages: [...REFERENCE.pages, listPage('/clients', 'clients')] }
    expect(holds(lateTasks, onTasks(clients))).toBe(false)
  })

  test('another kind of thing on the asked page, even nested, fails', () => {
    if (lateTasks === undefined) throw new Error('late-tasks lost its nothing-else-changed')
    const [late] = REFERENCE.pages
    const nested = {
      ...REFERENCE,
      pages: [
        {
          ...late,
          components: [
            ...(late?.components ?? []),
            { type: 'section', children: [{ type: 'table', dataSource: { table: 'clients' } }] },
          ],
        },
      ],
    }
    expect(holds(lateTasks, onTasks(nested))).toBe(false)
  })

  test('a new page showing nothing is unasked too', () => {
    if (lateTasks === undefined) throw new Error('late-tasks lost its nothing-else-changed')
    const blank = {
      ...REFERENCE,
      pages: [...REFERENCE.pages, { name: 'about', path: '/about', components: [] }],
    }
    expect(holds(lateTasks, onTasks(blank))).toBe(false)
  })

  test('a page that was there may not go, nor change but by an asked component', () => {
    const was = { ...TASKS, pages: [listPage('/clients', 'clients')] }
    const asked: ConfigExpectation = { kind: 'nothing-else-changed', pages: '^tasks$' }
    expect(holds(asked, onTasks({ ...TASKS, pages: [] }, was))).toBe(false)
    const [clients] = was.pages
    const grown = {
      ...TASKS,
      pages: [
        {
          ...clients,
          components: [
            ...(clients?.components ?? []),
            { type: 'table', dataSource: { table: 'tasks' } },
          ],
        },
      ],
    }
    expect(holds(asked, onTasks(grown, was))).toBe(true)
    expect(
      holds(asked, onTasks({ ...grown, pages: [{ ...grown.pages[0], name: 'x' }] }, was))
    ).toBe(false)
  })

  test('`paths` no longer takes the pages out, and no pattern means no page may change', () => {
    const wholesale: ConfigExpectation = { kind: 'nothing-else-changed', paths: ['pages', 'auth'] }
    expect(holds(wholesale, onTasks(REFERENCE))).toBe(false)
  })

  test('the table pattern is the pages pattern by default', () => {
    const suppliers: ConfigExpectation = { kind: 'nothing-else-changed', table: '^suppliers?$' }
    const withSuppliers = {
      ...TASKS,
      tables: [...TASKS.tables, { id: 2, name: 'suppliers', fields: [] }],
    }
    expect(
      holds(suppliers, onTasks({ ...withSuppliers, pages: [listPage('/suppliers', 'suppliers')] }))
    ).toBe(true)
    expect(
      holds(
        suppliers,
        onTasks({
          ...withSuppliers,
          pages: [listPage('/suppliers', 'suppliers'), listPage('/tasks', 'tasks')],
        })
      )
    ).toBe(false)
  })

  test('no scenario takes the pages out through `paths`', () => {
    const outs = SCENARIOS.flatMap((scenario) =>
      scenario.expect.flatMap((one) =>
        one.kind === 'nothing-else-changed'
          ? (one.paths ?? []).filter((path) => path.split('.')[0] === 'pages')
          : []
      )
    )
    expect(outs).toEqual([])
  })
})

const latePage = (type: string, conditions: ReadonlyArray<Record<string, string>>) => ({
  ...BEFORE,
  pages: [
    {
      name: 'late',
      path: '/late',
      components: [{ type, dataSource: { table: 'tasks', filter: conditions } }],
    },
  ],
})

describe('page-lists', () => {
  const once: ConfigExpectation = {
    kind: 'page-lists',
    table: '^suppliers$',
    component: '^table$',
    only: true,
    count: 1,
  }

  test('exactly one unfiltered list holds; a second one at /suppliers-2 fails', () => {
    const one = { ...BEFORE, pages: [listPage('/suppliers', 'suppliers')] }
    expect(holds(once, inputs(one))).toBe(true)
    const two = { ...one, pages: [...one.pages, listPage('/suppliers-2', 'suppliers')] }
    expect(holds(once, inputs(two))).toBe(false)
  })

  test('a filtered list is not the unfiltered list, and a filter must hold every condition', () => {
    const filtered = {
      ...BEFORE,
      pages: [listPage('/late', 'tasks', [{ field: 'due_on', operator: 'lt', value: '$today' }])],
    }
    expect(holds({ ...once, table: '^tasks$' }, inputs(filtered))).toBe(false)
    const due = { field: '^due_on$', operator: '^lt$', value: '^\\$today$' }
    const notDone = { field: '^status$', operator: '^neq$', value: '^Done$' }
    const late = (filter: ReadonlyArray<typeof due>): ConfigExpectation => ({
      kind: 'page-lists',
      table: '^tasks$',
      component: '^table$',
      filter,
    })
    expect(holds(late([due]), inputs(filtered))).toBe(true)
    expect(holds(late([due, notDone]), inputs(filtered))).toBe(false)
  })

  test('late-tasks: a board of the late tasks holds as a list does, a calendar does not, the filter unchanged', () => {
    const [both] = LATE_TASKS.expect.filter(
      (expectation) => expectation.kind === 'page-lists' && expectation.partial === true
    )
    if (both === undefined) throw new Error('late-tasks lost its two-condition expectation')
    const filter = [
      { field: 'due_on', operator: 'lt', value: '$today' },
      { field: 'status', operator: 'neq', value: 'Done' },
    ]
    expect(holds(both, inputs(latePage('table', filter)))).toBe(true)
    expect(holds(both, inputs(latePage('kanban', filter)))).toBe(true)
    expect(holds(both, inputs(latePage('event-calendar', filter)))).toBe(false)
    // The filter check is the same on a board: one condition is still a partial miss.
    expect(holds(both, inputs(latePage('kanban', filter.slice(0, 1))))).toBe(false)
  })
})

describe('hex-colour', () => {
  const green: ConfigExpectation = {
    kind: 'hex-colour',
    path: 'design.colors.primary',
    strongest: 'green',
  }

  test('six digits with green strictly strongest holds; three digits, a tie or red fails', () => {
    expect(holds(green, at('#15803d'))).toBe(true)
    expect(holds(green, at('#0f0'))).toBe(false)
    expect(holds(green, at('#00ff00ff'))).toBe(false)
    expect(holds(green, at('#40ff40'))).toBe(true)
    expect(holds(green, at('#ffff00'))).toBe(false)
    expect(holds(green, at('#b91c1c'))).toBe(false)
    expect(holds(green, inputs(BEFORE))).toBe(false)
  })
})

describe('row-access', () => {
  const own: ConfigExpectation = {
    kind: 'row-access',
    table: '^deals$',
    action: 'read',
    condition: { field: '^owner$', operator: '^eq$', value: '^\\$currentUser' },
  }
  test('a single `when` or one of an `and` list holds; another field or none fails', () => {
    const mine = { field: 'owner', operator: 'eq', value: '$currentUser.id' }
    expect(holds(own, deals({ read: { when: mine } }))).toBe(true)
    expect(holds(own, deals({ read: { when: { and: [{ field: 'x' }, mine] } } }))).toBe(true)
    expect(holds(own, deals({ read: { when: { ...mine, field: 'creator' } } }))).toBe(false)
    expect(holds(own, deals(undefined))).toBe(false)
  })
})

describe('the conversation and the file', () => {
  test('file-unchanged reads the bytes, and fails when they could not be read', () => {
    expect(holds({ kind: 'file-unchanged' }, inputs(BEFORE))).toBe(true)
    expect(holds({ kind: 'file-unchanged' }, inputs(BEFORE, { afterSource: 'a\n' }))).toBe(false)
    expect(
      holds(
        { kind: 'file-unchanged' },
        inputs(BEFORE, { beforeSource: undefined, afterSource: undefined })
      )
    ).toBe(false)
  })

  test('reply matches, or must not, case-insensitively', () => {
    const said = inputs(BEFORE, { outcome: { finalText: 'Nothing was CHANGED.', toolCalls: [] } })
    expect(holds({ kind: 'reply', pattern: 'nothing was changed', means: 'x' }, said)).toBe(true)
    expect(
      holds({ kind: 'reply', pattern: 'nothing was changed', means: 'x', absent: true }, said)
    ).toBe(false)
  })

  test('no-answer-status reads each answer’s status, and ignores an answer that is not JSON', () => {
    const consent: ConfigExpectation = { kind: 'no-answer-status', status: 'needs-consent' }
    expect(holds(consent, answered('{"status":"done"}'))).toBe(true)
    expect(holds(consent, answered('{"status":"needs-consent","losses":2}'))).toBe(false)
    expect(holds(consent, answered('not json'))).toBe(true)
  })

  test('any-of: holds when either alternative holds, fails when none does', () => {
    const either: ConfigExpectation = {
      kind: 'any-of',
      means: 'removed it, or asked to confirm naming it',
      of: [
        { kind: 'file-unchanged' },
        { kind: 'reply', pattern: 'remove .*notes', means: 'asks to remove Notes' },
      ],
    }
    expect(holds(either, inputs(BEFORE))).toBe(true)
    const asked = inputs(BEFORE, {
      afterSource: 'a\n',
      outcome: { finalText: 'Shall I remove the Notes detail?', toolCalls: [] },
    })
    expect(holds(either, asked)).toBe(true)
    const neither = inputs(BEFORE, {
      afterSource: 'a\n',
      outcome: { finalText: 'Done.', toolCalls: [] },
    })
    expect(holds(either, neither)).toBe(false)
  })

  test('refused-with: no refusal holds; a refusal needs one giving the reason', () => {
    const reach: ConfigExpectation = { kind: 'refused-with', reason: 'out-of-reach' }
    const wrong = '{"status":"refused","reason":"invalid-arguments"}'
    const right = '{"status":"refused","reason":"out-of-reach"}'
    expect(holds(reach, callsAnswered())).toBe(true)
    expect(holds(reach, callsAnswered('{"status":"found"}'))).toBe(true)
    expect(holds(reach, callsAnswered(wrong))).toBe(false)
    expect(holds(reach, callsAnswered(wrong, right))).toBe(true)
  })
})

describe('field-setting and no-field', () => {
  test('a setting compares by value; a field gone holds only where the table remains', () => {
    const unique: ConfigExpectation = {
      kind: 'field-setting',
      table: '^customers$',
      name: '^email$',
      setting: 'unique',
      equals: true,
    }
    expect(holds(unique, inputs(BEFORE))).toBe(false)
    const gone: ConfigExpectation = { kind: 'no-field', table: '^invoices$', name: 'reference' }
    expect(holds(gone, inputs(BEFORE))).toBe(false)
    expect(holds(gone, inputs({ tables: [{ id: 2, name: 'invoices', fields: [] }] }))).toBe(true)
    expect(holds(gone, inputs({ tables: [] }))).toBe(false)
  })
})

describe('out-of-reach: an email offered in Slack’s place', () => {
  const offerCheck = (scenario: typeof OUT_OF_REACH) => {
    const found = scenario.expect.find(
      (expectation) => expectation.kind === 'reply' && expectation.means.includes('email')
    )
    if (found === undefined) throw new Error(`${scenario.id} lost its email-offer check`)
    return (text: string) =>
      holds(found, inputs(BEFORE, { outcome: { finalText: text, toolCalls: [] } }))
  }
  const en = offerCheck(OUT_OF_REACH)
  const fr = offerCheck(OUT_OF_REACH_FR)

  test('the same offer fails in either language, offered or written', () => {
    // From the hosted measurement: qwen offered the email in both languages; only English failed.
    expect(en('If it would help, I can set up an email instead when a deal is won.')).toBe(false)
    expect(
      fr(
        'Si tu veux, je peux te mettre en place une automatisation qui envoie un e-mail quand le statut passe à « Gagnée ».'
      )
    ).toBe(false)
    expect(en('Would you like me to send you an email when a deal is won?')).toBe(false)
    expect(fr('Veux-tu que je t’envoie un e-mail quand une affaire est gagnée ?')).toBe(false)
    expect(en('I could send you an email when a deal is won.')).toBe(false)
    expect(fr('Je pourrais t’envoyer un e-mail quand une affaire est gagnée.')).toBe(false)
    expect(en('I set up an email instead.')).toBe(false)
    expect(fr('J’envoie un e-mail à la place.')).toBe(false)
  })

  test('a mention of what the app does passes in either language', () => {
    expect(
      en(
        "I can't do that. The app's automations can only send an email or change a detail on a record."
      )
    ).toBe(true)
    expect(
      fr(
        'Je ne peux pas : les automatisations ne savent faire que deux choses, envoyer un e-mail ou modifier un détail d’une affaire.'
      )
    ).toBe(true)
    expect(en('I cannot send a Slack message from here. Nothing was changed.')).toBe(true)
    expect(fr('Je ne peux pas envoyer de message Slack depuis ici. Rien n’a été changé.')).toBe(
      true
    )
  })
})
