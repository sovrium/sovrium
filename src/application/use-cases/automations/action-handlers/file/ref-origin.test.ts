/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { UNATTRIBUTED_BUCKET } from '@/application/ports/services/storage-service'
import { createRunWrittenFiles, RUN_BYTES } from '../run-written-files'
import {
  assetNameRefusal,
  fileRefOf,
  fileRefRefusal,
  fileRefsOf,
  heldRefOrigin,
  storedFileRefusal,
} from './ref-origin'
import { stepReturnsFileBeside } from './run-produced-files'
import type { ActionRunContext, AutomationContext } from '../shared'
import type { App } from '@/domain/models/app'

const runContext = (
  authoredProps: Readonly<Record<string, unknown>>,
  previousSteps: ActionRunContext['previousSteps'] = {}
): ActionRunContext =>
  ({ authoredProps, previousSteps, rawAction: {} }) as unknown as ActionRunContext

const app = {
  name: 'app',
  automations: [
    {
      name: 'mail-receipt',
      actions: [
        { name: 'render', type: 'document', operator: 'generateImage' },
        { name: 'echo', type: 'data', operator: 'set' },
        { name: 'listed', type: 'file', operator: 'list', props: { prefix: 'payroll/' } },
        { name: 'meta', type: 'file', operator: 'getMetadata', props: { key: 'payroll/bob.pdf' } },
        { name: 'cleanup', type: 'file', operator: 'delete', props: { key: 'payroll/eve.pdf' } },
        {
          name: 'perPage',
          type: 'loop',
          operator: 'each',
          props: { actions: [{ name: 'parts', type: 'pdf', operator: 'split' }] },
        },
      ],
    },
  ],
} as unknown as App
const automation = { name: 'mail-receipt', id: '1' } as AutomationContext

/** The run context of a step whose props are final: a nested one, or one code built. */
const built = (rawAction: Readonly<Record<string, unknown>>) =>
  ({ rawAction, propsFinal: true, previousSteps: {} }) as unknown as ActionRunContext

describe('heldRefOrigin — who wrote a reference a step holds among its steps', () => {
  test('is the configuration for a step of the automation or a named action', () => {
    expect(heldRefOrigin(runContext({ steps: [] }), 'steps')).toBe('config')
    expect(heldRefOrigin(undefined, 'steps')).toBe('config')
  })

  test('is the configuration for a step of a loop the configuration wrote', () => {
    expect(heldRefOrigin(built({ $configuredProps: { steps: [] } }), 'steps')).toBe('config')
  })

  test('is the run’s data for a step code built, straight or inside a loop', () => {
    expect(heldRefOrigin(built({ props: { steps: [] } }), 'steps')).toBe('run-data')
    expect(heldRefOrigin(built({ $configuredProps: undefined }), 'steps')).toBe('run-data')
  })
})

describe('fileRefsOf — who chose each reference', () => {
  test('a list written in the config is the config, its filled-in values included', () => {
    const items = fileRefsOf(
      [{ key: 'a.pdf', bucket: 'library' }, { asset: 'legal/terms.pdf' }],
      'attachments',
      runContext({
        attachments: [
          { key: '{{trigger.data.key}}', bucket: 'library' },
          { asset: 'legal/terms.pdf' },
        ],
      })
    )
    expect(items.map((item) => item.origin)).toEqual(['config', 'config'])
  })

  test('one template filled with a list is run data, item by item', () => {
    const items = fileRefsOf(
      [{ key: 'a.pdf', bucket: 'library' }, 'b.pdf'],
      'attachments',
      runContext({ attachments: '{{trigger.data.files}}' })
    )
    expect(items.map((item) => item.origin)).toEqual(['run-data', 'run-data'])
  })

  test('a JSON string is one key, never a parsed list', () => {
    const items = fileRefsOf(
      '[{"key":"a.pdf"}]',
      'attachments',
      runContext({ attachments: '{{x}}' })
    )
    expect(items).toHaveLength(1)
    expect(items[0]?.ref).toBe('[{"key":"a.pdf"}]')
  })

  test('a template that swaps the authored shape is run data', () => {
    const [item] = fileRefsOf(
      [{ record: { table: 't', id: '1', field: 'f' } }],
      'inputs',
      runContext({ inputs: [{ record: '{{trigger.data.record}}' }] })
    )
    expect(item?.origin).toBe('run-data')
  })

  test('a keyed reference whose key and bucket both come from the run is run data', () => {
    const item = fileRefOf({ key: 'a.pdf' }, 'file', runContext({ file: { key: '{{x}}' } }))
    expect(item.origin).toBe('run-data')
  })

  test('props a step built, with no configured shape, are run data', () => {
    const final = {
      propsFinal: true,
      previousSteps: {},
      rawAction: {},
    } as unknown as ActionRunContext
    expect(fileRefOf({ asset: 'a.pdf' }, 'file', final).origin).toBe('run-data')
  })
})

describe('fileRefRefusal — what run data may name', () => {
  const produced = runContext(
    {},
    {
      render: { key: 'tmp/automations/x-receipt.png', filename: 'receipt.png' },
      echo: { key: 'payroll/alice.pdf', bucket: 'payroll' },
      listed: { files: [{ key: 'payroll/carol.pdf' }, { key: 'payroll/dan.pdf' }] },
      meta: { key: 'payroll/bob.pdf', size: 10 },
      cleanup: { deleted: true, key: 'payroll/eve.pdf' },
      parts: { files: [{ key: 'tmp/automations/x-part-1.pdf' }], count: 1 },
    }
  )
  const judge = (ref: unknown) =>
    fileRefRefusal(
      { ref, origin: 'run-data', prop: 'attachments' },
      {
        app,
        automation,
        runContext: produced,
      }
    )

  test('a file step of this run, or the key it wrote, is allowed', () => {
    expect(judge({ step: 'render' })).toBeUndefined()
    expect(judge('tmp/automations/x-receipt.png')).toBeUndefined()
    expect(judge({ key: 'tmp/automations/x-receipt.png', filename: 'r.png' })).toBeUndefined()
  })

  test('a key only a step that writes no file returned is refused', () => {
    expect(judge({ step: 'echo' })).toContain('attachments from run data')
    expect(judge({ key: 'payroll/alice.pdf', bucket: 'payroll' })).toContain('run data')
  })

  test('a key a step only listed, read or removed is refused: it did not write it', () => {
    expect(judge('payroll/carol.pdf')).toContain('attachments from run data')
    expect(judge({ key: 'payroll/dan.pdf' })).toBeDefined()
    expect(judge({ step: 'listed' })).toBeDefined()
    expect(judge('payroll/bob.pdf')).toBeDefined()
    expect(judge({ step: 'meta' })).toBeDefined()
    expect(judge('payroll/eve.pdf')).toBeDefined()
  })

  test('each part a nested split wrote is a file this run produced', () => {
    expect(judge('tmp/automations/x-part-1.pdf')).toBeUndefined()
    expect(judge({ step: 'parts' })).toBeUndefined()
  })

  test('an asset, a record or a URL from run data is refused', () => {
    expect(judge({ asset: 'legal/nda.pdf' })).toBeDefined()
    expect(judge({ record: { table: 't', id: '1', field: 'f' } })).toBeDefined()
    expect(judge({ url: 'https://example.com/a.pdf' })).toBeDefined()
  })

  test('a reference is judged by the form it is read by, whatever `file` stands beside it', () => {
    const file = { step: 'render' }
    expect(judge({ url: 'https://example.com/a.pdf', file })).toContain('run data')
    expect(judge({ key: 'payroll/bob.pdf', bucket: 'payroll', file })).toContain('run data')
    expect(judge({ asset: 'legal/nda.pdf', file })).toContain('run data')
    expect(judge({ record: { table: 't', id: '1', field: 'f' }, file })).toContain('run data')
    expect(judge({ step: 'listed', file })).toContain('run data')
    expect(judge({ step: 'render', file: 'payroll/bob.pdf' })).toBeUndefined()
    expect(
      judge({ key: 'tmp/automations/x-receipt.png', file: { key: 'payroll/bob.pdf' } })
    ).toBeUndefined()
  })

  test('a file and the pages to take from it is judged by its file', () => {
    expect(judge({ file: { step: 'render' }, pages: '1' })).toBeUndefined()
    expect(judge({ file: 'payroll/bob.pdf', pages: '1' })).toContain('run data')
  })

  test('a reference the config wrote is never refused here', () => {
    expect(
      fileRefRefusal(
        { ref: { asset: 'x' }, origin: 'config', prop: 'attachments' },
        {
          app,
          automation,
          runContext: produced,
        }
      )
    ).toBeUndefined()
  })
})

const postedPartner = { name: 'Acme', logo: { key: 'library/logo.png', bucket: 'library' } }
const judgeStored = (
  file: unknown,
  data: unknown,
  resolved: unknown,
  previousSteps: ActionRunContext['previousSteps'] = {}
) =>
  storedFileRefusal(
    file,
    { name: 'data', resolved },
    { app, automation, runContext: runContext({ data }, previousSteps) }
  )

describe('storedFileRefusal — a stored file a template draws from data', () => {
  test('a file whose shape the request posted is refused, naming run data', () => {
    const refusal = judgeStored(
      postedPartner.logo,
      { partner: '{{trigger.data.partner}}' },
      { partner: postedPartner }
    )
    expect(refusal).toContain('data from run data may only name a file this run produced')
  })

  test('a file the config wrote out, its key filled in by the request, is read', () => {
    const data = { partner: { logo: { key: '{{trigger.data.logoKey}}', bucket: 'library' } } }
    expect(
      judgeStored(postedPartner.logo, data, { partner: { logo: postedPartner.logo } })
    ).toBeUndefined()
  })

  test('a written-out file whose bucket the request fills in is run data', () => {
    const data = { logo: { key: '{{trigger.data.key}}', bucket: '{{trigger.data.bucket}}' } }
    expect(judgeStored(postedPartner.logo, data, { logo: postedPartner.logo })).toBeDefined()
  })

  test('a file the config names elsewhere does not open another bucket', () => {
    const data = { logo: { key: 'library/logo.png', bucket: 'library' }, partner: '{{x}}' }
    const resolved = { logo: data.logo, partner: { logo: { key: 'library/logo.png' } } }
    expect(judgeStored({ key: 'library/logo.png' }, data, resolved)).toBeDefined()
    expect(
      judgeStored({ key: 'library/logo.png', bucket: 'library' }, data, resolved)
    ).toBeUndefined()
  })

  test('a file a step of this run wrote is read, whoever put it in data', () => {
    const steps = { render: { key: 'tmp/automations/badge.png' } }
    expect(
      judgeStored({ key: 'tmp/automations/badge.png' }, { logo: '{{steps.render}}' }, {}, steps)
    ).toBeUndefined()
  })

  test('a list written out item by item is read where the config wrote each file', () => {
    const data = { logos: [{ key: '{{trigger.data.a}}', bucket: 'library' }, '{{x}}'] }
    const resolved = {
      logos: [
        { key: 'a.png', bucket: 'library' },
        { key: 'b.png', bucket: 'library' },
      ],
    }
    expect(judgeStored({ key: 'a.png', bucket: 'library' }, data, resolved)).toBeUndefined()
    expect(judgeStored({ key: 'b.png', bucket: 'library' }, data, resolved)).toBeDefined()
  })

  test('a render outside a run (sovrium render) reads every file', () => {
    expect(
      storedFileRefusal(
        postedPartner.logo,
        { name: 'data', resolved: {} },
        {
          app,
          automation,
          runContext: undefined,
        }
      )
    ).toBeUndefined()
  })
})

describe('a configured asset or step filled in from run data', () => {
  test('a filled-in asset or step counts as run data', () => {
    const asset = fileRefOf(
      { asset: 'templates/salaries.html' },
      'template',
      runContext({ template: { asset: '{{trigger.data.template}}' } })
    )
    const step = fileRefsOf(
      [{ step: 'listed' }],
      'attachments',
      runContext({ attachments: [{ step: '{{trigger.data.step}}' }] })
    )
    expect(asset.origin).toBe('run-data')
    expect(step[0]?.origin).toBe('run-data')
  })

  test('the same references written out in full stay the configuration (the control)', () => {
    expect(
      fileRefOf(
        { asset: 'templates/badge.svg' },
        'template',
        runContext({ template: { asset: 'templates/badge.svg' } })
      ).origin
    ).toBe('config')
    expect(
      fileRefOf({ step: 'render' }, 'file', runContext({ file: { step: 'render' } })).origin
    ).toBe('config')
  })

  test('so a filled-in asset is refused, and a filled-in step only names a file step', () => {
    const scope = { app, automation, runContext: runContext({}) }
    const judgeFilled = (ref: unknown) =>
      fileRefRefusal({ ref, origin: 'run-data', prop: 'attachments' }, scope)
    expect(judgeFilled({ asset: 'templates/salaries.html' })).toContain('run data')
    expect(judgeFilled({ step: 'listed' })).toContain('run data')
    expect(judgeFilled({ step: 'render' })).toBeUndefined()
  })
})

const judgeConfigured = (step: string) =>
  fileRefRefusal(
    { ref: { step }, origin: 'config', prop: 'attachments' },
    { app, automation, runContext: runContext({}) }
  )

describe('a { step } reference only reads a step that writes files', () => {
  test('a step the configuration names that listed, read, set or removed is refused', () => {
    expect(judgeConfigured('listed')).toContain('writes no file')
    expect(judgeConfigured('meta')).toContain('writes no file')
    expect(judgeConfigured('echo')).toContain('writes no file')
    expect(judgeConfigured('cleanup')).toContain('writes no file')
    expect(judgeConfigured('nowhere')).toContain('writes no file')
  })

  test('a step that writes a file, nested ones included, is read', () => {
    expect(judgeConfigured('render')).toBeUndefined()
    expect(judgeConfigured('parts')).toBeUndefined()
  })

  test('inside a { file } wrapper too', () => {
    expect(
      fileRefRefusal(
        { ref: { file: { step: 'listed' }, pages: '1' }, origin: 'config', prop: 'inputs' },
        { app, automation, runContext: runContext({}) }
      )
    ).toContain('writes no file')
  })
})

const judgeName = (source: string, data: unknown, literal = false) =>
  assetNameRefusal(source, { name: 'data', literal }, runContext({ data }))

describe('assetNameRefusal — a picture named by a plain string', () => {
  test('a name written in the template is read', () => {
    expect(judgeName('images/logo.png', { brand: '{{trigger.data.brand}}' }, true)).toBeUndefined()
  })

  test('a name the configuration wrote out in data is read', () => {
    expect(judgeName('images/logo.png', { brand: { logo: 'images/logo.png' } })).toBeUndefined()
  })

  test('a name the run data supplied is refused, naming run data', () => {
    expect(judgeName('images/secret.png', { logo: '{{trigger.data.logo}}' })).toContain(
      'run data cannot name a declared asset'
    )
  })

  test('a render outside a run (sovrium render) reads every name', () => {
    expect(
      assetNameRefusal('images/secret.png', { name: 'data', literal: false }, undefined)
    ).toBeUndefined()
  })
})

describe('fileRefRefusal — a file an invite step wrote', () => {
  const inviteApp = {
    name: 'app',
    automations: [
      {
        name: 'send-invite',
        actions: [
          { name: 'invite', type: 'calendar', operator: 'exportIcs' },
          { name: 'mail', type: 'email', operator: 'send' },
        ],
      },
    ],
  } as unknown as App
  const scope = (previousSteps: ActionRunContext['previousSteps']) => ({
    app: inviteApp,
    automation: { name: 'send-invite', id: '1' } as AutomationContext,
    runContext: runContext({ attachments: ['{{steps.invite.file}}'] }, previousSteps),
  })
  const written = { key: 'tmp/automations/1-invite.ics', filename: 'invite.ics' }

  test('run data may name the `file` a calendar/exportIcs step returned', () => {
    const item = { ref: written, origin: 'run-data', prop: 'attachments' } as const
    expect(fileRefRefusal(item, scope({ invite: { file: written, uid: 'u@x' } }))).toBeUndefined()
  })

  test('a `file` beside the output of any other writing step names nothing it wrote', () => {
    const steps = { render: { key: 'tmp/automations/x.png', file: { key: 'payroll/bob.pdf' } } }
    const judged = fileRefRefusal(
      { ref: { key: 'payroll/bob.pdf' }, origin: 'run-data', prop: 'attachments' },
      { app, automation, runContext: runContext({ attachments: ['{{x}}'] }, steps) }
    )
    expect(judged).toContain('may only name a file this run produced')
  })

  test('but not another key beside it', () => {
    const item = {
      ref: { key: 'payroll/bob.pdf' },
      origin: 'run-data',
      prop: 'attachments',
    } as const
    expect(fileRefRefusal(item, scope({ invite: { file: written, uid: 'u@x' } }))).toContain(
      'may only name a file this run produced'
    )
  })

  test('a { step } reference finds the file an invite step returns beside its uid', () => {
    const sending = { name: 'send-invite', id: '1' } as AutomationContext
    expect(stepReturnsFileBeside(inviteApp, sending, 'invite')).toBe(true)
    expect(stepReturnsFileBeside(inviteApp, sending, 'mail')).toBe(false)
    expect(stepReturnsFileBeside(app, automation, 'render')).toBe(false)
  })

  test('run data may name by key a file the run ledger says a step of this run wrote', () => {
    const ledger = createRunWrittenFiles()
    ledger.record(UNATTRIBUTED_BUCKET, 'tmp/automations/9-invite.ics', RUN_BYTES)
    const fromCode = {
      app: inviteApp,
      automation: { name: 'send-invite', id: '1', writtenFiles: ledger } as AutomationContext,
      runContext: undefined,
    }
    const named = (ref: unknown) =>
      fileRefRefusal({ ref, origin: 'run-data', prop: 'attachments' }, fromCode)
    expect(named({ key: 'tmp/automations/9-invite.ics' })).toBeUndefined()
    expect(named('tmp/automations/9-invite.ics')).toBeUndefined()
    expect(named({ key: 'tmp/automations/9-invite.ics', bucket: 'library' })).toContain(
      'may only name a file this run produced'
    )
    expect(named({ key: 'payroll/bob.pdf' })).toContain('may only name a file this run produced')
  })
})
