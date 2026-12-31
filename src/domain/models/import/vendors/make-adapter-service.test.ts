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
import { AutomationSchema } from '@/domain/models/app/automations/automation'
import { CanonicalFlowSchema, type CanonicalFlow } from '../canonical-flow'
import { isAutomationFlow, mapCanonicalFlow, type LibraryConnection } from '../flow/mapper-service'
import { adaptMakeBlueprint, adaptMakeExport, isMakeBlueprint } from './make-adapter-service'

/** The pinned Make captures. */
const SAMPLES = join(
  import.meta.dir,
  '../../../../../scripts/baselines/import-sources/make/2026-10-19/samples'
)
const sample = (name: string): unknown =>
  JSON.parse(readFileSync(join(SAMPLES, name), 'utf-8')) as unknown

const EXPORT_FILE = sample('export-blueprint.real.json')
const API_BLUEPRINT = sample('get-blueprint.real.json')
const ROUTER_BLUEPRINT = sample('get-blueprint-router.synthetic.json')
const SCENARIO_LIST = sample('list-scenarios.real.json')

const SLACK: LibraryConnection = {
  env: ['SLACK_BOT_TOKEN'],
  operations: { 'post-message': ['channel', 'text', 'thread_ts'] },
  entry: (name, operations) => ({ name, type: 'bearer', operations }),
}
const context = { connection: (slug: string) => (slug === 'slack' ? SLACK : undefined) }

const decodesAsFlow = (flow: unknown): boolean =>
  Schema.decodeUnknownResult(CanonicalFlowSchema)(flow)._tag === 'Success'

const decodesAsAutomation = (automation: unknown): boolean =>
  Schema.decodeUnknownResult(AutomationSchema)(automation)._tag === 'Success'

const mapped = (flow: CanonicalFlow | undefined) => {
  if (flow === undefined || !isAutomationFlow(flow)) throw new Error('not a Make flow')
  return mapCanonicalFlow(flow, 'lead-routing', context)
}

const stepById = (flow: CanonicalFlow | undefined, id: string) =>
  flow?.steps.find((step) => step.id === id)

describe('isMakeBlueprint', () => {
  test('recognises the export file and the API envelope', () => {
    expect(isMakeBlueprint(EXPORT_FILE)).toBe(true)
    expect(isMakeBlueprint(API_BLUEPRINT)).toBe(true)
    expect(isMakeBlueprint(ROUTER_BLUEPRINT)).toBe(true)
  })

  test('refuses an n8n workflow, a scenario list and an empty flow', () => {
    expect(isMakeBlueprint({ name: 'x', nodes: [], connections: {} })).toBe(false)
    expect(isMakeBlueprint(SCENARIO_LIST)).toBe(false)
    expect(isMakeBlueprint({ name: 'x', flow: [] })).toBe(false)
    expect(isMakeBlueprint({ name: 'x', flow: [{ id: 1, module: 'not a module' }] })).toBe(false)
  })
})

describe('adaptMakeBlueprint on the real export file', () => {
  const flow = adaptMakeBlueprint(EXPORT_FILE)

  test('is a valid CanonicalFlow, switched off, with no schedule to read', () => {
    expect(decodesAsFlow(flow)).toBe(true)
    expect(flow?.name).toBe('sovrium-fixture-lead-routing')
    expect(flow?.active).toBe(false)
    expect(flow?.trigger).toMatchObject({ kind: 'unknown', sourceType: 'scheduling' })
  })

  test('the router is an all-matching branch whose else route is the fallback', () => {
    const router = stepById(flow, '2')
    expect(router).toMatchObject({ kind: 'branch', mode: 'all-matching' })
    const branches = router?.kind === 'branch' ? router.branches : []
    expect(branches.map((branch) => branch.name)).toEqual([
      'Pro plan',
      'Has tags',
      'Everything else',
    ])
    expect(branches[0]?.condition).toMatchObject({
      combinator: 'and',
      rules: [{ operator: 'text:equal', right: 'pro' }],
    })
    expect(branches[1]?.condition?.rules[0]?.operator).toBe('exist')
    expect(branches[2]?.condition).toBeUndefined()
  })

  test("a route's first-module filter is its condition, not a second gate", () => {
    expect(flow?.steps.some((step) => step.kind === 'filter')).toBe(false)
  })

  test('the iterator is a loop, and its aggregator follows it', () => {
    expect(stepById(flow, '6')).toMatchObject({ kind: 'loop' })
    expect(flow?.edges).toContainEqual({ from: '6', to: '7', branch: 'done' })
  })

  test('the if-else is a first-match branch with an else fallback, rejoining at the merge', () => {
    const ifElse = stepById(flow, '9')
    expect(ifElse).toMatchObject({ kind: 'branch', mode: 'first-match' })
    const branches = ifElse?.kind === 'branch' ? ifElse.branches : []
    expect(branches.map((branch) => branch.name)).toEqual(['Example address', 'Else'])
    expect(branches[1]?.condition).toBeUndefined()
    expect(flow?.edges).toContainEqual({ from: '11', to: '12' })
    expect(flow?.edges).toContainEqual({ from: '10', to: '12' })
  })

  test('a merge that outputs values per branch is quoted, not guessed', () => {
    expect(stepById(flow, '12')).toMatchObject({
      kind: 'unknown',
      sourceType: 'builtin:BasicMerge',
    })
  })

  test('the Break error handler is quoted after the module it guards', () => {
    expect(stepById(flow, '4')).toMatchObject({
      kind: 'unknown',
      sourceType: 'onerror:builtin:Break',
    })
    expect(flow?.edges).toContainEqual({ from: '3', to: '4' })
  })

  test('the HTTP module is an http step with its raw body tokenised', () => {
    const http = stepById(flow, '3')
    expect(http).toMatchObject({
      kind: 'http',
      method: 'POST',
      url: 'https://crm.example.com/api/leads',
      headers: { 'Content-Type': 'application/json' },
    })
    expect(http?.kind === 'http' ? http.body : undefined).toMatchObject({ kind: 'expression' })
  })

  test('maps onto a valid, disabled automation', () => {
    const result = mapped(flow)
    expect(decodesAsAutomation(result.automation)).toBe(true)
    expect(result.automation['enabled']).toBe(false)
    const reasons = result.todo.map((item) => item.original).join('\n')
    expect(reasons).toContain('json:ParseJSON')
    expect(reasons).toContain('builtin:Break')
    expect(reasons).toContain('builtin:BasicMerge')
  })
})

describe('adaptMakeBlueprint on the API envelope', () => {
  test('reads the schedule the envelope carries', () => {
    const flow = adaptMakeBlueprint(API_BLUEPRINT)
    expect(flow?.trigger).toEqual({ kind: 'schedule', interval: 'every 15 minutes' })
    expect(mapped(flow).automation['trigger']).toEqual({
      type: 'cron',
      expression: '*/15 * * * *',
    })
  })

  test('the export file and the API answer give the same steps', () => {
    const fromFile = adaptMakeBlueprint(EXPORT_FILE)
    const fromApi = adaptMakeBlueprint(API_BLUEPRINT)
    expect(fromApi?.steps).toEqual(fromFile?.steps ?? [])
    expect(fromApi?.edges).toEqual(fromFile?.edges ?? [])
  })
})

describe('adaptMakeBlueprint on the router blueprint', () => {
  const flow = adaptMakeBlueprint(ROUTER_BLUEPRINT)

  test('a webhook module is the trigger, and references to it read the trigger', () => {
    expect(flow?.trigger).toEqual({ kind: 'webhook' })
    const router = stepById(flow, '2')
    const rules = router?.kind === 'branch' ? router.branches[0]?.condition?.rules : []
    expect(rules?.[0]?.left).toMatchObject({ tokens: [{ kind: 'ref', root: 'trigger' }] })
  })

  test('OR-ed single rules are one OR condition', () => {
    const router = stepById(flow, '2')
    const last = router?.kind === 'branch' ? router.branches[2] : undefined
    expect(last?.condition?.combinator).toBe('or')
    expect(last?.condition?.rules.map((rule) => rule.operator)).toEqual([
      'text:notequal',
      'notexist',
    ])
  })

  test('a connection reference is not an input, and an unmapped app is a TODO', () => {
    const slack = stepById(flow, '8')
    expect(slack?.kind === 'app-action' ? Object.keys(slack.inputs) : []).toEqual([
      'channel',
      'text',
    ])
    const result = mapped(flow)
    expect(decodesAsAutomation(result.automation)).toBe(true)
    expect(result.calls).toContainEqual(
      expect.objectContaining({ slug: 'slack', operation: 'post-message' })
    )
    expect(result.todo.map((item) => item.original).join('\n')).toContain('google-sheets:addRow')
  })

  test('IML functions are tokenised as calls and mapped through the registry', () => {
    const sheets = stepById(flow, '9')
    const values =
      sheets?.kind === 'app-action'
        ? (sheets.inputs['values'] as Record<string, { tokens: unknown[] }>)
        : {}
    expect(values['0']?.tokens[0]).toMatchObject({ kind: 'call', name: 'formatDate' })
    const slack = stepById(flow, '8')
    const text = slack?.kind === 'app-action' ? slack.inputs['text'] : undefined
    expect(JSON.stringify(text)).toContain('"kind":"call","name":"length"')
    const rendered = JSON.stringify(mapped(flow).automation)
    expect(rendered).toContain('{{length ')
  })
})

/** A blueprint around a handful of modules. */
const blueprintOf = (flow: readonly unknown[]) => ({ name: 'Built', flow, metadata: {} })
const hook = { id: 1, module: 'gateway:CustomWebHook', parameters: { hook: 1 } }

describe('adaptMakeBlueprint on built shapes', () => {
  test('a filter with mixed AND and OR groups is quoted as an unknown step', () => {
    const flow = adaptMakeBlueprint(
      blueprintOf([
        hook,
        {
          id: 2,
          module: 'util:SetVariable2',
          filter: {
            name: 'Mixed',
            conditions: [
              [
                { a: '{{1.a}}', o: 'exist' },
                { a: '{{1.b}}', o: 'exist' },
              ],
              [{ a: '{{1.c}}', o: 'exist' }],
            ],
          },
          mapper: { name: 'x', value: '1' },
        },
      ])
    )
    expect(stepById(flow, '2:filter')).toMatchObject({ kind: 'unknown', sourceType: 'filter' })
  })

  test('a filter on a module mid-flow is a filter step before it', () => {
    const flow = adaptMakeBlueprint(
      blueprintOf([
        hook,
        {
          id: 2,
          module: 'util:SetVariable2',
          filter: { name: 'Pro', conditions: [[{ a: '{{1.plan}}', o: 'text:equal', b: 'pro' }]] },
          mapper: { name: 'x', value: '1' },
        },
      ])
    )
    expect(stepById(flow, '2:filter')).toMatchObject({ kind: 'filter', name: 'Pro' })
    expect(flow?.edges).toEqual([
      { from: 'trigger', to: '2:filter' },
      { from: '2:filter', to: '2' },
    ])
    expect(JSON.stringify(mapped(flow).automation)).toContain('"operator":"continue"')
  })

  test('a route with no filter always runs; a sleep is a pause; a code module is a TODO', () => {
    const flow = adaptMakeBlueprint(
      blueprintOf([
        hook,
        {
          id: 2,
          module: 'builtin:BasicRouter',
          routes: [
            { flow: [{ id: 3, module: 'util:FunctionSleep', mapper: { duration: '30' } }] },
            { flow: [{ id: 4, module: 'code:ExecuteCode', mapper: { code: 'return 1' } }] },
          ],
        },
      ])
    )
    const router = stepById(flow, '2')
    expect(router?.kind === 'branch' ? router.branches[0]?.condition : undefined).toEqual({
      combinator: 'and',
      rules: [],
    })
    expect(stepById(flow, '3')).toMatchObject({ kind: 'delay', duration: 'PT30S' })
    const result = mapped(flow)
    expect(decodesAsAutomation(result.automation)).toBe(true)
    expect(result.todo.map((item) => item.original).join('\n')).toContain('code:ExecuteCode')
  })

  test('an iterator with no aggregator loops over the rest of its flow', () => {
    const flow = adaptMakeBlueprint(
      blueprintOf([
        hook,
        { id: 2, module: 'builtin:BasicFeeder', mapper: { array: '{{1.items}}' } },
        { id: 3, module: 'util:SetVariable2', mapper: { name: 'x', value: '{{2.sku}}' } },
      ])
    )
    expect(flow?.edges).toContainEqual({ from: '2', to: '3' })
    const result = mapped(flow)
    const loop = (result.automation['actions'] as readonly Record<string, unknown>[])[0]
    expect(loop).toMatchObject({ type: 'loop', operator: 'each' })
    expect(JSON.stringify(loop)).toContain('{{loop.item.sku}}')
  })

  test('an if-else whose branches do not merge ends there, and an empty branch keeps its place', () => {
    const flow = adaptMakeBlueprint(
      blueprintOf([
        hook,
        {
          id: 2,
          module: 'builtin:BasicIfElse',
          branches: [
            {
              type: 'condition',
              label: '',
              merge: true,
              conditions: [[{ a: '{{1.a}}', o: 'exist' }]],
              flow: [],
            },
            {
              type: 'else',
              label: '',
              merge: true,
              flow: [{ id: 3, module: 'util:SetVariable2', mapper: { name: 'x', value: '1' } }],
            },
          ],
        },
        { id: 4, module: 'builtin:BasicMerge', outputs: [] },
        { id: 5, module: 'util:SetVariable2', mapper: { name: 'y', value: '2' } },
      ])
    )
    expect(flow?.steps.map((step) => step.id)).toEqual(['2', '3', '5'])
    expect(flow?.edges).toContainEqual({ from: '2', to: '5', branch: 'Condition 1' })
    expect(flow?.edges).toContainEqual({ from: '3', to: '5' })
  })

  test('a scheduled scenario reads a daily time, and a restricted schedule is kept verbatim', () => {
    const daily = adaptMakeBlueprint({
      code: 'OK',
      response: {
        blueprint: blueprintOf([{ id: 1, module: 'util:SetVariable2', mapper: { value: '1' } }]),
        scheduling: { type: 'daily', time: '08:30' },
      },
    })
    expect(daily?.trigger).toEqual({ kind: 'schedule', interval: 'daily at 08:30' })
    const weekly = adaptMakeBlueprint({
      ...blueprintOf([{ id: 1, module: 'util:SetVariable2' }]),
      scheduling: { type: 'weekly', days: [1], time: '08:00' },
    })
    expect(weekly?.trigger).toMatchObject({ kind: 'schedule' })
    expect(mapped(weekly).todo.length).toBeGreaterThan(0)
  })

  test('a watch module is a trigger the mapper reports', () => {
    const flow = adaptMakeBlueprint(
      blueprintOf([{ id: 1, module: 'google-sheets:watchRows', parameters: {} }])
    )
    expect(flow?.trigger).toMatchObject({ kind: 'unknown', sourceType: 'google-sheets:watchRows' })
  })
})

describe('adaptMakeExport', () => {
  test('a snapshot names each blueprint by scenario id and reads its on/off state from the list', () => {
    const flows = adaptMakeExport([
      { path: 'raw/scenarios/page-0001.json', json: SCENARIO_LIST },
      { path: 'raw/blueprints/10006153.json', json: API_BLUEPRINT },
      { path: 'raw/blueprints/2.json', json: API_BLUEPRINT },
    ])
    expect(flows.map((flow) => [flow.sourceId, flow.active])).toEqual([
      ['2', false],
      ['10006153', false],
    ])
  })

  test('a lone export file is one flow named after its blueprint', () => {
    const flows = adaptMakeExport([{ path: 'raw/blueprint.json', json: EXPORT_FILE }])
    expect(flows.map((flow) => flow.sourceId)).toEqual(['sovrium-fixture-lead-routing'])
  })
})
