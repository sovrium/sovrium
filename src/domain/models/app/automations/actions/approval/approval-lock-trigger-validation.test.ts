/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { lockTriggerRefusalOf } from './approval-lock-trigger-validation'

type Raw = Readonly<Record<string, unknown>>

const where = "Automation 'budget-review', step 'financeReview'"
const KEYED = { type: 'apiKey', key: '$env.K', header: 'X-K' }

const membersOnly = {
  name: 'budget_lines',
  permissions: { read: ['member'], create: ['admin'], update: ['member'], delete: ['admin'] },
}

/** An app whose `budget-review` is started by `trigger`, beside `extra` automations. */
const appWith = (
  trigger: Raw,
  options: {
    readonly tables?: readonly Raw[]
    readonly forms?: readonly Raw[]
    readonly extra?: readonly Raw[]
    readonly pages?: readonly Raw[]
  } = {}
) => {
  const review = { name: 'budget-review', trigger, actions: [] }
  return {
    config: {
      tables: options.tables ?? [membersOnly],
      forms: options.forms ?? [],
      pages: options.pages ?? [],
      automations: [review, ...(options.extra ?? [])],
    },
    review,
  }
}

const caller = (name: string, trigger: Raw, callee = 'budget-review'): Raw => ({
  name,
  trigger,
  actions: [{ name: 'handOff', type: 'automation', operator: 'call', props: { name: callee } }],
})

const reasonOf = (setup: ReturnType<typeof appWith>, kind: 'tables' | 'record' = 'tables') =>
  lockTriggerRefusalOf(setup.config, setup.review, where, kind)

describe('lockTriggerRefusalOf: refused triggers', () => {
  test.each([
    [{ type: 'auth', events: ['signUp'] }, 'an `auth` trigger'],
    [{ type: 'form', form: 'intake' }, 'a `form` trigger'],
    [{ type: 'signature' }, 'a `signature` trigger'],
    [{ type: 'automation-failure' }, 'an `automation-failure` trigger'],
    [{ type: 'webhook', method: 'POST' }, 'a webhook without `auth`'],
    [{ type: 'some-later-kind' }, 'a `some-later-kind` trigger'],
  ])('%o is refused with its reason', (trigger, reason) => {
    expect(reasonOf(appWith(trigger))).toBe(
      `${where}: a request with \`tables.lock: true\` may not be raised by ${reason}, since someone who is not signed in could start it and freeze whole tables. Raise it by hand, from a record button, on a schedule, from a webhook that checks a secret or a session, or from a record or comment event on a table only signed-in accounts can write.`
    )
  })

  test('a record event on a table anyone may create, update or delete in', () => {
    const reason = "a record event on 'budget_lines', which someone who is not signed in can write"
    for (const operation of ['create', 'update', 'delete']) {
      const open = {
        ...membersOnly,
        permissions: { ...membersOnly.permissions, [operation]: 'all' },
      }
      const setup = appWith(
        { type: 'record', table: 'budget_lines', events: ['update'] },
        { tables: [open] }
      )
      expect(reasonOf(setup)).toContain(reason)
    }
  })

  test('a record event on a table a form open to everyone submits to', () => {
    const setup = appWith(
      { type: 'record', table: 'budget_lines', events: ['create'] },
      { forms: [{ name: 'intake', submitTo: { table: 'budget_lines' } }] }
    )
    expect(reasonOf(setup, 'record')).toContain(
      "`record.lock: true` may not be raised by a record event on 'budget_lines'"
    )
    expect(reasonOf(setup, 'record')).toContain('freeze a record.')
  })

  test('a comment event on a table taking guest comments', () => {
    const setup = appWith(
      { type: 'comment', table: 'budget_lines' },
      { tables: [{ ...membersOnly, comments: { guestComments: true } }] }
    )
    expect(reasonOf(setup)).toContain(
      "a comment event on 'budget_lines', which someone who is not signed in can write"
    )
  })

  test('an automation-call whose open caller is two automations up the chain', () => {
    const setup = appWith(
      { type: 'automation-call' },
      {
        extra: [
          { ...caller('middle', { type: 'automation-call' }) },
          caller('crm-handoff', { type: 'webhook' }, 'middle'),
        ],
      }
    )
    expect(reasonOf(setup)).toContain(
      "an `automation-call` from 'middle', which someone who is not signed in can start"
    )
  })
})

describe('lockTriggerRefusalOf: accepted triggers', () => {
  test.each([
    [{ type: 'manual', requiredRole: 'member' }],
    [{ type: 'cron', expression: '0 8 1 * *' }],
    [{ type: 'webhook', auth: KEYED }],
    [{ type: 'record', table: 'budget_lines', events: ['update'] }],
    [{ type: 'comment', table: 'budget_lines' }],
  ])('%o is accepted', (trigger) => {
    expect(reasonOf(appWith(trigger))).toBeUndefined()
  })

  test('a members-only form does not open its table', () => {
    const setup = appWith(
      { type: 'record', table: 'budget_lines', events: ['create'] },
      {
        forms: [
          {
            name: 'intake',
            submitTo: { table: 'budget_lines' },
            access: { require: 'authenticated' },
          },
        ],
      }
    )
    expect(reasonOf(setup)).toBeUndefined()
  })

  test('an automation-call whose callers are all accepted', () => {
    const setup = appWith(
      { type: 'automation-call' },
      {
        extra: [
          caller('quarter-close', { type: 'manual', requiredRole: 'admin' }),
          caller('monthly', { type: 'cron', expression: '0 0 1 * *' }),
        ],
      }
    )
    expect(reasonOf(setup)).toBeUndefined()
  })

  test('an automation-call no automation calls', () => {
    expect(reasonOf(appWith({ type: 'automation-call' }))).toBeUndefined()
  })

  test('a call found in a nested branch is judged', () => {
    const nested = {
      name: 'nested',
      trigger: { type: 'webhook' },
      actions: [
        {
          name: 'branch',
          type: 'flow',
          operator: 'if',
          props: { actions: [caller('x', {}).actions] },
        },
      ],
    }
    expect(reasonOf(appWith({ type: 'automation-call' }, { extra: [nested] }))).toContain(
      "from 'nested'"
    )
  })

  test('a cycle is judged on its other triggers', () => {
    const cycle = appWith(
      { type: 'automation-call' },
      {
        extra: [
          {
            name: 'loop',
            triggers: [{ type: 'automation-call' }, { type: 'cron', expression: '0 0 * * *' }],
            actions: [
              { name: 'a', type: 'automation', operator: 'call', props: { name: 'budget-review' } },
            ],
          },
        ],
      }
    )
    // `budget-review` calls `loop` back, closing the cycle
    const config = {
      ...cycle.config,
      automations: [
        {
          ...cycle.review,
          actions: [{ name: 'b', type: 'automation', operator: 'call', props: { name: 'loop' } }],
        },
        ...cycle.config.automations.slice(1),
      ],
    }
    expect(lockTriggerRefusalOf(config, config.automations[0]!, where, 'tables')).toBeUndefined()
    const openCycle = {
      ...config,
      automations: config.automations.map((automation) =>
        automation.name === 'loop'
          ? { ...automation, triggers: [{ type: 'automation-call' }, { type: 'webhook' }] }
          : automation
      ),
    }
    expect(lockTriggerRefusalOf(openCycle, openCycle.automations[0]!, where, 'tables')).toContain(
      "from 'loop'"
    )
  })
})

/** The key table of a projectKey webhook, created by whom `create` names. */
const projects = (create: unknown) => ({ name: 'projects', permissions: { create } })

/** A page pressing `budget-review` with a button, under `access` when one is given. */
const pressingPage = (access?: unknown) => ({
  name: 'review-desk',
  path: '/review',
  ...(access === undefined ? {} : { access }),
  components: [{ type: 'button', action: { type: 'automation', name: 'budget-review' } }],
})

const inFooter = (access?: unknown) => {
  const page = pressingPage(access)
  const footer = [{ type: 'container', children: page.components }]
  return { ...page, components: [{ type: 'card', footer }] }
}

/** The same app, with guest sign-in handing out the `guest` role. */
const withGuests = (setup: ReturnType<typeof appWith>) => ({
  ...setup,
  config: {
    ...setup.config,
    roles: [{ name: 'guest' }],
    auth: { strategies: [{ type: 'emailAndPassword' }, { type: 'anonymous', role: 'guest' }] },
  },
})

describe('lockTriggerRefusalOf: the roads someone signed out can take', () => {
  const advice =
    'Raise it by hand, from a record button, on a schedule, from a webhook that checks a secret or a session, or from a record or comment event on a table only signed-in accounts can write.'

  test('a public function endpoint is refused; a bearer and a role-less session webhook are accepted', () => {
    const refusal = reasonOf(appWith({ type: 'webhook', path: 'x', auth: { type: 'public' } }))
    expect(refusal).toContain('may not be raised by a public function endpoint,')
    expect(refusal).toEndWith(advice)
    expect(
      reasonOf(appWith({ type: 'webhook', auth: { type: 'bearer', token: '$env.T' } }))
    ).toBeUndefined()
    expect(reasonOf(appWith({ type: 'webhook', auth: { type: 'session' } }))).toBeUndefined()
  })

  test('a projectKey webhook is refused when anyone could mint its key, accepted when only admins write it', () => {
    const keyed = {
      type: 'webhook',
      auth: { type: 'projectKey', table: 'projects', keyField: 'key' },
    }
    expect(
      reasonOf(
        appWith(keyed, {
          tables: [membersOnly, projects(['admin'])],
          forms: [{ name: 'join', submitTo: { table: 'projects' } }],
        })
      )
    ).toContain(
      "a webhook checking a key read from table 'projects', which someone who is not signed in can write"
    )
    expect(reasonOf(appWith(keyed, { tables: [membersOnly, projects('all')] }))).toBeDefined()
    expect(reasonOf(appWith(keyed, { tables: [membersOnly, projects(['admin'])] }))).toBeUndefined()
  })

  test('a role-less manual run a public page presses is refused; a team or signed-in page is accepted', () => {
    expect(reasonOf(appWith({ type: 'manual' }, { pages: [pressingPage()] }))).toContain(
      "may not be raised by a control on page 'review-desk', which anyone may open,"
    )
    expect(
      reasonOf(appWith({ type: 'manual' }, { pages: [pressingPage(['admin'])] }))
    ).toBeUndefined()
    expect(
      reasonOf(appWith({ type: 'manual' }, { pages: [pressingPage('authenticated')] }))
    ).toBeUndefined()
  })

  test("a control in a container of a card's footer counts as one on the page", () => {
    expect(reasonOf(appWith({ type: 'manual' }, { pages: [inFooter()] }))).toContain(
      "may not be raised by a control on page 'review-desk', which anyone may open,"
    )
    expect(reasonOf(appWith({ type: 'manual' }, { pages: [inFooter(['admin'])] }))).toBeUndefined()
  })

  test('with guest sign-in, a page open to the guest role is refused, naming the role', () => {
    expect(
      reasonOf(withGuests(appWith({ type: 'manual' }, { pages: [pressingPage(['guest'])] })))
    ).toContain(
      "may not be raised by a control on page 'review-desk', which any 'guest' account may open,"
    )
  })

  test('with guest sign-in, a page open to any signed-in account is refused', () => {
    expect(
      reasonOf(withGuests(appWith({ type: 'manual' }, { pages: [pressingPage('authenticated')] })))
    ).toContain(
      "may not be raised by a control on page 'review-desk', which any signed-in account may open,"
    )
  })

  test('with guest sign-in, a record event on a table the guest role may write is refused', () => {
    const guestWritten = {
      ...membersOnly,
      permissions: { ...membersOnly.permissions, create: ['guest'] },
    }
    expect(
      reasonOf(
        withGuests(appWith({ type: 'record', table: 'budget_lines' }, { tables: [guestWritten] }))
      )
    ).toContain("a record event on 'budget_lines', which someone who is not signed in can write")
    expect(
      reasonOf(appWith({ type: 'record', table: 'budget_lines' }, { tables: [guestWritten] }))
    ).toBeUndefined()
  })

  test('with guest sign-in, a comment event on a table any signed-in account may update is refused', () => {
    const signedInWritten = {
      ...membersOnly,
      permissions: { ...membersOnly.permissions, update: 'authenticated' },
    }
    expect(
      reasonOf(
        withGuests(
          appWith({ type: 'comment', table: 'budget_lines' }, { tables: [signedInWritten] })
        )
      )
    ).toContain("a comment event on 'budget_lines', which someone who is not signed in can write")
    expect(
      reasonOf(appWith({ type: 'comment', table: 'budget_lines' }, { tables: [signedInWritten] }))
    ).toBeUndefined()
  })

  test('with guest sign-in, a page open only to admins is still accepted', () => {
    expect(
      reasonOf(withGuests(appWith({ type: 'manual' }, { pages: [pressingPage(['admin'])] })))
    ).toBeUndefined()
  })

  test('a manual run declaring the member role is accepted, even from a public page', () => {
    expect(
      reasonOf(appWith({ type: 'manual', requiredRole: 'member' }, { pages: [pressingPage()] }))
    ).toBeUndefined()
  })
})
