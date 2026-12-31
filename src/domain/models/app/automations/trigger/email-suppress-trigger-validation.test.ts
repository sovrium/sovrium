/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  emailListChainIssue,
  emailSuppressRunIssue,
  validateEmailSuppressTriggers,
} from './email-suppress-trigger-validation'

const suppress = { name: 'recordBounce', type: 'email', operator: 'suppress', props: {} }

const appWith = (trigger: Record<string, unknown>, actions: unknown[] = [suppress]) => ({
  automations: [{ name: 'provider-bounces', triggers: [trigger as { type: string }], actions }],
})

describe('validateEmailSuppressTriggers', () => {
  test('refuses email/suppress behind an unsigned webhook, naming the step', () => {
    const verdict = validateEmailSuppressTriggers(appWith({ type: 'webhook', method: 'POST' }))
    expect(verdict).toContain("step 'recordBounce' (email/suppress)")
    expect(verdict).toContain('needs a webhook with `auth`')
  })

  test('refuses email/suppress behind a form', () => {
    expect(validateEmailSuppressTriggers(appWith({ type: 'form', form: 'leave' }))).toContain(
      'cannot run behind a form trigger'
    )
  })

  test('finds a step nested in a loop', () => {
    const loop = { name: 'each', type: 'loop', operator: 'each', actions: [suppress] }
    expect(validateEmailSuppressTriggers(appWith({ type: 'webhook' }, [loop]))).toContain(
      'recordBounce'
    )
  })

  test('finds a step nested in a branch of a path, behind a form', () => {
    const branch = {
      name: 'route',
      type: 'path',
      operator: 'branch',
      props: { paths: [{ name: 'bounced', actions: [suppress] }] },
    }
    const verdict = validateEmailSuppressTriggers(
      appWith({ type: 'form', form: 'leave' }, [branch])
    )
    expect(verdict).toContain("step 'recordBounce' (email/suppress)")
    expect(verdict).toContain('cannot run behind a form trigger')
  })

  test('accepts a signed webhook, and other triggers', () => {
    expect(
      validateEmailSuppressTriggers(appWith({ type: 'webhook', auth: { type: 'hmac' } }))
    ).toBe(true)
    expect(validateEmailSuppressTriggers(appWith({ type: 'cron', schedule: '* * * * *' }))).toBe(
      true
    )
  })

  test('refuses email/suppress behind a session webhook whose requiredRole is not admin', () => {
    for (const auth of [{ type: 'session' }, { type: 'session', requiredRole: 'member' }]) {
      const verdict = validateEmailSuppressTriggers(appWith({ type: 'webhook', auth }))
      expect(verdict).toContain("step 'recordBounce' (email/suppress)")
      expect(verdict).toContain('needs requiredRole set to an admin role')
    }
  })

  test('accepts a session webhook requiring an admin-equivalent role, and machine auth', () => {
    const custom = {
      ...appWith({ type: 'webhook', auth: { type: 'session', requiredRole: 'director' } }),
      auth: { roles: [{ name: 'director', level: 90 }] },
    }
    expect(validateEmailSuppressTriggers(custom)).toBe(true)
    for (const auth of [
      { type: 'session', requiredRole: 'admin' },
      { type: 'bearer' },
      { type: 'apiKey' },
      { type: 'basic' },
    ]) {
      expect(validateEmailSuppressTriggers(appWith({ type: 'webhook', auth }))).toBe(true)
    }
  })

  test('accepts email/suppress behind a form opening, and still refuses it behind a submission', () => {
    expect(
      validateEmailSuppressTriggers(appWith({ type: 'form', form: 'leave', event: 'opened' }))
    ).toBe(true)
    expect(
      validateEmailSuppressTriggers(appWith({ type: 'form', form: 'leave', event: 'submitted' }))
    ).toContain('cannot run behind a form trigger on submissions')
  })

  test('accepts an unsigned webhook without a suppress step', () => {
    expect(validateEmailSuppressTriggers(appWith({ type: 'webhook' }, []))).toBe(true)
  })
})

describe('emailSuppressRunIssue', () => {
  const app = {
    automations: [
      {
        name: 'provider-bounces',
        triggers: [
          { type: 'form', form: 'leave' } as { type: string },
          { type: 'webhook', name: 'signed', auth: { type: 'hmac' } } as { type: string },
        ],
      },
    ],
  }

  test('refuses a run a form started', () => {
    expect(
      emailSuppressRunIssue(app, 'provider-bounces', { type: 'form', name: 'form' })
    ).toContain('cannot run behind a form trigger')
  })

  test('accepts a run a signed webhook started', () => {
    expect(
      emailSuppressRunIssue(app, 'provider-bounces', { type: 'webhook', name: 'signed' })
    ).toBeUndefined()
  })

  test('judges every trigger of the automation when the starting one is unknown', () => {
    expect(emailSuppressRunIssue(app, 'provider-bounces', undefined)).toContain(
      'cannot run behind a form trigger'
    )
  })

  test('accepts a run a form opening started, and refuses one a submission started', () => {
    const openings = {
      automations: [
        {
          name: 'drop-bounced',
          triggers: [
            { type: 'form', name: 'opened', form: 'survey', event: 'opened' } as { type: string },
            { type: 'form', name: 'answered', form: 'survey' } as { type: string },
          ],
        },
      ],
    }
    expect(
      emailSuppressRunIssue(openings, 'drop-bounced', { type: 'form', name: 'opened' })
    ).toBeUndefined()
    expect(
      emailSuppressRunIssue(openings, 'drop-bounced', { type: 'form', name: 'answered' })
    ).toContain('cannot run behind a form trigger')
  })

  test('accepts a run of an automation the config does not declare', () => {
    expect(emailSuppressRunIssue(app, 'agent', undefined)).toBeUndefined()
  })
})

describe('email/unsuppress behind the same gate', () => {
  const unsuppress = { name: 'putBack', type: 'email', operator: 'unsuppress', props: {} }

  test('refuses email/unsuppress behind an unsigned webhook, naming the step and its action', () => {
    const verdict = validateEmailSuppressTriggers(
      appWith({ type: 'webhook', method: 'POST' }, [unsuppress])
    )
    expect(verdict).toBe(
      "Automation 'provider-bounces': step 'putBack' (email/unsuppress) needs a webhook with `auth`: an unsigned webhook would let anyone put an address back on a list"
    )
  })

  test('refuses email/unsuppress behind a form submission and a non-admin session webhook', () => {
    expect(
      validateEmailSuppressTriggers(appWith({ type: 'form', form: 'rejoin' }, [unsuppress]))
    ).toContain('(email/unsuppress) cannot run behind a form trigger on submissions')
    expect(
      validateEmailSuppressTriggers(
        appWith({ type: 'webhook', auth: { type: 'session', requiredRole: 'member' } }, [
          unsuppress,
        ])
      )
    ).toContain('any signed-in user could otherwise put an address back on a list')
  })

  test('accepts email/unsuppress behind a manual trigger and a signed webhook', () => {
    expect(
      validateEmailSuppressTriggers(
        appWith({ type: 'manual', requiredRole: 'admin' }, [unsuppress])
      )
    ).toBe(true)
    expect(
      validateEmailSuppressTriggers(
        appWith({ type: 'webhook', auth: { type: 'hmac' } }, [unsuppress])
      )
    ).toBe(true)
  })

  test('keeps the suppress message unchanged beside an unsuppress step', () => {
    expect(
      validateEmailSuppressTriggers(appWith({ type: 'webhook' }, [suppress, unsuppress]))
    ).toBe(
      "Automation 'provider-bounces': step 'recordBounce' (email/suppress) needs a webhook with `auth` (a signed provider report): an unsigned webhook would let anyone stop the app mailing an address"
    )
  })

  test('judges a run for email/unsuppress by the trigger that started it', () => {
    const app = appWith({ type: 'form', form: 'rejoin' }, [unsuppress])
    expect(
      emailSuppressRunIssue(app, 'provider-bounces', { type: 'form', name: 'form' }, 'unsuppress')
    ).toBe(
      'cannot run behind a form trigger on submissions: anyone could put an address back on a list'
    )
  })
})

/** A call step handing the address on to `target`, in `mode`. */
const callOf = (name: string, target: string, mode: 'sync' | 'async' = 'sync') => ({
  name,
  type: 'automation',
  operator: 'call',
  props: { name: target, mode, inputData: { email: '{{trigger.data.email}}' } },
})

const formTrigger = { type: 'form', form: 'newsletter-preferences' } as { type: string }
const callTrigger = { type: 'automation-call' } as { type: string }
const putBack = { name: 'putBack', type: 'email', operator: 'unsuppress', props: {} }
const recordLeave = { name: 'recordLeave', type: 'email', operator: 'suppress', props: {} }

/** A form automation calling `helper` (directly, or through an async relay) holding `step`. */
const chainApp = (step: unknown, options: { readonly relay?: boolean } = {}) => ({
  automations: [
    {
      name: 'preferences-form',
      triggers: [formTrigger],
      actions: [callOf('handOver', options.relay === true ? 'list-relay' : 'helper', 'async')],
    },
    ...(options.relay === true
      ? [{ name: 'list-relay', triggers: [callTrigger], actions: [callOf('passOn', 'helper')] }]
      : []),
    { name: 'helper', triggers: [callTrigger], actions: [step] },
  ],
})

describe('the gate follows automation/call to email/unsuppress', () => {
  test('refuses a form automation calling a helper that puts an address back, naming all four', () => {
    expect(validateEmailSuppressTriggers(chainApp(putBack))).toBe(
      "Automation 'preferences-form' reaches 'helper' through automation/call, and its step 'putBack' (email/unsuppress) cannot run behind a form trigger on submissions: anyone could put an address back on a list"
    )
  })

  test('refuses the same step two calls away, through an asynchronous relay', () => {
    const verdict = validateEmailSuppressTriggers(chainApp(putBack, { relay: true }))
    expect(verdict).toContain("Automation 'preferences-form' reaches 'helper'")
    expect(verdict).toContain("step 'putBack' (email/unsuppress)")
  })

  test('follows a call written inside a branch, and a step nested in a loop', () => {
    const branch = {
      name: 'route',
      type: 'path',
      operator: 'branch',
      props: { paths: [{ name: 'rejoin', actions: [callOf('handOver', 'helper')] }] },
    }
    const loop = { name: 'each', type: 'loop', operator: 'each', actions: [putBack] }
    const app = {
      automations: [
        { name: 'preferences-form', triggers: [formTrigger], actions: [branch] },
        { name: 'helper', triggers: [callTrigger], actions: [loop] },
      ],
    }
    expect(validateEmailSuppressTriggers(app)).toContain("step 'putBack' (email/unsuppress)")
  })

  test('ends on a cycle of calls', () => {
    const a = { name: 'a', triggers: [formTrigger], actions: [callOf('toB', 'b')] }
    const app = {
      automations: [a, { name: 'b', triggers: [callTrigger], actions: [callOf('toA', 'a')] }],
    }
    expect(validateEmailSuppressTriggers(app)).toBe(true)
    const withStep = {
      automations: [
        a,
        { name: 'b', triggers: [callTrigger], actions: [callOf('toA', 'a'), putBack] },
      ],
    }
    expect(validateEmailSuppressTriggers(withStep)).toContain("reaches 'b' through automation/call")
  })

  test('does not follow a templated target, nor a name the config does not declare', () => {
    const app = {
      automations: [
        {
          name: 'preferences-form',
          triggers: [formTrigger],
          actions: [callOf('pick', '{{trigger.data.helper}}'), callOf('gone', 'missing')],
        },
        { name: 'helper', triggers: [callTrigger], actions: [putBack] },
      ],
    }
    expect(validateEmailSuppressTriggers(app)).toBe(true)
  })

  test('accepts an admin manual automation calling the same helper', () => {
    const app = {
      automations: [
        {
          name: 'put-back-through-helper',
          triggers: [{ type: 'manual', requiredRole: 'admin' } as { type: string }],
          actions: [callOf('handOver', 'helper')],
        },
        { name: 'helper', triggers: [callTrigger], actions: [putBack] },
      ],
    }
    expect(validateEmailSuppressTriggers(app)).toBe(true)
  })
})

describe('the gate follows automation/call to email/suppress', () => {
  test('refuses a form automation calling a helper that suppresses an address, naming all four', () => {
    expect(validateEmailSuppressTriggers(chainApp(recordLeave))).toBe(
      "Automation 'preferences-form' reaches 'helper' through automation/call, and its step 'recordLeave' (email/suppress) cannot run behind a form trigger on submissions: anyone could stop the app mailing an address"
    )
  })

  test('refuses the same step two calls away, through an asynchronous relay', () => {
    const verdict = validateEmailSuppressTriggers(chainApp(recordLeave, { relay: true }))
    expect(verdict).toContain("Automation 'preferences-form' reaches 'helper'")
    expect(verdict).toContain("step 'recordLeave' (email/suppress)")
    expect(verdict).not.toContain('0.49.0')
  })

  test('refuses an unsigned webhook calling the helper', () => {
    const app = {
      automations: [
        {
          name: 'leave-webhook',
          triggers: [{ type: 'webhook' } as { type: string }],
          actions: [callOf('handOver', 'helper')],
        },
        { name: 'helper', triggers: [callTrigger], actions: [recordLeave] },
      ],
    }
    const verdict = validateEmailSuppressTriggers(app)
    expect(verdict).toContain("Automation 'leave-webhook' reaches 'helper'")
    expect(verdict).toContain('needs a webhook with `auth` (a signed provider report)')
  })

  test('accepts a signed webhook, a schedule and an admin manual automation calling the helper', () => {
    const app = {
      automations: [
        {
          name: 'provider-unsubscribes',
          triggers: [{ type: 'webhook', auth: { type: 'hmac' } } as { type: string }],
          actions: [callOf('handOver', 'helper')],
        },
        {
          name: 'nightly',
          triggers: [{ type: 'cron', schedule: '0 3 * * *' } as { type: string }],
          actions: [callOf('handOver', 'helper')],
        },
        {
          name: 'desk',
          triggers: [{ type: 'manual', requiredRole: 'admin' } as { type: string }],
          actions: [callOf('handOver', 'helper')],
        },
        { name: 'helper', triggers: [callTrigger], actions: [recordLeave] },
      ],
    }
    expect(validateEmailSuppressTriggers(app)).toBe(true)
  })
})

describe('emailListChainIssue', () => {
  const app = {
    automations: [
      { name: 'preferences-form', triggers: [formTrigger] },
      {
        name: 'put-back-through-helper',
        triggers: [{ type: 'manual', name: 'manual', requiredRole: 'admin' } as { type: string }],
      },
      { name: 'helper', triggers: [{ type: 'automation-call', name: 'automation-call' }] },
    ],
  }
  const helperRun = {
    automation: 'helper',
    startedBy: { type: 'automation-call', name: 'automation-call' },
  }

  test('refuses a called run whose chain a form submission started', () => {
    const verdict = emailListChainIssue(
      app,
      {
        ...helperRun,
        called: true,
        root: { automation: 'preferences-form', type: 'form', name: 'form' },
      },
      'unsuppress'
    )
    expect(verdict).toBe(
      "was reached through automation/call from 'preferences-form', and cannot run behind a form trigger on submissions: anyone could put an address back on a list"
    )
  })

  test('accepts a called run whose chain an admin manual automation started', () => {
    const root = { automation: 'put-back-through-helper', type: 'manual', name: 'manual' }
    expect(emailListChainIssue(app, { ...helperRun, called: true, root }, 'unsuppress')).toBe(
      undefined
    )
  })

  test('refuses a called run whose root it cannot establish', () => {
    expect(
      emailListChainIssue(app, { ...helperRun, called: true, root: undefined }, 'unsuppress')
    ).toContain('cannot trace back')
  })

  test('judges a run nothing called on its own entry, as before', () => {
    expect(
      emailListChainIssue(
        app,
        {
          automation: 'preferences-form',
          startedBy: { type: 'form', name: 'form' },
          called: false,
        },
        'unsuppress'
      )
    ).toContain('cannot run behind a form trigger')
    expect(
      emailListChainIssue(
        app,
        { automation: 'agent', startedBy: undefined, called: false, root: undefined },
        'unsuppress'
      )
    ).toBeUndefined()
  })

  test('judges email/suppress on the root of the chain the same way', () => {
    const formRoot = { automation: 'preferences-form', type: 'form', name: 'form' }
    expect(
      emailListChainIssue(app, { ...helperRun, called: true, root: formRoot }, 'suppress')
    ).toBe(
      "was reached through automation/call from 'preferences-form', and cannot run behind a form trigger on submissions: anyone could stop the app mailing an address"
    )
    const adminRoot = { automation: 'put-back-through-helper', type: 'manual', name: 'manual' }
    expect(
      emailListChainIssue(app, { ...helperRun, called: true, root: adminRoot }, 'suppress')
    ).toBeUndefined()
    expect(
      emailListChainIssue(app, { ...helperRun, called: true, root: undefined }, 'suppress')
    ).toContain('cannot trace back')
  })

  test('accepts a chain an agent dispatch started (an automation the config does not declare)', () => {
    const root = { automation: 'agent', type: 'manual', name: 'manual' }
    expect(emailListChainIssue(app, { ...helperRun, called: true, root }, 'unsuppress')).toBe(
      undefined
    )
  })
})

describe('a manual trigger whose requiredRole is not an admin role', () => {
  const putBack = { name: 'putBack', type: 'email', operator: 'unsuppress', props: {} }

  test('refuses email/suppress and email/unsuppress, naming requiredRole and the role', () => {
    for (const step of [suppress, putBack]) {
      const verdict = validateEmailSuppressTriggers(
        appWith({ type: 'manual', requiredRole: 'member' }, [step])
      )
      expect(verdict).toContain(`step '${step.name}' (email/${step.operator})`)
      expect(verdict).toContain('needs requiredRole set to an admin role (or left out)')
      expect(verdict).toContain("any holder of role 'member'")
    }
  })

  test('accepts an admin requiredRole, an admin-equivalent one, and none (the default, admin)', () => {
    expect(validateEmailSuppressTriggers(appWith({ type: 'manual', requiredRole: 'admin' }))).toBe(
      true
    )
    expect(validateEmailSuppressTriggers(appWith({ type: 'manual' }))).toBe(true)
    const withOwner = {
      ...appWith({ type: 'manual', requiredRole: 'owner' }),
      auth: { roles: [{ name: 'owner', level: 90 }] },
    }
    expect(validateEmailSuppressTriggers(withOwner as never)).toBe(true)
  })

  test('refuses a member manual automation calling the helper', () => {
    const app = {
      automations: [
        {
          name: 'member-cleanup',
          triggers: [{ type: 'manual', requiredRole: 'member' }],
          actions: [{ name: 'hand', type: 'automation', operator: 'call', props: { name: 'h' } }],
        },
        { name: 'h', triggers: [{ type: 'automation-call' }], actions: [suppress] },
      ],
    }
    const verdict = validateEmailSuppressTriggers(app)
    expect(verdict).toContain("Automation 'member-cleanup' reaches 'h' through automation/call")
    expect(verdict).toContain('requiredRole')
  })

  test('refuses a run a member started by hand, and accepts one an admin started', () => {
    const app = {
      automations: [
        {
          name: 'by-hand',
          triggers: [{ type: 'manual', name: 'manual', requiredRole: 'member' }],
        },
        { name: 'by-admin', triggers: [{ type: 'manual', name: 'manual' }] },
      ],
    }
    const manual = { type: 'manual', name: 'manual' }
    expect(emailSuppressRunIssue(app, 'by-hand', manual, 'unsuppress')).toContain(
      "any holder of role 'member'"
    )
    expect(emailSuppressRunIssue(app, 'by-admin', manual, 'unsuppress')).toBeUndefined()
  })
})

/** An app whose record automation watches `leave_requests`, with the given create grant. */
const recordApp = (options: {
  readonly create?: unknown
  readonly events: readonly string[]
  readonly form?: Record<string, unknown>
  readonly actions?: unknown[]
}) => ({
  tables: [
    {
      name: 'leave_requests',
      ...(options.create === undefined ? {} : { permissions: { create: options.create } }),
    },
  ],
  forms: options.form === undefined ? [] : [options.form],
  automations: [
    {
      name: 'leave-on-request',
      triggers: [{ type: 'record', table: 'leave_requests', events: options.events }],
      actions: options.actions ?? [suppress],
    },
  ],
})

describe('a record trigger on new rows of a table a visitor can add rows to', () => {
  test('refuses a create open to everyone, alone or beside updates, naming the table', () => {
    for (const events of [['create'], ['create', 'update'], ['enter']]) {
      const verdict = validateEmailSuppressTriggers(recordApp({ create: 'all', events }) as never)
      expect(verdict).toContain("step 'recordBounce' (email/suppress)")
      expect(verdict).toContain("new rows of table 'leave_requests'")
      expect(verdict).toContain('trigger on updates only')
    }
  })

  test('refuses a table a form open to everyone files into', () => {
    for (const access of [undefined, { require: 'all' }]) {
      const form = { submitTo: { table: 'leave_requests' }, ...(access ? { access } : {}) }
      expect(
        validateEmailSuppressTriggers(recordApp({ events: ['create'], form }) as never)
      ).toContain("new rows of table 'leave_requests'")
    }
  })

  test('refuses email/unsuppress the same way', () => {
    const putBack = { name: 'putBack', type: 'email', operator: 'unsuppress', props: {} }
    expect(
      validateEmailSuppressTriggers(
        recordApp({ create: 'all', events: ['create'], actions: [putBack] }) as never
      )
    ).toContain("step 'putBack' (email/unsuppress)")
  })

  test('accepts a table only roles add rows to, a signed-in form, and updates alone', () => {
    const accepted = [
      recordApp({ create: ['admin'], events: ['create'] }),
      recordApp({ create: 'authenticated', events: ['create'] }),
      recordApp({ events: ['create'] }),
      recordApp({
        events: ['create'],
        form: { submitTo: { table: 'leave_requests' }, access: { require: 'authenticated' } },
      }),
      recordApp({ create: 'all', events: ['update', 'delete', 'restore'] }),
    ]
    for (const app of accepted) expect(validateEmailSuppressTriggers(app as never)).toBe(true)
  })

  test('refuses a run the record trigger started, whoever wrote the row', () => {
    const app = recordApp({ create: 'all', events: ['create'] })
    const started = { type: 'record', name: 'record' }
    expect(emailSuppressRunIssue(app as never, 'leave-on-request', started)).toContain(
      "new rows of table 'leave_requests'"
    )
    const root = { automation: 'leave-on-request', type: 'record', name: 'record' }
    expect(
      emailListChainIssue(
        app as never,
        {
          automation: 'helper',
          startedBy: { type: 'automation-call', name: 'automation-call' },
          called: true,
          root,
        },
        'suppress'
      )
    ).toContain("was reached through automation/call from 'leave-on-request'")
  })
})

const OPEN_SIGN_UP = { strategies: [{ type: 'emailAndPassword' }], allowSignUp: true }

/** An app whose `starter` automation (one trigger) holds `step` or calls a helper holding it. */
const startApp = (
  trigger: Record<string, unknown>,
  options: { readonly auth?: unknown; readonly step?: unknown; readonly called?: boolean } = {}
) => {
  const step = options.step ?? suppress
  return {
    ...(options.auth === undefined ? {} : { auth: options.auth }),
    automations:
      options.called === true
        ? [
            { name: 'starter', triggers: [trigger], actions: [callOf('handOver', 'helper')] },
            { name: 'helper', triggers: [callTrigger], actions: [step] },
          ]
        : [{ name: 'starter', triggers: [trigger], actions: [step] }],
  } as never
}

const helperChainRun = (root: { readonly type: string; readonly name: string }) => ({
  automation: 'helper',
  startedBy: { type: 'automation-call', name: 'automation-call' },
  called: true,
  root: { automation: 'starter', ...root },
})

describe('an auth trigger on an event a stranger fires while sign-up is open', () => {
  test('refuses signUp, signIn and signOut, naming the events and pointing at emailVerified', () => {
    for (const events of [['signUp'], ['signIn'], ['emailVerified', 'signOut']]) {
      for (const step of [suppress, putBack]) {
        const verdict = validateEmailSuppressTriggers(
          startApp({ type: 'auth', events }, { auth: OPEN_SIGN_UP, step })
        )
        expect(verdict).toContain("Automation 'starter'")
        expect(verdict).toContain(events.at(-1)!)
        expect(verdict).toContain('emailVerified instead')
      }
    }
  })

  test('refuses a helper called from such a start', () => {
    const verdict = validateEmailSuppressTriggers(
      startApp({ type: 'auth', events: ['signUp'] }, { auth: OPEN_SIGN_UP, called: true })
    )
    expect(verdict).toContain("Automation 'starter' reaches 'helper' through automation/call")
    expect(verdict).toContain("step 'recordBounce' (email/suppress)")
    expect(verdict).toContain('signUp')
  })

  test('accepts sign-up closed, a magic link door alone, and the events that prove the address', () => {
    const accepted = [
      startApp({ type: 'auth', events: ['signUp'] }, { auth: { strategies: [] } }),
      startApp({ type: 'auth', events: ['signUp'] }),
      startApp(
        { type: 'auth', events: ['signUp', 'signIn'] },
        { auth: { strategies: [{ type: 'magicLink', allowSignUp: true }] } }
      ),
      startApp({ type: 'auth', events: ['emailVerified'] }, { auth: OPEN_SIGN_UP }),
      startApp(
        { type: 'auth', events: ['invitationAccepted', 'passwordReset'] },
        { auth: OPEN_SIGN_UP, step: putBack, called: true }
      ),
    ]
    for (const app of accepted) expect(validateEmailSuppressTriggers(app)).toBe(true)
  })

  test('refuses the run itself and a helper whose chain it started', () => {
    const app = startApp({ type: 'auth', events: ['signUp'] }, { auth: OPEN_SIGN_UP, called: true })
    expect(emailSuppressRunIssue(app, 'starter', { type: 'auth', name: 'auth' })).toContain(
      'signUp while auth.allowSignUp is true'
    )
    expect(
      emailListChainIssue(app, helperChainRun({ type: 'auth', name: 'auth' }), 'unsuppress')
    ).toContain("was reached through automation/call from 'starter'")
    const closed = startApp({ type: 'auth', events: ['signUp'] }, { called: true })
    expect(
      emailListChainIssue(closed, helperChainRun({ type: 'auth', name: 'auth' }), 'suppress')
    ).toBeUndefined()
  })
})

describe('an inbound email trigger', () => {
  const inbound = { type: 'email', source: { type: 'relay', token: 'x' } }

  test('refuses both operators, directly or through a call, pointing at the unsubscribe link', () => {
    for (const step of [suppress, putBack]) {
      for (const called of [false, true]) {
        const verdict = validateEmailSuppressTriggers(startApp(inbound, { step, called }))
        expect(verdict).toContain('inbound email trigger')
        expect(verdict).toContain('unsubscribe link')
      }
    }
  })

  test('accepts an inbound automation that changes no list', () => {
    const file = { name: 'file', type: 'record', operator: 'create', props: {} }
    expect(validateEmailSuppressTriggers(startApp(inbound, { step: file }))).toBe(true)
  })

  test('refuses the run itself and a helper whose chain it started', () => {
    const app = startApp(inbound, { called: true })
    expect(emailSuppressRunIssue(app, 'starter', { type: 'email', name: 'email' })).toContain(
      'inbound email trigger'
    )
    expect(
      emailListChainIssue(app, helperChainRun({ type: 'email', name: 'email' }), 'suppress')
    ).toContain("was reached through automation/call from 'starter', and cannot run behind")
  })
})
