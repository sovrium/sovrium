/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { lastOutputAsSeenBy } from '../run-person-address-mask'
import { SECRET_MASK } from './secret-props'
import { maskRunSecrets, readerMaskOf } from './step-record'
import {
  createCalledWriteOnlyValues,
  maskValues,
  revealableWriteOnlyValues,
  withHandedMasked,
  writeOnlyValuesOfRun,
  runValuesToMask,
} from './write-only-values'
import type { ExecutedStep, RunAccumulator, StepContext } from './types'
import type { App } from '@/domain/models/app'

/** An app whose child automation reads one write-only secret and returns it as `token`. */
const app = {
  name: 'cloud',
  tables: [
    {
      id: 1,
      name: 'apps',
      fields: [
        { id: 1, name: 'sso_client_id', type: 'single-line-text' },
        { id: 2, name: 'sso_client_secret', type: 'single-line-text', writeOnly: true },
      ],
    },
  ],
  automations: [
    {
      name: 'read-app-token',
      trigger: { type: 'automation-call' },
      actions: [
        { name: 'readApp', type: 'record', operator: 'list', props: { table: 'apps' } },
        { name: 'answer', type: 'automation', operator: 'return', props: { data: {} } },
      ],
    },
  ],
} as unknown as App

const EMPTY = { steps: [], actions: {} }

describe('createCalledWriteOnlyValues', () => {
  test('notes each value once, in the order first noted', () => {
    const ledger = createCalledWriteOnlyValues()
    expect(ledger.values()).toEqual([])
    ledger.record(['cs_live_one', 'cs_live_two'])
    ledger.record(['cs_live_one'])
    expect(ledger.values()).toEqual(['cs_live_one', 'cs_live_two'])
  })
})

describe('what a called run read, in the caller', () => {
  test('the callee run read the secret through its record step', () => {
    const actions = {
      readApp: { record: { sso_client_id: 'cl_atelier', sso_client_secret: 'cs_live_value' } },
      answer: { clientId: 'cl_atelier', token: 'cs_live_value' },
    }
    expect(writeOnlyValuesOfRun(app, 'read-app-token', actions)).toEqual(['cs_live_value'])
  })

  test('a value the callee returned under any name is masked in the caller step record', () => {
    const called = createCalledWriteOnlyValues()
    called.record(['cs_live_value'])
    const ctx = {
      app,
      triggerData: {},
      automation: { name: 'push-app-token', id: 'a1', writeOnly: { blind: false, called } },
    } as unknown as Pick<StepContext, 'app' | 'triggerData' | 'automation'>
    const step = {
      name: 'askChild',
      output: { result: { clientId: 'cl_atelier', token: 'cs_live_value' } },
    }
    expect(maskRunSecrets(step, EMPTY, ctx)).toEqual({
      name: 'askChild',
      output: { result: { clientId: 'cl_atelier', token: SECRET_MASK } },
    })
  })

  test('a caller without a ledger masks nothing more', () => {
    const step = { output: { token: 'cs_live_value' } }
    expect(maskRunSecrets(step, EMPTY, { app, triggerData: {} })).toEqual(step)
  })
})

/** A control plane whose endpoint reads one app whole: a named secret beside an unnamed one. */
const plane = {
  name: 'cloud',
  tables: [
    {
      id: 1,
      name: 'apps',
      fields: [
        { id: 1, name: 'sso_client_id', type: 'single-line-text' },
        { id: 2, name: 'sso_client_secret', type: 'single-line-text', writeOnly: true },
        { id: 3, name: 'signing_key', type: 'long-text', writeOnly: true },
      ],
    },
  ],
  automations: [
    {
      name: 'node-desired-state',
      trigger: { type: 'webhook' },
      actions: [
        { name: 'readApp', type: 'record', operator: 'list', props: { table: 'apps' } },
        { name: 'askNeighbour', type: 'automation', operator: 'call', props: {} },
        { name: 'answer', type: 'webhook', operator: 'response', props: {} },
      ],
    },
  ],
} as unknown as App

const readApp = (secret: string, signingKey: string) => ({
  record: { sso_client_id: 'cl_atelier', sso_client_secret: secret, signing_key: signingKey },
})

const reveal = (actions: Readonly<Record<string, unknown>>, called: readonly string[] = []) => [
  ...revealableWriteOnlyValues(plane, 'node-desired-state', {
    actions,
    reveal: ['apps.sso_client_secret'],
    called,
  }),
]

describe('revealableWriteOnlyValues', () => {
  test('reveals what the own record step of the run read from a named field, and nothing else', () => {
    expect(reveal({ readApp: readApp('cs_live_value', 'sigkey_value') })).toEqual(['cs_live_value'])
  })

  test('a value a called automation returned stays masked, even from the named field', () => {
    expect(reveal({ readApp: readApp('cs_live_value', '') }, ['cs_live_value'])).toEqual([])
  })

  test('a value an unnamed field also holds stays masked: masking wins a tie', () => {
    expect(reveal({ readApp: readApp('shared_value', 'shared_value') })).toEqual([])
  })

  test('a value held under an unnamed write-only name elsewhere in the run stays masked', () => {
    const actions = {
      readApp: readApp('cs_live_value', ''),
      askNeighbour: { result: { signing_key: 'cs_live_value' } },
    }
    expect(reveal(actions)).toEqual([])
  })

  test('a value only a non-record step holds is never revealed', () => {
    expect(reveal({ askNeighbour: { result: { sso_client_secret: 'cs_live_value' } } })).toEqual([])
  })

  test('an empty list reveals nothing', () => {
    const actions = { readApp: readApp('cs_live_value', '') }
    const none = revealableWriteOnlyValues(plane, 'node-desired-state', {
      actions,
      reveal: [],
      called: [],
    })
    expect(none.size).toBe(0)
  })
})

/**
 * The write-only mask has no length floor (the run-history redactor's does
 * not reach it): a four-digit code is still a value nobody may read. Longest
 * first, so a value that holds another is masked whole.
 */
describe('maskValues', () => {
  test('masks a write-only value whatever its length', () => {
    expect(maskValues({ note: 'door 4821', step: 'step 3' }, ['4821', '3'])).toEqual({
      note: 'door ***',
      step: 'step ***',
    })
  })

  test('masks a value whole when a shorter one is part of it', () => {
    expect(maskValues('code 12-4821', ['4821', '12-4821'])).toBe('code ***')
  })

  test('masks a value in its JSON-string and URL-component spellings', () => {
    const secret = 'p"a\\ss/w rd'
    const echoed = { body: JSON.stringify({ key: secret }) }
    expect(maskValues(echoed, [secret])).toEqual({ body: '{"key":"***"}' })
    expect(maskValues(`https://x.test/?k=${encodeURIComponent(secret)}`, [secret])).toBe(
      'https://x.test/?k=***'
    )
  })
})

/**
 * A maintenance automation started by hand: its manual trigger reveals
 * `vault.master_key`, so its record step reads it as stored, beside the
 * write-only `vault.pin`, whose value carries a quote, a backslash and a space.
 */
const vault = {
  name: 'vault',
  tables: [
    {
      id: 1,
      name: 'vault',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' },
        { id: 2, name: 'master_key', type: 'single-line-text', writeOnly: true },
        { id: 3, name: 'pin', type: 'single-line-text', writeOnly: true },
      ],
    },
  ],
  automations: [
    {
      name: 'rotate-vault',
      trigger: { type: 'manual', requiredRole: 'admin', revealWriteOnly: ['vault.master_key'] },
      actions: [
        { name: 'readVault', type: 'record', operator: 'get', props: { table: 'vault' } },
        { name: 'askChild', type: 'automation', operator: 'call', props: {} },
      ],
    },
  ],
} as unknown as App

const REVEALED = 'mk_revealed_value'
const ESCAPED = 'p"i\\n 4/2'
const CALLED = 'cs_called_value'

const vaultActions = {
  readVault: { record: { label: 'main', master_key: REVEALED, pin: ESCAPED } },
  askChild: { result: { ok: true } },
}

/** Each shared value, in each spelling a step can carry it in, beside readable text. */
const probe = [
  `revealed ${REVEALED}`,
  `escaped ${ESCAPED} ${JSON.stringify(ESCAPED).slice(1, -1)} ${encodeURIComponent(ESCAPED)}`,
  `called ${CALLED}`,
  'readable main',
].join(' | ')

const masked = 'revealed *** | escaped *** *** *** | called *** | readable main'

describe('the write-only values a run masks, wherever it shows them', () => {
  test('the last output, an approval message and a step record mask the same values', () => {
    const called = createCalledWriteOnlyValues()
    called.record([CALLED])
    const lastOutput = lastOutputAsSeenBy(vault, {
      automationName: 'rotate-vault',
      readsWhole: true,
      result: { actions: vaultActions, lastOutput: probe, calledWriteOnly: called.values() },
    })
    const steps = [
      { name: 'readVault', type: 'record', operator: 'get', props: { table: 'vault' } },
      { name: 'askChild', type: 'automation', operator: 'call', props: {} },
    ] as unknown as readonly ExecutedStep[]
    const ctx = {
      app: vault,
      triggerData: {},
      automation: { name: 'rotate-vault', id: 'a1', writeOnly: { blind: false, called } },
    } as unknown as Pick<StepContext, 'app' | 'triggerData' | 'automation'>
    const stepRecord = maskRunSecrets(probe, { steps, actions: vaultActions }, ctx)
    const approvalMessage = maskValues(
      probe,
      runValuesToMask(vault, {
        automationName: 'rotate-vault',
        steps,
        actions: vaultActions,
        triggerData: {},
        called: called.values(),
      })
    )

    expect(lastOutput).toBe(masked)
    expect(approvalMessage).toBe(masked)
    expect(stepRecord).toBe(masked)
  })

  test('the last output masks the write-only values read by step name, with no trigger data', () => {
    const toMask = (triggerData?: unknown) =>
      runValuesToMask(
        vault,
        { automationName: 'rotate-vault', actions: vaultActions, triggerData, called: [CALLED] },
        { forCaller: true }
      )
    expect(toMask()).toEqual([REVEALED, ESCAPED, CALLED])
    expect(toMask({})).toEqual(toMask())
  })
})

/**
 * A partner-access run: a step mints a client secret, the app declares a
 * secret `$env` value and a connection with a literal key, and an earlier
 * record step read a write-only field.
 */
const MINTED = 'cs_minted_value_1234'
const LEDGER = 'ldg_live_7Qm4Rx9Tz2Vb8Kp3'
const LITERAL = 'sk_connection_literal_99'
const PIN = 'pin_4821_value'
const partner = {
  ...vault,
  env: [{ key: 'LEDGER_API_KEY', default: LEDGER }],
  connections: [{ name: 'ledger', type: 'apiKey', props: { key: LITERAL } }],
} as unknown as App
const partnerSteps = [
  { name: 'readVault', type: 'record', operator: 'get', props: { table: 'vault' } },
  { name: 'partnerClient', type: 'auth', operator: 'registerOAuthClient', props: {} },
] as unknown as readonly ExecutedStep[]
const partnerActions = {
  readVault: { record: { label: 'main', pin: PIN } },
  partnerClient: { clientId: 'cl_partner', clientSecret: MINTED },
}
const sentence = `secret ${MINTED} key ${LEDGER} literal ${LITERAL} pin ${PIN} trigger tg_sent_42`
const partnerRun = {
  automationName: 'rotate-vault',
  steps: partnerSteps,
  actions: partnerActions,
  triggerData: { pin: 'tg_sent_42' },
  called: [],
  variableEnv: {},
}

describe('every class a run masks, from one list', () => {
  test('lists the classes in their canonical order, each value once', () => {
    expect(runValuesToMask(partner, { ...partnerRun, current: [PIN] })).toEqual([
      MINTED,
      PIN,
      'tg_sent_42',
      LITERAL,
      LEDGER,
    ])
  })

  test('a step record and an approval message hide every class, in every spelling', () => {
    const ctx = {
      app: partner,
      triggerData: partnerRun.triggerData,
      variableEnv: {},
    } as unknown as Pick<StepContext, 'app' | 'triggerData' | 'variableEnv'>
    const spelled = `${sentence} ${encodeURIComponent(LEDGER + '/')} ${JSON.stringify(`"${MINTED}`)}`
    const stepRecord = maskRunSecrets(
      spelled,
      { steps: partnerSteps, actions: partnerActions },
      ctx
    )
    const approvalMessage = maskValues(spelled, runValuesToMask(partner, partnerRun))
    expect(stepRecord).toBe(approvalMessage)
    ;[MINTED, LEDGER, LITERAL, PIN, 'tg_sent_42'].forEach((value) => {
      expect(approvalMessage).not.toContain(value)
    })
  })

  test('the last output keeps what the run produced for its caller', () => {
    const lastOutput = lastOutputAsSeenBy(partner, {
      automationName: 'rotate-vault',
      readsWhole: true,
      result: { actions: partnerActions, lastOutput: sentence, calledWriteOnly: [] },
    })
    expect(lastOutput).toBe(
      `secret ${MINTED} key ${LEDGER} literal ${LITERAL} pin *** trigger tg_sent_42`
    )
  })

  test('a declared value too short to mask inside text is left to the whole-string pass', () => {
    const short = { ...partner, env: [{ key: 'PORT', default: '3000' }] } as unknown as App
    expect(runValuesToMask(short, { ...partnerRun, steps: [], actions: {} })).toEqual([
      'tg_sent_42',
      LITERAL,
    ])
  })
})

/**
 * A loop whose item mints a client secret and then asks for approval with a
 * message templated from it: the earlier action of the item is recorded inside
 * the loop, not among the run's steps.
 */
const looped = {
  ...partner,
  automations: [
    {
      name: 'onboard-partners',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'eachPartner',
          type: 'loop',
          operator: 'forEach',
          props: {
            items: '{{trigger.data.partners}}',
            actions: [
              { name: 'itemClient', type: 'auth', operator: 'registerOAuthClient', props: {} },
              { name: 'askOwner', type: 'approval', operator: 'request', props: {} },
            ],
          },
        },
      ],
    },
  ],
} as unknown as App

describe('a message stored inside a path or a loop item', () => {
  test('masks a secret an earlier action of the same item answered', () => {
    const ctx = {
      app: looped,
      triggerData: {},
      variableEnv: {},
      automation: { name: 'onboard-partners', id: 'a2' },
    } as unknown as StepContext
    const acc = { steps: [], actions: {} } as unknown as RunAccumulator
    const mask = readerMaskOf(acc, ctx, {
      itemClient: { clientId: 'cl_item', clientSecret: MINTED },
    })
    expect(mask(`Give the client secret ${MINTED}?`)).toBe('Give the client secret ***?')
  })
})

describe('values an in-process start was handed', () => {
  const HANDED = 'cs_live_handed_by_the_asking_run'
  const handedCtx = {
    app,
    triggerData: { body: { secret: HANDED } },
    variableEnv: {},
    automation: {
      name: 'install-node',
      id: 'a3',
      writeOnly: { blind: false, called: createCalledWriteOnlyValues(), handed: [HANDED] },
    },
  } as unknown as StepContext

  test("are masked in the run's step records and in a message it stores for readers", () => {
    const recorded = maskRunSecrets(
      { props: { clientSecret: HANDED }, output: { echoed: `sent ${HANDED}` } },
      EMPTY,
      handedCtx
    )
    expect(JSON.stringify(recorded)).not.toContain(HANDED)
    expect(readerMaskOf(EMPTY, handedCtx)(`Install ${HANDED}?`)).toBe('Install ***?')
  })

  test('are masked in the trigger data its row stores, the run keeping them whole', () => {
    const triggerData = { body: { secret: HANDED } }
    expect(withHandedMasked(triggerData, handedCtx.automation.writeOnly)).toEqual({
      body: { secret: SECRET_MASK },
    })
    expect(triggerData.body.secret).toBe(HANDED)
  })

  test('leave a run started from outside as it was', () => {
    const triggerData = { body: { secret: HANDED } }
    expect(withHandedMasked(triggerData, undefined)).toBe(triggerData)
    expect(withHandedMasked(triggerData, { handed: [] })).toBe(triggerData)
  })

  test('are not noted in the ledger, so the answer to the asking run is not masked by them', () => {
    expect(handedCtx.automation.writeOnly?.called.values()).toEqual([])
  })
})
