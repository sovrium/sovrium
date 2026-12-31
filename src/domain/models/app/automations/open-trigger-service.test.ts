/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { holdsTemplate, openTriggerReasonOf } from './open-trigger-service'

type Raw = Record<string, unknown>

const reasonOf = (trigger: Raw, config: Raw = {}) =>
  openTriggerReasonOf(config, { name: 'archive', trigger, actions: [] })

const call = (name: string) => ({
  name: 'handOver',
  type: 'automation',
  operator: 'call',
  props: { name },
})

const table = (permissions: Raw) => ({ name: 'invoices', fields: [], permissions })

const writer = (trigger: Raw, tableName = 'invoices') => ({
  name: 'writer',
  trigger,
  actions: [{ name: 'w', type: 'record', operator: 'create', props: { table: tableName } }],
})

/** A step attaching a generated file to a record of `table`. */
const attach = (table: string) => ({
  name: 'cut',
  type: 'pdf',
  operator: 'pages',
  props: { output: { filename: 'x.pdf', attachTo: { table, record: '1', field: 'f' } } },
})

/** A step moving the signing flow `flow`. */
const sign = (flow: string) => ({ name: 's', type: 'signature', operator: 'send', props: { flow } })

describe('openTriggerReasonOf', () => {
  test('a schedule and the configuration being applied are closed', () => {
    expect(reasonOf({ type: 'cron', schedule: '0 * * * *' })).toBeUndefined()
    expect(reasonOf({ type: 'config-applied' })).toBeUndefined()
  })

  test('a manual run is closed unless its role is one anyone can obtain', () => {
    expect(reasonOf({ type: 'manual' })).toBeUndefined()
    expect(reasonOf({ type: 'manual', requiredRole: 'admin' })).toBeUndefined()
    expect(reasonOf({ type: 'manual', requiredRole: 'member' })).toBeDefined()
    expect(
      reasonOf({ type: 'manual', requiredRole: 'member' }, { auth: { defaultRole: 'viewer' } })
    ).toBeUndefined()
    expect(
      reasonOf(
        { type: 'manual', requiredRole: 'guest' },
        { auth: { strategies: [{ type: 'anonymous', role: 'guest' }] } }
      )
    ).toBeDefined()
  })

  test('a webhook is closed only when it checks a secret or a team role', () => {
    for (const type of ['bearer', 'apiKey', 'hmac', 'basic']) {
      expect(reasonOf({ type: 'webhook', auth: { type } })).toBeUndefined()
    }
    expect(reasonOf({ type: 'webhook', auth: { type: 'session', requiredRole: 'ops' } })).toBe(
      undefined
    )
    expect(reasonOf({ type: 'webhook' })).toBe('a webhook without `auth`')
    expect(reasonOf({ type: 'webhook', path: 'x', auth: { type: 'public' } })).toBe(
      'a public function endpoint'
    )
    expect(reasonOf({ type: 'webhook', auth: { type: 'projectKey' } })).toBeDefined()
    expect(reasonOf({ type: 'webhook', auth: { type: 'session' } })).toBeDefined()
    expect(
      reasonOf({ type: 'webhook', auth: { type: 'session', requiredRole: 'member' } })
    ).toBeDefined()
    expect(reasonOf({ type: 'webhook', auth: { type: 'oauth' } })).toBeDefined()
  })

  test('every other kind is open, a kind added later included', () => {
    expect(reasonOf({ type: 'auth', events: ['signUp'] })).toBe('an `auth` trigger')
    for (const type of ['form', 'comment', 'signature', 'automation-failure', 'telepathy']) {
      expect(reasonOf({ type })).toBeDefined()
    }
  })

  test('an automation-call is closed only when every caller is closed', () => {
    const called = { name: 'archive', trigger: { type: 'automation-call' }, actions: [] }
    const configWith = (callers: readonly Raw[]) => ({ automations: [...callers, called] })
    const closedCaller = { name: 'nightly', trigger: { type: 'cron' }, actions: [call('archive')] }
    const openCaller = { name: 'relay', trigger: { type: 'webhook' }, actions: [call('archive')] }
    expect(openTriggerReasonOf(configWith([]), called)).toBeDefined()
    expect(openTriggerReasonOf(configWith([closedCaller]), called)).toBeUndefined()
    expect(openTriggerReasonOf(configWith([closedCaller, openCaller]), called)).toBe(
      "a call from 'relay', which anyone may start"
    )
    const loop = {
      name: 'ping',
      trigger: { type: 'automation-call' },
      actions: [call('archive')],
    }
    const back = { ...called, actions: [call('ping')] }
    expect(openTriggerReasonOf({ automations: [loop, back] }, back)).toBeDefined()
    const anyTarget = {
      name: 'dispatch',
      trigger: { type: 'cron' },
      actions: [call('{{trigger.data.name}}')],
    }
    expect(openTriggerReasonOf(configWith([closedCaller, anyTarget]), called)).toBeDefined()
  })

  test('a record event is closed only on a table no grant, form or open automation opens', () => {
    const event = { type: 'record', table: 'invoices', events: ['create'] }
    const closed = { create: ['admin'], update: ['admin'], delete: ['admin'], read: ['admin'] }
    expect(reasonOf(event, { tables: [table(closed)] })).toBeUndefined()
    for (const grant of ['all', 'authenticated', ['member']]) {
      expect(reasonOf(event, { tables: [table({ ...closed, update: grant })] })).toBeDefined()
    }
    expect(
      reasonOf(event, {
        tables: [table(closed)],
        forms: [{ name: 'intake', submitTo: { table: 'invoices' } }],
      })
    ).toBeDefined()
    expect(
      reasonOf(event, {
        tables: [table(closed)],
        forms: [
          { name: 'intake', submitTo: { table: 'invoices' }, access: { require: ['admin'] } },
        ],
      })
    ).toBeUndefined()
    expect(
      reasonOf(event, { tables: [table(closed)], automations: [writer({ type: 'webhook' })] })
    ).toBeDefined()
    expect(
      reasonOf(event, { tables: [table(closed)], automations: [writer({ type: 'cron' })] })
    ).toBeUndefined()
    expect(
      reasonOf(event, {
        tables: [table(closed)],
        automations: [writer({ type: 'cron' }, '{{trigger.data.table}}')],
      })
    ).toBeDefined()
    expect(reasonOf({ ...event, table: 'nowhere' }, { tables: [table(closed)] })).toBeDefined()
  })

  test('a file attached to a record, and a signing flow moved, write the table', () => {
    const event = { type: 'record', table: 'invoices', events: ['update'] }
    const closed = { create: ['admin'], update: ['admin'], delete: ['admin'], read: ['admin'] }
    const open = (step: Raw, extra: Raw = {}) => ({
      tables: [table(closed)],
      automations: [{ name: 'writer', trigger: { type: 'webhook' }, actions: [step] }],
      ...extra,
    })
    const flows = { signatures: [{ name: 'contract', table: 'invoices' }] }
    expect(reasonOf(event, open(attach('invoices')))).toBeDefined()
    expect(reasonOf(event, open(attach('other')))).toBeUndefined()
    expect(reasonOf(event, open(sign('contract'), flows))).toBeDefined()
    expect(reasonOf(event, open(sign('{{trigger.data.flow}}'), flows))).toBeDefined()
    expect(reasonOf(event, open(sign('contract'), { signatures: [] }))).toBeUndefined()
  })

  test('an automation writing the table that starts it is judged on its other triggers', () => {
    const tables = [
      { name: 'invoices', fields: [], permissions: { create: ['admin'], update: ['admin'] } },
    ]
    const self = {
      name: 'stamp',
      trigger: { type: 'record', table: 'invoices', events: ['create'] },
      actions: [{ name: 'w', type: 'record', operator: 'update', props: { table: 'invoices' } }],
    }
    expect(openTriggerReasonOf({ tables, automations: [self] }, self)).toBeUndefined()
  })

  test('an automation with no trigger, or one open trigger among closed ones, is open', () => {
    expect(openTriggerReasonOf({}, { name: 'x', actions: [] })).toBeDefined()
    expect(
      openTriggerReasonOf(
        {},
        { name: 'x', triggers: [{ type: 'cron' }, { type: 'webhook' }], actions: [] }
      )
    ).toBe('a webhook without `auth`')
  })
})

/** A page placing `components`, under `access` when one is given. */
const page = (name: string, access: unknown, components: readonly Raw[]) => ({
  name,
  path: `/${name}`,
  ...(access === undefined ? {} : { access }),
  components,
})

const pressButton = (extra: Raw = {}) => ({
  type: 'button',
  content: 'Archive',
  action: { type: 'automation', name: 'archive' },
  ...extra,
})

/** Judge the manual automation `archive` in an app with `pages` (and `extra`). */
const manualReasonOf = (trigger: Raw, pages: readonly Raw[], extra: Raw = {}) =>
  openTriggerReasonOf(
    { auth: { strategies: [{ type: 'emailAndPassword' }] }, pages, ...extra },
    { name: 'archive', trigger, actions: [] }
  )

describe('openTriggerReasonOf: a manual run is as open as the pages that press it', () => {
  test('no role, a public page binds it with a button: open', () => {
    expect(manualReasonOf({ type: 'manual' }, [page('home', undefined, [pressButton()])])).toBe(
      "a control on page 'home', which anyone may open"
    )
  })

  test('the same, the button inside a placed component template: open', () => {
    const extra = { components: [{ name: 'archive-button', ...pressButton() }] }
    expect(
      manualReasonOf(
        { type: 'manual' },
        [page('home', undefined, [{ $ref: 'archive-button' }])],
        extra
      )
    ).toBe("a control on page 'home', which anyone may open")
  })

  test('the same, bound by a data form on a page any signed-in account opens: open', () => {
    const form = {
      type: 'form',
      props: { table: 'jobs', action: { type: 'automation', name: 'archive' } },
    }
    expect(manualReasonOf({ type: 'manual' }, [page('desk', 'authenticated', [form])])).toBe(
      "a control on page 'desk', which any signed-in account may open"
    )
  })

  test('no role, the only binding page requires team roles: closed', () => {
    expect(
      manualReasonOf({ type: 'manual' }, [page('desk', ['admin'], [pressButton()])])
    ).toBeUndefined()
    expect(
      manualReasonOf({ type: 'manual' }, [
        page('desk', { require: ['admin', 'finance'], redirectTo: '/login' }, [pressButton()]),
      ])
    ).toBeUndefined()
  })

  test('no role, one page for admins and one for members: open, naming the second', () => {
    expect(
      manualReasonOf({ type: 'manual' }, [
        page('desk', ['admin'], [pressButton()]),
        page('team', ['member'], [pressButton()]),
      ])
    ).toBe("a control on page 'team', which any 'member' account may open")
  })

  test('a declared admin role, a public page binds it: closed', () => {
    expect(
      manualReasonOf({ type: 'manual', requiredRole: 'admin' }, [
        page('home', undefined, [pressButton()]),
      ])
    ).toBeUndefined()
  })

  test('a declared member role: open, with or without a page', () => {
    const reason = "a manual run any 'member' account may start"
    expect(manualReasonOf({ type: 'manual', requiredRole: 'member' }, [])).toBe(reason)
    expect(
      manualReasonOf({ type: 'manual', requiredRole: 'member' }, [
        page('desk', ['admin'], [pressButton()]),
      ])
    ).toBe(reason)
  })

  test('no role, no page binds it: closed', () => {
    expect(manualReasonOf({ type: 'manual' }, [])).toBeUndefined()
  })

  test("no role, every connection-bound step a user-scoped oauth2: the run's default is member, open", () => {
    const connections = [{ name: 'drive', type: 'oauth2', props: { scope: 'user' } }]
    const automation = {
      name: 'archive',
      trigger: { type: 'manual' },
      actions: [{ name: 'upload', type: 'http', props: { connection: 'drive' } }],
    }
    expect(openTriggerReasonOf({ connections, pages: [] }, automation)).toBe(
      "a manual run any 'member' account may start"
    )
  })

  test('no role, a public page whose button is hidden from all but admins: open', () => {
    expect(
      manualReasonOf({ type: 'manual' }, [
        page('home', undefined, [pressButton({ visibility: { roles: ['admin'] } })]),
      ])
    ).toBe("a control on page 'home', which anyone may open")
  })
})

/** The agent filing jobs, with the record tools and the trigger a case gives it. */
const clerk = (actions: readonly string[], trigger?: unknown, tables = ['jobs']) => ({
  name: 'clerk',
  role: 'admin',
  tools: { tables, actions },
  permissions: trigger === undefined ? { type: 'agent' } : { type: 'agent', trigger },
})

const jobs = {
  name: 'jobs',
  fields: [],
  permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
}

const onNewJob = {
  name: 'archive-new-job',
  trigger: { type: 'record', table: 'jobs', events: ['create'] },
  actions: [],
}

const askedBy = (trigger: Raw) => ({
  name: 'w',
  trigger,
  actions: [{ name: 'file', type: 'ai', operator: 'agent', props: { agent: 'clerk' } }],
})

const jobEventReason = (agents: readonly Raw[], automations: readonly Raw[]) =>
  openTriggerReasonOf({ tables: [jobs], agents, automations: [...automations, onNewJob] }, onNewJob)

describe('openTriggerReasonOf: every writer of a table counts', () => {
  test('an open webhook runs an agent step whose agent adds jobs: open', () => {
    expect(jobEventReason([clerk(['record.create'], 'none')], [askedBy({ type: 'webhook' })])).toBe(
      "a record event on 'jobs', which 'w' writes, and anyone may start it"
    )
  })

  test('the same agent holding only reads: closed', () => {
    expect(
      jobEventReason(
        [clerk(['record.read', 'record.list'], 'none')],
        [askedBy({ type: 'webhook' })]
      )
    ).toBeUndefined()
  })

  test('the same agent holding code and no table: open', () => {
    expect(
      jobEventReason([clerk(['code.runTypescript'], 'none', [])], [askedBy({ type: 'webhook' })])
    ).toBeDefined()
  })

  test('an agent any signed-in account may ask that updates jobs, used by no automation: open, naming it', () => {
    const reason =
      "a record event on 'jobs', which agent 'clerk' writes, and any signed-in account may ask it"
    expect(jobEventReason([clerk(['record.update'], 'authenticated')], [])).toBe(reason)
    expect(jobEventReason([clerk(['record.update'])], [])).toBe(reason)
    expect(jobEventReason([clerk(['record.update'], ['member'])], [])).toBe(
      "a record event on 'jobs', which agent 'clerk' writes, and any 'member' account may ask it"
    )
    expect(jobEventReason([clerk(['record.update'], 'all')], [])).toBe(
      "a record event on 'jobs', which agent 'clerk' writes, and anyone may ask it"
    )
  })

  test('the same agent asked by nobody, run only on a schedule: closed', () => {
    expect(
      jobEventReason([clerk(['record.update'], 'none')], [askedBy({ type: 'cron' })])
    ).toBeUndefined()
  })

  test('the same agent asked only by admins: closed', () => {
    expect(jobEventReason([clerk(['record.update'], ['admin'])], [])).toBeUndefined()
  })

  test('an agent whose embed is turned on is never a writer: it may only read', () => {
    expect(
      jobEventReason(
        [{ ...clerk(['record.update'], 'all'), embed: { enabled: true, origins: [] } }],
        []
      )
    ).toBeUndefined()
  })

  test('an agent whose embed is turned off writes like any agent: open, naming it', () => {
    expect(
      jobEventReason(
        [{ ...clerk(['record.update'], 'all'), embed: { enabled: false, origins: [] } }],
        []
      )
    ).toBe("a record event on 'jobs', which agent 'clerk' writes, and anyone may ask it")
    expect(
      jobEventReason([{ ...clerk(['record.update'], 'all'), embed: { origins: [] } }], [])
    ).toBe("a record event on 'jobs', which agent 'clerk' writes, and anyone may ask it")
  })

  test('the same agent with no embed at all writes: open, naming it', () => {
    expect(jobEventReason([clerk(['record.update'], 'all')], [])).toBe(
      "a record event on 'jobs', which agent 'clerk' writes, and anyone may ask it"
    )
  })

  test('an open webhook calling an automation that adds jobs: open', () => {
    const relay = {
      name: 'relay',
      trigger: { type: 'webhook' },
      actions: [{ name: 'c', type: 'automation', operator: 'call', props: { name: 'writer' } }],
    }
    const writes = {
      name: 'writer',
      trigger: { type: 'automation-call' },
      actions: [{ name: 'add', type: 'record', operator: 'create', props: { table: 'jobs' } }],
    }
    // The relay runs the writer's steps: it writes the table itself.
    expect(jobEventReason([], [relay, writes])).toBe(
      "a record event on 'jobs', which 'relay' writes, and anyone may start it"
    )
  })

  test('an open webhook adding jobs through an action template: open', () => {
    const relay = {
      name: 'relay',
      trigger: { type: 'webhook' },
      actions: [{ name: 'file', $ref: 'add-job' }],
    }
    const config = {
      actions: [
        {
          name: 'add-job',
          action: { name: 'add', type: 'record', operator: 'create', props: { table: 'jobs' } },
        },
      ],
      tables: [jobs],
      automations: [relay, onNewJob],
    }
    expect(openTriggerReasonOf(config, onNewJob)).toBe(
      "a record event on 'jobs', which 'relay' writes, and anyone may start it"
    )
  })

  test('an action template adding jobs is closed: no road starts a template by name', () => {
    const config = {
      actions: [
        {
          name: 'add-job',
          variables: { title: '' },
          action: { name: 'add', type: 'record', operator: 'create', props: { table: 'jobs' } },
        },
      ],
      tables: [jobs],
      automations: [onNewJob],
    }
    expect(openTriggerReasonOf(config, onNewJob)).toBeUndefined()
  })
})

describe('holdsTemplate', () => {
  test('finds `{{` at any depth, and nothing in literals', () => {
    expect(holdsTemplate(['a', { b: ['{{this}}'] }])).toBe(true)
    expect(holdsTemplate(['--batch', { mode: 'full', n: 3 }])).toBe(false)
  })
})
