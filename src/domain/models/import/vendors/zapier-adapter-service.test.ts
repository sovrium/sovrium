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
import { AppSchema } from '@/domain/models/app/app'
import { AutomationSchema } from '@/domain/models/app/automations/automation'
import { isAutomationFlow, planAutomations, type LibraryConnection } from '../flow/mapper-service'
import { adaptZapierExport, isZapierExport } from './zapier-adapter-service'

const SAMPLES = join(
  process.cwd(),
  'scripts',
  'baselines',
  'import-sources',
  'zapier',
  '2026-10-19',
  'samples'
)
const sample = (name: string): unknown =>
  JSON.parse(readFileSync(join(SAMPLES, name), 'utf-8')) as unknown

const SLACK: LibraryConnection = {
  env: ['SLACK_BOT_TOKEN'],
  operations: { 'post-message': ['channel', 'text'] },
  required: { 'post-message': ['channel', 'text'] },
  entry: (name) => ({
    name,
    type: 'bearer',
    props: { token: '$env.SLACK_BOT_TOKEN' },
    baseUrl: 'https://slack.com/api',
    operations: [
      {
        name: 'post-message',
        method: 'POST',
        path: '/chat.postMessage',
        params: {
          channel: { in: 'body', type: 'string', required: true },
          text: { in: 'body', type: 'string', required: true },
        },
      },
    ],
  }),
}
const context = { connection: (slug: string) => (slug === 'slack' ? SLACK : undefined) }

const decodes = (automation: unknown): boolean =>
  Schema.decodeUnknownResult(AutomationSchema)(automation)._tag === 'Success'

type Action = { readonly type: string; readonly operator: string; readonly props: unknown }
const kindsOf = (automation: Record<string, unknown> | undefined) =>
  ((automation?.['actions'] ?? []) as readonly Action[]).map((a) => `${a.type}/${a.operator}`)

/**
 * A synthetic corpus of API-dump Zaps: one Zap per file, steps with an app,
 * an action and a `type_of`, and no inputs. Every app identifier is one real
 * archives use; the Zaps themselves are invented.
 */
const step = (selected_api: string, action: string, type_of = 'write') => ({
  selected_api,
  action,
  type_of,
  auth_id: null,
})
const DUMPS = [
  {
    id: 501,
    title: 'Airtable lead to Slack',
    state: 'on',
    steps: [
      step('AirtableCLIAPI@2.4.1', 'newRecordInView', 'read'),
      step('AirtableCLIAPI@2.4.1', 'findRecord', 'search'),
      step('ZapierFormatterCLIAPI@1.0.8', 'text'),
      step('SlackCLIAPI@1.20.0', 'channel_message'),
    ],
  },
  {
    id: 502,
    title: 'Typeform answers to Mailjet',
    state: 'off',
    steps: [
      step('TypeformCLIAPI@1.3.0', 'entries_resthook_v2', 'read'),
      step('FilterAPI', 'filter', 'filter'),
      step('MailJetCLIAPI@1.1.0', 'send_email_with_template_v2'),
      step('DelayCLIAPI@1.0.0', 'delay_for'),
      step('AirtableCLIAPI@2.4.1', 'updateRecord'),
    ],
  },
  {
    id: 503,
    title: 'Hourly sync',
    steps: [
      step('ScheduleCLIAPI@1.7.0', 'everyHour', 'read'),
      step('WebHookAPI', 'get'),
      step('App64450CLIAPI@1.0.0', 'run_javascript'),
      step('SubZapCLIAPI@1.0.0', 'call_sub_zap'),
      step('GoogleDriveAPI', 'file'),
    ],
  },
  {
    id: 504,
    title: 'Inbound hook to Gmail',
    steps: [
      step('WebHookCLIAPI@1.0.0', 'hook_v2', 'read'),
      step('GoogleMailV2API', 'message'),
      step('HubSpotCLIAPI@1.4.18', 'upsert_contact'),
    ],
  },
]

describe('isZapierExport', () => {
  test('an export file and an API dump, one Zap or a list', () => {
    expect(isZapierExport(sample('zap-export.real.json'))).toBe(true)
    expect(isZapierExport(sample('zap-export.synthetic.json'))).toBe(true)
    expect(isZapierExport(DUMPS[0])).toBe(true)
    expect(isZapierExport(DUMPS)).toBe(true)
  })

  test('not the Workflow API page, and not a Make or n8n document', () => {
    expect(isZapierExport(sample('get-zaps-v2.synthetic.json'))).toBe(false)
    expect(isZapierExport({ name: 'x', flow: [] })).toBe(false)
    expect(isZapierExport([{ name: 'x', nodes: [], connections: {} }])).toBe(false)
  })
})

describe('the real "Export Zaps" download', () => {
  const read = adaptZapierExport([{ path: 'raw/zaps.json', json: sample('zap-export.real.json') }])
  const plan = planAutomations(read.flows.filter(isAutomationFlow), context)

  test('every Zap is read, off as it was in Zapier', () => {
    expect(read.flows.map((flow) => flow.name)).toEqual([
      'sovrium-fixture-paths',
      'sovrium-fixture-filter:',
      'sovrium-fixture-code',
    ])
    expect(read.flows.every((flow) => !flow.active)).toBe(true)
  })

  test('Paths become a branch, each path ordered and holding its own steps', () => {
    const [paths] = read.flows
    const branch = paths?.steps.find((one) => one.kind === 'branch')
    expect(branch?.kind === 'branch' ? branch.branches.map((one) => one.name) : []).toEqual([
      'Path A',
      'Path B',
    ])
    expect(paths?.edges).toEqual([
      { from: 'trigger', to: '2' },
      { from: '2', to: '6', branch: 'Path A' },
      { from: '2', to: '5', branch: 'Path B' },
    ])
    expect(kindsOf(plan.automations[0])).toEqual(['path/branch'])
  })

  test('the unconfigured schedule, filter and code are TODOs, and every automation validates', () => {
    expect(plan.automations.every((automation) => automation['enabled'] === false)).toBe(true)
    expect(plan.automations.every(decodes)).toBe(true)
    const targets = plan.todo.map((todo) => todo.target)
    expect(targets).toContain('automations.sovrium-fixture-filter.trigger')
    expect(targets).toContain('automations.sovrium-fixture-filter.actions.filter_filter')
    expect(targets).toContain('automations.sovrium-fixture-code.actions.code')
  })
})

describe('the synthetic export file', () => {
  const read = adaptZapierExport([
    { path: 'raw/zaps.json', json: sample('zap-export.synthetic.json') },
  ])
  const plan = planAutomations(read.flows.filter(isAutomationFlow), context)

  test('reads the daily schedule as cron and the Paths with their criteria', () => {
    expect(plan.automations[1]?.['trigger']).toEqual({ type: 'cron', expression: '0 9 * * *' })
    const [routing] = read.flows
    const branch = routing?.steps.find((one) => one.kind === 'branch')
    expect(branch?.kind === 'branch' ? branch.branches[1]?.condition?.rules[0]?.operator : '').toBe(
      'stop:exact'
    )
  })

  test('a one-step Zap still validates, with a TODO for its missing steps', () => {
    expect(plan.automations.every(decodes)).toBe(true)
    expect(plan.todo.map((todo) => todo.target)).toContain(
      'automations.untitled-zap.actions.nothing_yet'
    )
  })
})

describe('corpus: API-dump Zaps', () => {
  const read = adaptZapierExport(
    DUMPS.map((zap) => ({ path: `raw/zap-${String(zap.id)}.json`, json: zap }))
  )
  const plan = planAutomations(read.flows.filter(isAutomationFlow), context)

  test('every Zap becomes a disabled automation that validates', () => {
    expect(plan.automations.map((automation) => automation['name'])).toEqual([
      'airtable-lead-to-slack',
      'typeform-answers-to-mailjet',
      'hourly-sync',
      'inbound-hook-to-gmail',
    ])
    expect(plan.automations.every((automation) => automation['enabled'] === false)).toBe(true)
    expect(plan.automations.every(decodes)).toBe(true)
    expect(read.flows.map((flow) => flow.active)).toEqual([true, false, false, false])
  })

  test('a form not imported starts from a webhook; a schedule with no settings is a TODO', () => {
    expect(plan.automations[1]?.['trigger']).toEqual({ type: 'webhook', method: 'POST' })
    expect(plan.automations[2]?.['trigger']).toEqual({ type: 'manual' })
    expect(plan.todo.map((todo) => todo.target)).toContain('automations.hourly-sync.trigger')
    expect(plan.automations[3]?.['trigger']).toEqual({ type: 'webhook', method: 'POST' })
    expect(plan.automations[0]?.['trigger']).toEqual({ type: 'manual' })
  })

  test('every step is a TODO saying its inputs are not in the export', () => {
    const steps = read.flows.reduce((count, flow) => count + flow.steps.length, 0)
    const stepTodos = plan.todo.filter((todo) => todo.target.includes('.actions.'))
    expect(stepTodos).toHaveLength(steps)
    expect(
      stepTodos
        .filter((todo) => !todo.reason.startsWith('No registry row'))
        .every((todo) => todo.reason.includes('the export carries none of its inputs'))
    ).toBe(true)
    expect(
      stepTodos.find((todo) => todo.target.endsWith('slack_channel_message'))?.reason
    ).toContain("slack connection's post-message")
  })

  test('the trigger losses are reported', () => {
    expect(read.notes.map((note) => note.source)).toEqual([
      'Airtable lead to Slack › Airtable newRecordInView',
      'Typeform answers to Mailjet › Typeform entries_resthook_v2',
    ])
  })
})

/** A dump step that names its parent, as one-Zap API dumps listing `nodes` do. */
const node = (id: number, parent: number | null, selected_api: string | null, action: string) => ({
  id,
  parent_id: parent,
  root_id: parent === null ? null : 1,
  selected_api,
  action,
  type_of: parent === null ? 'read' : 'write',
})

const planOf = (documents: readonly { readonly path: string; readonly json: unknown }[]) => {
  const read = adaptZapierExport(documents)
  return { read, plan: planAutomations(read.flows.filter(isAutomationFlow), context) }
}

/** The planned automations as one app, decoded the way `sovrium validate` decodes it. */
const decodesAsApp = (plan: ReturnType<typeof planOf>['plan']): boolean =>
  Schema.decodeUnknownResult(AppSchema)({
    name: 'synthetic-app',
    automations: plan.automations,
    ...(plan.connections.length === 0
      ? {}
      : { connections: plan.connections.map((one) => one.entry) }),
    ...(plan.env.length === 0 ? {} : { env: plan.env }),
  })._tag === 'Success'

describe('a one-Zap dump listing its steps as `nodes`', () => {
  const nodes = [
    node(1, null, 'WebHookCLIAPI@1.0.0', 'hook_raw'),
    node(2, 1, 'FilterAPI', 'filter'),
  ]
  const zap = { id: 1, title: 'S', state: 'on', nodes }
  const { read, plan } = planOf([{ path: 'raw/z1.json', json: zap }])

  test('is a Zapier dump, and its Zap is read', () => {
    expect(isZapierExport(zap)).toBe(true)
    expect(read.flows.map((flow) => [flow.name, flow.active])).toEqual([['S', true]])
    expect(read.flows[0]?.edges).toEqual([{ from: 'trigger', to: '2' }])
    expect(decodesAsApp(plan)).toBe(true)
  })
})

describe('a Paths Zap in the dump shape', () => {
  const zap = {
    id: 7,
    title: 'Route leads',
    nodes: [
      node(1, null, 'WebHookCLIAPI@1.0.0', 'hook_raw'),
      node(2, 1, 'BranchingAPI', 'branch'),
      node(3, 2, 'BranchingAPI', 'filter'),
      node(4, 3, 'SlackCLIAPI@1.20.0', 'channel_message'),
      node(5, 2, 'BranchingAPI', 'filter'),
      node(6, 5, 'GoogleMailV2CLIAPI', 'message'),
      node(7, 6, 'DelayCLIAPI', 'delay_for'),
    ],
  }
  const { read, plan } = planOf([{ path: 'raw/paths.json', json: zap }])

  test('is read as an export file is: one path per filter, its steps under it; it validates', () => {
    const branch = read.flows[0]?.steps.find((one) => one.kind === 'branch')
    expect(branch?.kind === 'branch' ? branch.branches.map((one) => one.name) : []).toEqual([
      'Path 1',
      'Path 2',
    ])
    expect(read.flows[0]?.edges).toEqual([
      { from: 'trigger', to: '2' },
      { from: '2', to: '4', branch: 'Path 1' },
      { from: '2', to: '6', branch: 'Path 2' },
      { from: '6', to: '7' },
    ])
    expect(kindsOf(plan.automations[0])).toEqual(['path/branch'])
    const [action] = (plan.automations[0]?.['actions'] ?? []) as readonly Record<string, unknown>[]
    const paths = (action?.['props'] as { paths: readonly { actions: readonly unknown[] }[] }).paths
    expect(paths.map((path) => path.actions.length)).toEqual([1, 2])
    expect(decodesAsApp(plan)).toBe(true)
  })
})

describe('a Looping step in the dump shape', () => {
  const zap = {
    id: 8,
    title: 'Loop rows',
    nodes: [
      node(1, null, 'WebHookCLIAPI@1.0.0', 'hook_raw'),
      node(2, 1, 'ZapierLoopingCLIAPI@1.0.0', 'loop_values_line_items'),
      node(3, 2, 'SlackCLIAPI@1.20.0', 'channel_message'),
    ],
  }
  const { plan } = planOf([{ path: 'raw/loop.json', json: zap }])

  test('is a loop/each whose body is the steps under it, with a TODO for its list', () => {
    expect(kindsOf(plan.automations[0])).toEqual(['loop/each'])
    const [loop] = (plan.automations[0]?.['actions'] ?? []) as readonly Record<string, unknown>[]
    expect((loop?.['props'] as { actions: readonly unknown[] }).actions).toHaveLength(1)
    expect(plan.todo.some((todo) => todo.original.includes('values to loop over'))).toBe(true)
    expect(decodesAsApp(plan)).toBe(true)
  })
})

describe('a step whose app is null', () => {
  const zap = {
    id: 1,
    title: 'S',
    state: 'on',
    steps: [
      { id: 1, parent_id: null, selected_api: 'WebHookCLIAPI@1.0.0', action: 'hook_raw' },
      { id: 2, parent_id: 1, selected_api: null, action: null, type_of: 'write' },
    ],
  }
  const { read, plan } = planOf([{ path: 'raw/z.json', json: zap }])

  test('keeps the Zap and turns the step into a TODO saying the export names no app', () => {
    expect(read.flows.map((flow) => flow.name)).toEqual(['S'])
    expect(
      plan.todo.find((todo) => todo.target === 'automations.s.actions.step_with_no_app')?.reason
    ).toContain('names no app')
    expect(decodesAsApp(plan)).toBe(true)
  })
})

describe('a Zap whose trigger names no app', () => {
  const zap = {
    id: 1,
    title: 'S',
    state: 'on',
    nodes: [
      { id: 1, parent_id: null, selected_api: null, action: null, type_of: 'read' },
      { id: 2, parent_id: 1, selected_api: null, action: null, type_of: 'write' },
    ],
  }
  const { read, plan } = planOf([{ path: 'raw/z.json', json: zap }])

  test('is a Zap, kept with a manual start and a TODO saying the export names no app', () => {
    expect(isZapierExport(zap)).toBe(true)
    expect(read.flows.map((flow) => flow.name)).toEqual(['S'])
    expect(read.notes).toEqual([])
    expect(plan.automations[0]?.['trigger']).toEqual({ type: 'manual' })
    expect(plan.todo.find((todo) => todo.target === 'automations.s.trigger')?.reason).toContain(
      'names no app for this trigger'
    )
    expect(decodesAsApp(plan)).toBe(true)
  })

  test('an empty step list is still no Zap', () => {
    expect(isZapierExport({ id: 2, title: 'Empty', nodes: [] })).toBe(false)
  })
})

describe('nothing is dropped without a report line', () => {
  const read = adaptZapierExport([
    { path: 'raw/a.json', json: { id: 3, title: 'Empty', steps: [] } },
    {
      path: 'raw/b.json',
      json: [{ id: 4, title: 'Kept', steps: [step('WebHookAPI', 'hook')] }, 7],
    },
    { path: 'raw/c.json', json: { zaps: [{ id: 5, title: 'No nodes', nodes: {} }] } },
  ])

  test('a file with no Zap, an entry that is not one, and a Zap with no step', () => {
    expect(read.flows.map((flow) => flow.name)).toEqual(['Kept'])
    expect(read.notes.map((one) => one.source)).toEqual([
      'raw/a.json',
      'raw/b.json › entry 2',
      'raw/c.json › No nodes',
    ])
  })
})

/** A file holding one Zap whose only step is its trigger. */
const triggerOnly = (title: string, app: string, action: string) => ({
  path: `raw/${title}.json`,
  json: { id: 9, title, steps: [step(app, action, 'read')] },
})

describe('stand-in triggers', () => {
  const { plan } = planOf([
    triggerOnly('push', 'ZapierPushConvertedCLIAPI', 'push'),
    triggerOnly('parsed mail', 'MailParserIOCLIAPI', 'automatic_new_email'),
  ])

  test('a push starts by hand and a Mailparser email from a webhook, each with a TODO', () => {
    expect(plan.automations.map((one) => one['trigger'])).toEqual([
      { type: 'webhook', method: 'POST' },
      { type: 'manual' },
    ])
    const reasons = plan.todo.filter((todo) => todo.target.endsWith('.trigger'))
    expect(reasons.map((todo) => todo.target)).toEqual([
      'automations.parsed-mail.trigger',
      'automations.push.trigger',
    ])
    expect(reasons[0]?.reason).toContain('Mailparser')
    expect(reasons[1]?.reason).toContain('Chrome extension')
    expect(decodesAsApp(plan)).toBe(true)
  })
})

describe('a 110-character Zap title', () => {
  const title = `Sync ${'very long title word '.repeat(5)}`.trim().padEnd(110, 'x')
  const zap = { id: 1, title, steps: [step('WebHookAPI', 'hook')] }
  const { plan } = planOf([{ path: 'raw/1.json', json: zap }])

  test('becomes a name of at most 100 characters, the full title reported', () => {
    expect(String(plan.automations[0]?.['name'])).toMatch(/^sync-very-long-.{60,76}-[0-9a-f]{8}$/)
    expect(plan.unmapped.find((one) => one.kind === 'other')?.source).toBe(title)
    expect(decodesAsApp(plan)).toBe(true)
  })
})
