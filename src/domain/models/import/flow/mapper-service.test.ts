/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AutomationSchema } from '@/domain/models/app/automations/automation'
import { tokeniseMakeValue } from '../vendors/make-expression-service'
import { adaptN8nExport } from '../vendors/n8n-adapter-service'
import { tokeniseZapierValue } from '../vendors/zapier-expression-service'
import {
  isAutomationFlow,
  mapCanonicalFlow,
  planAutomations,
  type AutomationFlow,
  type LibraryConnection,
} from './mapper-service'

const SLACK: LibraryConnection = {
  env: ['SLACK_BOT_TOKEN'],
  operations: { 'post-message': ['channel', 'text', 'thread_ts'] },
  entry: (name, operations) => ({ name, type: 'bearer', operations }),
}

const flows = adaptN8nExport([
  {
    name: 'Route new leads',
    active: false,
    nodes: [
      { name: 'Lead webhook', type: 'n8n-nodes-base.webhook', parameters: { httpMethod: 'POST' } },
      {
        name: 'Score lead',
        type: 'n8n-nodes-base.code',
        parameters: { jsCode: 'const a = 1\nreturn [a]' },
      },
      {
        name: 'Notify sales',
        type: 'n8n-nodes-base.slack',
        parameters: {
          resource: 'message',
          operation: 'post',
          channel: '#sales',
          text: '=New {{ $node["Lead webhook"].json.body.name }} {{ $json.score }}',
        },
      },
    ],
    connections: {
      'Lead webhook': { main: [[{ node: 'Score lead' }]] },
      'Score lead': { main: [[{ node: 'Notify sales' }]] },
    },
  },
])

describe('planAutomations', () => {
  const plan = planAutomations(flows.filter(isAutomationFlow), {
    connection: (slug) => (slug === 'slack' ? SLACK : undefined),
  })

  test('writes every automation disabled, in run order', () => {
    const [automation] = plan.automations
    expect(automation).toMatchObject({
      name: 'route-new-leads',
      enabled: false,
      trigger: { type: 'webhook', method: 'POST' },
    })
    expect(
      (automation?.['actions'] as readonly { readonly name: string }[]).map((a) => a.name)
    ).toEqual(['score_lead', 'notify_sales'])
  })

  test('maps an app step to a connection call and rewrites its expressions', () => {
    const actions = plan.automations[0]?.['actions'] as readonly Record<string, unknown>[]
    expect(actions[1]).toEqual({
      name: 'notify_sales',
      type: 'connection',
      operator: 'call',
      props: {
        connection: 'slack',
        operation: 'post-message',
        params: {
          channel: '#sales',
          text: 'New {{trigger.data.body.name}} {{score_lead.result.score}}',
        },
      },
    })
    expect(plan.connections.map((one) => one.entry)).toEqual([
      { name: 'slack', type: 'bearer', operations: [] },
    ])
    expect(plan.section.connections).toEqual([
      {
        name: 'slack',
        library: 'slack',
        origin: 'library',
        reused: false,
        operations: ['post-message'],
        env: ['SLACK_BOT_TOKEN'],
      },
    ])
    expect(plan.section.env).toEqual(['SLACK_BOT_TOKEN'])
  })

  test('keeps a code step as a stub and a TODO quoting it', () => {
    expect(plan.todo).toContainEqual({
      domain: 'automations',
      target: 'automations.route-new-leads.actions.score_lead',
      original: 'const a = 1\nreturn [a]',
      reason: expect.any(String),
    })
    expect(plan.section.created).toEqual([
      {
        name: 'route-new-leads',
        source: 'Route new leads',
        enabled: false,
        sourceActive: false,
        todos: 1,
      },
    ])
  })

  test('applies the prefix in kebab case', () => {
    const prefixed = planAutomations(flows.filter(isAutomationFlow), {
      prefix: 'n8n_',
      connection: () => undefined,
    })
    expect(prefixed.automations[0]?.['name']).toBe('n8n-route-new-leads')
  })
})

/** A fake library: Slack and HubSpot, with the parameters their operations declare. */
const LIBRARY: Readonly<Record<string, LibraryConnection>> = {
  slack: SLACK,
  hubspot: {
    env: ['HUBSPOT_TOKEN'],
    operations: { 'post-v3-objects-contacts': ['email', 'company'] },
    entry: (name, operations) => ({ name, type: 'bearer', operations }),
  },
}
const context = { connection: (slug: string) => LIBRARY[slug] }

/** The automation decoded by the real schema, so a mapped entry is known to validate. */
const decodes = (automation: unknown): boolean =>
  Schema.decodeUnknownResult(AutomationSchema)(automation)._tag === 'Success'

type Action = {
  readonly name: string
  readonly type: string
  readonly operator: string
  readonly props: Record<string, unknown>
}
const actionsOf = (automation: Record<string, unknown>) =>
  automation['actions'] as readonly Action[]
const pathsOf = (action: Action | undefined) =>
  (action?.props['paths'] ?? []) as readonly {
    readonly name: string
    readonly condition?: unknown
    readonly actions: readonly Action[]
  }[]

const n8nNode = (name: string, type: string, typeVersion: number, parameters: unknown) => ({
  name,
  type,
  typeVersion,
  parameters,
})
const condition = (left: string, type: string, operation: string, right?: unknown) => ({
  conditions: {
    combinator: 'and',
    conditions: [
      {
        leftValue: left,
        rightValue: right ?? '',
        operator: { type, operation, ...(right === undefined ? { singleValue: true } : {}) },
      },
    ],
  },
})

describe('corpus: n8n', () => {
  const [triage] = adaptN8nExport([
    {
      name: 'Lead triage',
      active: true,
      nodes: [
        n8nNode('Webhook', 'n8n-nodes-base.webhook', 2, { httpMethod: 'POST' }),
        n8nNode(
          'Has email',
          'n8n-nodes-base.if',
          2,
          condition('={{ $json.body.email }}', 'string', 'notEmpty')
        ),
        n8nNode('Wait a bit', 'n8n-nodes-base.wait', 1, { amount: 5, unit: 'minutes' }),
        n8nNode('Each line', 'n8n-nodes-base.splitInBatches', 3, { batchSize: 1 }),
        n8nNode('Notify', 'n8n-nodes-base.slack', 2, {
          resource: 'message',
          operation: 'post',
          channel: '#sales',
          text: '=Line {{ $json.sku }} for {{ $("Webhook").item.json.body.email }}',
        }),
        n8nNode(
          'Only paid',
          'n8n-nodes-base.filter',
          2,
          condition('={{ $json.body.paid }}', 'boolean', 'equals', true)
        ),
        n8nNode('Stop', 'n8n-nodes-base.noOp', 1, {}),
      ],
      connections: {
        Webhook: { main: [[{ node: 'Only paid' }]] },
        'Only paid': { main: [[{ node: 'Has email' }]] },
        'Has email': { main: [[{ node: 'Wait a bit' }], [{ node: 'Stop' }]] },
        'Wait a bit': { main: [[{ node: 'Each line' }]] },
        'Each line': { main: [[], [{ node: 'Notify' }]] },
        Notify: { main: [[{ node: 'Each line' }]] },
      },
    },
  ])
  if (triage === undefined || !isAutomationFlow(triage)) throw new Error('not an n8n flow')
  const mapped = mapCanonicalFlow(triage, 'lead-triage', context)
  const actions = actionsOf(mapped.automation)

  test('a top-level filter gates the run, and the IF becomes a first-match path', () => {
    expect(actions.map((action) => `${action.name}:${action.type}/${action.operator}`)).toEqual([
      'only_paid:filter/continue',
      'has_email:path/branch',
    ])
    expect(actions[1]?.props['mode']).toBe('first-match')
    expect(pathsOf(actions[1]).map((path) => path.name)).toEqual(['true', 'otherwise'])
  })

  test('the wait and the loop nest in the true path; the loop body reads the item', () => {
    const [wait, loop] = pathsOf(actions[1])[0]?.actions ?? []
    expect(wait).toMatchObject({ type: 'delay', operator: 'wait', props: { duration: '5m' } })
    expect(loop).toMatchObject({ type: 'loop', operator: 'each' })
    const [notify] = (loop?.props['actions'] ?? []) as readonly Action[]
    expect((notify?.props['params'] as Record<string, unknown>)['text']).toBe(
      'Line {{loop.item.sku}} for {{trigger.data.body.email}}'
    )
  })

  test('the loop list has no Sovrium reference and is a TODO; the no-op is dropped and said so', () => {
    expect(mapped.todo.map((todo) => todo.target)).toEqual([
      'automations.lead-triage.actions.each_line',
    ])
    expect(mapped.unmapped.map((note) => note.source)).toEqual(['Lead triage › Stop'])
    expect(decodes(mapped.automation)).toBe(true)
  })

  test('a step reference follows the derived name, unique and reserved-word safe', () => {
    const [flow] = adaptN8nExport([
      {
        name: 'Names',
        nodes: [
          n8nNode('Start', 'n8n-nodes-base.manualTrigger', 1, {}),
          n8nNode('Loop', 'n8n-nodes-base.httpRequest', 4, {
            method: 'GET',
            url: 'https://a.test',
          }),
          n8nNode('loop!', 'n8n-nodes-base.httpRequest', 4, {
            method: 'GET',
            url: '={{ $node["Loop"].json.next }}',
          }),
        ],
        connections: {
          Start: { main: [[{ node: 'Loop' }]] },
          Loop: { main: [[{ node: 'loop!' }]] },
        },
      },
    ])
    if (flow === undefined || !isAutomationFlow(flow)) throw new Error('not an n8n flow')
    const named = actionsOf(mapCanonicalFlow(flow, 'names', context).automation)
    expect(named.map((action) => action.name)).toEqual(['loop_2', 'loop_3'])
    expect(named[1]?.props['url']).toBe('{{loop_2.result.next}}')
  })
})

const make = (value: string) => tokeniseMakeValue(value, '1')

describe('corpus: Make', () => {
  /** The pinned router blueprint, as a Make adapter parses it. */
  const router: AutomationFlow = {
    tool: 'make',
    sourceId: '1',
    name: 'Lead routing',
    active: true,
    trigger: { kind: 'webhook' },
    steps: [
      {
        id: '2',
        name: 'Router',
        kind: 'branch',
        branches: [
          {
            name: 'Enterprise leads',
            condition: {
              combinator: 'and',
              rules: [
                { left: make('{{1.plan}}'), operator: 'text:equal', right: 'enterprise' },
                { left: make('{{1.seats}}'), operator: 'number:greater', right: '50' },
              ],
            },
          },
          {
            name: 'Has line items',
            condition: {
              combinator: 'and',
              rules: [{ left: make('{{1.items}}'), operator: 'exist' }],
            },
          },
          {
            name: 'Everything else',
            condition: {
              combinator: 'or',
              rules: [
                { left: make('{{1.plan}}'), operator: 'text:notequal', right: 'enterprise' },
                { left: make('{{1.signedUp}}'), operator: 'date:greater', right: '2026-01-01' },
              ],
            },
          },
        ],
      },
      {
        id: '3',
        name: 'HTTP',
        kind: 'http',
        method: 'post',
        url: 'https://crm.example.com/api/contacts',
        headers: {},
        body: make('{"email":"{{1.email}}"}'),
      },
      {
        id: '5',
        name: 'Set crm id',
        kind: 'app-action',
        app: 'util:SetVariable2',
        operation: '',
        inputs: { name: 'crmId', value: make('{{3.data.id}}') },
      },
      { id: '6', name: 'Iterator', kind: 'loop', over: make('{{1.items}}') },
      {
        id: '7',
        name: 'Aggregator',
        kind: 'app-action',
        app: 'builtin:BasicAggregator',
        operation: '',
        inputs: { sku: make('{{6.sku}}') },
      },
      {
        id: '8',
        name: 'Slack',
        kind: 'app-action',
        app: 'slack:CreateMessage',
        operation: '',
        inputs: {
          channel: 'C1',
          text: make(
            'New lead {{1.email}} with {{length(7.array)}} items on {{formatDate(now; "DD/MM/YYYY")}}'
          ),
        },
      },
      {
        id: '9',
        name: 'Google Sheets',
        kind: 'app-action',
        app: 'google-sheets:addRow',
        operation: '',
        inputs: { values: { '0': make('{{formatDate(now; "YYYY-MM-DD")}}') } },
      },
    ],
    edges: [
      { from: 'trigger', to: '2' },
      { from: '2', to: '3', branch: 'Enterprise leads' },
      { from: '3', to: '5' },
      { from: '2', to: '6', branch: 'Has line items' },
      { from: '6', to: '7', branch: 'done' },
      { from: '7', to: '8' },
      { from: '2', to: '9', branch: 'Everything else' },
    ],
  }
  const mapped = mapCanonicalFlow(router, 'lead-routing', context)
  const [branch] = actionsOf(mapped.automation)

  test('a router becomes independent filtered paths that all run when they match', () => {
    expect(branch).toMatchObject({
      type: 'path',
      operator: 'branch',
      props: { mode: 'all-matching' },
    })
    expect(pathsOf(branch).map((path) => path.name)).toEqual([
      'Enterprise leads',
      'Has line items',
      'Everything else',
    ])
    expect(pathsOf(branch)[2]?.condition).toEqual({
      logic: 'or',
      conditions: [
        { field: '{{trigger.data.body.plan}}', operator: 'notEquals', value: 'enterprise' },
      ],
    })
  })

  test('expressions, functions and date patterns translate; a data/set names its variable', () => {
    const [http, set] = pathsOf(branch)[0]?.actions ?? []
    expect(http?.props['body']).toBe('{"email":"{{trigger.data.body.email}}"}')
    expect(set).toEqual({
      name: 'set_crm_id',
      type: 'data',
      operator: 'set',
      props: { fields: { crmId: '{{http.result.data.id}}' } },
    })
    const [loop, , slack] = pathsOf(branch)[1]?.actions ?? []
    expect(loop?.props['items']).toBe('{{trigger.data.body.items}}')
    expect(slack).toMatchObject({
      type: 'connection',
      props: { connection: 'slack', operation: 'post-message' },
    })
    expect((slack?.props['params'] as Record<string, unknown>)['text']).toBe(
      'New lead {{trigger.data.body.email}} with {{length aggregator.result.array}} items on {{formatDate (now) "dd/MM/yyyy"}}'
    )
  })

  test('a webhook payload field is read under body; another trigger reads its data directly', () => {
    const [http] = pathsOf(branch)[0]?.actions ?? []
    expect(http?.props['body']).toBe('{"email":"{{trigger.data.body.email}}"}')
    const scheduled = mapCanonicalFlow(
      { ...router, trigger: { kind: 'schedule', cron: '0 9 * * *' } },
      'lead-routing',
      context
    )
    const [first] = pathsOf(actionsOf(scheduled.automation)[0])[0]?.actions ?? []
    expect(first?.props['body']).toBe('{"email":"{{trigger.data.email}}"}')
  })

  test('an operator, an aggregator and an app with no row are TODOs quoting the original', () => {
    const originals = mapped.todo.map((todo) => todo.original)
    expect(originals.some((original) => original.includes('date:greater'))).toBe(true)
    expect(originals.some((original) => original.includes('builtin:BasicAggregator'))).toBe(true)
    expect(originals.some((original) => original.includes('google-sheets:addRow'))).toBe(true)
    expect(mapped.automation['enabled']).toBe(false)
    expect(decodes(mapped.automation)).toBe(true)
  })
})

const zap = (value: string, steps = new Map<string, string>()) =>
  tokeniseZapierValue(value, { trigger: '1', alias: (alias) => steps.get(alias) })

describe('corpus: Zapier', () => {
  const digest: AutomationFlow = {
    tool: 'zapier',
    sourceId: '102',
    name: 'Daily digest',
    active: true,
    trigger: { kind: 'schedule', interval: 'daily at 09:00' },
    steps: [
      {
        id: '2',
        name: 'Run JavaScript',
        kind: 'code',
        lang: 'javascript',
        source: 'return { today: new Date().toISOString() };',
      },
      {
        id: '3',
        name: 'Post to Slack',
        kind: 'app-action',
        app: 'SlackAPI',
        operation: 'send_channel_message',
        inputs: { channel: 'C1', text: zap('Digest for {{2__today}}') },
      },
    ],
    edges: [
      { from: 'trigger', to: '2' },
      { from: '2', to: '3' },
    ],
  }
  const paths: AutomationFlow = {
    tool: 'zapier',
    sourceId: '101',
    name: 'Route new leads',
    active: false,
    trigger: { kind: 'webhook', method: 'POST' },
    steps: [
      {
        id: '2',
        name: 'Paths',
        kind: 'branch',
        branches: [
          {
            name: 'Path A: enterprise',
            condition: {
              combinator: 'and',
              rules: [{ left: zap('{{1__plan}}'), operator: 'exact', right: 'enterprise' }],
            },
          },
          { name: 'Path B: everyone else' },
        ],
      },
      {
        id: '4',
        name: 'Create HubSpot contact',
        kind: 'app-action',
        app: 'HubSpotCLIAPI',
        operation: 'create_contact',
        inputs: { email: zap('{{1__email}}'), company: zap('{{1__company}}') },
      },
      {
        id: '6',
        name: 'Add row',
        kind: 'app-action',
        app: 'GoogleSheetsV2API',
        operation: 'add_row',
        inputs: { COL$A: zap('{{1__email}}') },
      },
    ],
    edges: [
      { from: 'trigger', to: '2' },
      { from: '2', to: '4', branch: 'Path A: enterprise' },
      { from: '2', to: '6', branch: 'Path B: everyone else' },
    ],
  }
  const plan = planAutomations([paths, digest], context)

  test('a path with rules and a fallback path; the code step is a stub; the schedule becomes cron', () => {
    const [routing, daily] = plan.automations
    expect(actionsOf(routing ?? {})[0]?.props['mode']).toBe('first-match')
    expect(daily?.['trigger']).toEqual({ type: 'cron', expression: '0 9 * * *' })
    const [code, slack] = actionsOf(daily ?? {})
    expect(code).toMatchObject({ type: 'code', operator: 'runTypescript' })
    expect((slack?.props['params'] as Record<string, unknown>)['text']).toBe(
      'Digest for {{run_java_script.result.today}}'
    )
  })

  test('installs each connection once, with its env names, and lists the TODOs', () => {
    expect(plan.connections.map((one) => one.name)).toEqual(['hubspot', 'slack'])
    expect(plan.section.env).toEqual(['HUBSPOT_TOKEN', 'SLACK_BOT_TOKEN'])
    expect(plan.todo.map((todo) => todo.target)).toEqual([
      'automations.route-new-leads.actions.add_row',
      'automations.daily-digest.actions.run_java_script',
    ])
    expect(plan.automations.every(decodes)).toBe(true)
  })
})

describe('capability URLs', () => {
  const relay = adaptN8nExport([
    {
      name: 'Relay to Zapier',
      active: true,
      nodes: [
        n8nNode('Every day', 'n8n-nodes-base.scheduleTrigger', 1.2, {
          rule: { interval: [{ field: 'cronExpression', expression: '0 8 * * *' }] },
        }),
        n8nNode('Post', 'n8n-nodes-base.httpRequest', 4.2, {
          method: 'POST',
          url: 'https://hooks.zapier.com/hooks/catch/123/abc/',
        }),
        n8nNode('List', 'n8n-nodes-base.httpRequest', 4.2, {
          method: 'GET',
          url: 'https://api.example.com/contacts?page=1',
        }),
      ],
      connections: {
        'Every day': { main: [[{ node: 'Post', type: 'main', index: 0 }]] },
        Post: { main: [[{ node: 'List', type: 'main', index: 0 }]] },
      },
    },
  ])
  const plan = planAutomations(relay.filter(isAutomationFlow), context)
  const [automation] = plan.automations

  test('a credential URL is read from a declared env variable, never written', () => {
    const [post, list] = actionsOf(automation as Record<string, unknown>)
    expect(post?.props['url']).toBe('$env.RELAY_TO_ZAPIER_POST_URL')
    expect(list?.props['url']).toBe('https://api.example.com/contacts?page=1')
    expect(JSON.stringify(plan)).not.toContain('catch/123')
    expect(plan.env).toEqual([
      expect.objectContaining({ key: 'RELAY_TO_ZAPIER_POST_URL', required: false }),
    ])
    expect(plan.section.env).toEqual(['RELAY_TO_ZAPIER_POST_URL'])
    expect(decodes(automation)).toBe(true)
  })

  test('the report names the variable and quotes the host only', () => {
    const note = plan.unmapped.find((item) => item.reason.includes('RELAY_TO_ZAPIER_POST_URL'))
    expect(note?.reason).toContain('hooks.zapier.com')
    expect(note?.fallback).toBe('$env.RELAY_TO_ZAPIER_POST_URL')
  })
})

describe("n8n nodes left at n8n's defaults", () => {
  const [flow] = adaptN8nExport([
    {
      name: 'Defaults',
      active: false,
      nodes: [
        n8nNode('Start', 'n8n-nodes-base.manualTrigger', 1, {}),
        n8nNode('Notify', 'n8n-nodes-base.slack', 2, { channel: '#sales', text: 'Hello' }),
        n8nNode('Remember', 'n8n-nodes-base.set', 3.4, {
          mode: 'raw',
          jsonOutput: '={{ { "tier": "gold" } }}',
        }),
      ],
      connections: {
        Start: { main: [[{ node: 'Notify' }]] },
        Notify: { main: [[{ node: 'Remember' }]] },
      },
    },
  ])
  if (flow === undefined || !isAutomationFlow(flow)) throw new Error('fixture')
  const mapped = mapCanonicalFlow(flow, 'defaults', context)
  const [notify, remember] = actionsOf(mapped.automation)

  test('an app node that names no operation performs the default n8n applies', () => {
    expect(notify).toMatchObject({
      type: 'connection',
      operator: 'call',
      props: { connection: 'slack', operation: 'post-message' },
    })
  })

  test('a node whose registry row exists says why its parameters did not carry over (a Set node in raw JSON mode)', () => {
    expect(remember).toMatchObject({ type: 'code', operator: 'runTypescript' })
    const reason = mapped.todo.find((todo) => todo.original.includes('n8n-nodes-base.set'))?.reason
    expect(reason).toContain('maps to data/set')
    expect(reason).not.toContain('No registry row')
  })
})

/** A webhook, the given Set node, and an HTTP step reading `read`, mapped. */
const setFlow = (setNode: unknown, read: string) => {
  const [flow] = adaptN8nExport([
    {
      name: 'Set',
      active: false,
      nodes: [
        n8nNode('Hook', 'n8n-nodes-base.webhook', 2, { httpMethod: 'POST', path: 'x' }),
        setNode,
        n8nNode('Post', 'n8n-nodes-base.httpRequest', 4.2, {
          method: 'POST',
          url: 'https://crm.example.com/x',
          sendBody: true,
          bodyParameters: { parameters: [{ name: 'read', value: read }] },
        }),
      ],
      connections: {
        Hook: { main: [[{ node: 'Remember' }]] },
        Remember: { main: [[{ node: 'Post' }]] },
      },
    },
  ])
  if (flow === undefined || !isAutomationFlow(flow)) throw new Error('fixture')
  const mapped = mapCanonicalFlow(flow, 'set', context)
  const [remember, post] = actionsOf(mapped.automation)
  return { mapped, remember, read: JSON.stringify(post?.props['body']) }
}

describe('an n8n Edit Fields (Set) node', () => {
  test('its assignments become named fields, typed literals kept, and a later $json reads .result', () => {
    const { mapped, remember, read } = setFlow(
      n8nNode('Remember', 'n8n-nodes-base.set', 3.4, {
        assignments: {
          assignments: [
            { name: 'tier', value: '={{ $json.body.plan }}', type: 'string' },
            { name: 'score', value: '42', type: 'number' },
            { name: 'tags', value: '["a","b"]', type: 'array' },
          ],
        },
      }),
      '={{ $json.tier }}'
    )
    expect(remember).toEqual({
      name: 'remember',
      type: 'data',
      operator: 'set',
      props: { fields: { tier: '{{trigger.data.body.plan}}', score: 42, tags: ['a', 'b'] } },
    })
    expect(read).toContain('{{remember.result.tier}}')
    expect(mapped.unmapped).toEqual([])
    expect(decodes(mapped.automation)).toBe(true)
  })

  test('a non-identifier name is snake case and the reference follows; a dotted name nests', () => {
    const { mapped, remember, read } = setFlow(
      n8nNode('Remember', 'n8n-nodes-base.set', 3.4, {
        assignments: {
          assignments: [
            { name: 'first name', value: 'Ada', type: 'string' },
            { name: 'address.city', value: 'Lyon', type: 'string' },
          ],
        },
      }),
      '={{ $json["first name"] }} {{ $json.address.city }}'
    )
    expect(remember?.props).toEqual({ fields: { first_name: 'Ada', address: { city: 'Lyon' } } })
    expect(read).toContain('{{remember.result.first_name}} {{remember.result.address.city}}')
    expect(decodes(mapped.automation)).toBe(true)
  })

  test('the older typed values groups map too, and keeping the other input fields is a loss', () => {
    const { mapped, remember } = setFlow(
      n8nNode('Remember', 'n8n-nodes-base.set', 2, {
        values: {
          string: [{ name: 'tier', value: 'gold' }],
          number: [{ name: 'score', value: 7 }],
          boolean: [{ name: 'vip', value: 'true' }],
        },
      }),
      'x'
    )
    expect(remember?.props).toEqual({ fields: { tier: 'gold', score: 7, vip: true } })
    expect(mapped.unmapped.map((note) => note.reason).join(' ')).toContain('other fields')
  })
})

describe('a library call missing a parameter its operation requires (DEC-758)', () => {
  const strict = {
    connection: (slug: string) =>
      slug === 'slack' ? { ...SLACK, required: { 'post-message': ['channel'] } } : undefined,
  }
  const [flow] = adaptN8nExport([
    {
      name: 'Missing channel',
      active: false,
      nodes: [
        n8nNode('Start', 'n8n-nodes-base.manualTrigger', 1, {}),
        n8nNode('Notify', 'n8n-nodes-base.slack', 2.2, {
          select: 'channel',
          channelId: { __rl: true, value: 'C0000000001', mode: 'id' },
          text: 'Hello',
        }),
      ],
      connections: { Start: { main: [[{ node: 'Notify' }]] } },
    },
  ])
  if (flow === undefined || !isAutomationFlow(flow)) throw new Error('fixture')
  const mapped = mapCanonicalFlow(flow, 'missing-channel', strict)

  test('stays a typed call, the parameter a placeholder its TODO names', () => {
    const [notify] = actionsOf(mapped.automation)
    expect(notify).toMatchObject({
      type: 'connection',
      operator: 'call',
      props: {
        connection: 'slack',
        operation: 'post-message',
        params: { channel: '{{todo.channel}}' },
      },
    })
    expect(mapped.todo[0]?.reason).toContain('`channel`')
    expect(decodes(mapped.automation)).toBe(true)
  })
})

describe('a flow with no step, and a step whose export carries no inputs', () => {
  const bare: AutomationFlow = {
    tool: 'zapier',
    sourceId: '9',
    name: 'Only a trigger',
    active: false,
    trigger: { kind: 'webhook' },
    steps: [
      {
        id: '2',
        name: 'Tell sales',
        kind: 'app-action',
        app: 'SlackCLIAPI',
        operation: 'channel_message',
        inputs: {},
        withoutInputs: true,
      },
    ],
    edges: [{ from: 'trigger', to: '2' }],
  }

  test('a flow with no step gets a no-op and a TODO, so it validates', () => {
    const mapped = mapCanonicalFlow({ ...bare, steps: [], edges: [] }, 'only-a-trigger', context)
    expect(actionsOf(mapped.automation)).toEqual([
      { name: 'nothing_yet', type: 'data', operator: 'set', props: { value: '' } },
    ])
    expect(mapped.todo.map((todo) => todo.target)).toEqual([
      'automations.only-a-trigger.actions.nothing_yet',
    ])
    expect(decodes(mapped.automation)).toBe(true)
  })

  test('a step without inputs names its target and says the inputs are not in the export', () => {
    const mapped = mapCanonicalFlow(bare, 'only-a-trigger', context)
    expect(mapped.todo[0]?.reason).toBe(
      `Zapier's Slack step "channel message" (SlackCLIAPI channel_message) maps to the slack connection's post-message, but the export carries none of its inputs: set them by hand.`
    )
    expect(decodes(mapped.automation)).toBe(true)
  })
})

/** A one-node n8n workflow named `name`. */
const workflow = (name: string) => ({
  name,
  active: false,
  nodes: [{ name: 'Start', type: 'n8n-nodes-base.manualTrigger', parameters: {} }],
  connections: {},
})

/** The plan of n8n workflows named `names`, `--prefix` applied when given. */
const planNamed = (names: readonly string[], prefix?: string) =>
  planAutomations(adaptN8nExport(names.map(workflow)).filter(isAutomationFlow), {
    connection: () => undefined,
    ...(prefix === undefined ? {} : { prefix }),
  })

describe('planAutomations: a name longer than an automation name holds', () => {
  const title = `Sync ${'very long title word '.repeat(5)}`.trim().padEnd(110, 'x')
  const twice = planNamed([title, `${title} again`, title], 'crm')
  const names = twice.automations.map((one) => String(one['name']))

  test('is cut to 100 characters, the same on every run, and unique', () => {
    expect(names.every((name) => name.length <= 100)).toBe(true)
    expect(new Set(names).size).toBe(3)
    expect(names[0]).toMatch(/^crm-sync-very-long-title-word-.*-[0-9a-f]{8}$/)
    expect(planNamed([title], 'crm').automations[0]?.['name']).toBe(names[0])
    expect(twice.automations.every(decodes)).toBe(true)
  })

  test('reports each cut name with its full title; a name that fits is not reported', () => {
    const cut = twice.unmapped.filter((one) => one.kind === 'other')
    expect(cut.map((one) => [one.source, one.fallback])).toEqual([
      [title, names[0]],
      [`${title} again`, names[1]],
      [title, names[2]],
    ])
    expect(planNamed(['Short']).unmapped.filter((one) => one.kind === 'other')).toEqual([])
  })
})
