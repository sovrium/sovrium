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
import { isAutomationFlow, mapCanonicalFlow } from '../flow/mapper-service'
import { adaptRetoolWorkflow, isRetoolWorkflowExport } from './retool-workflow-adapter-service'

/** The pinned Retool workflow exports: a real sandbox capture and a synthetic one. */
const SAMPLES = join(
  import.meta.dir,
  '../../../../../scripts/baselines/import-sources/retool-workflows/2026-10-19/samples'
)
const sample = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(SAMPLES, name), 'utf-8')) as Record<string, unknown>

const REAL = sample('workflow-export.real.json')
const SYNTHETIC = sample('workflow-export.synthetic.json')

const flowOf = (document: unknown): CanonicalFlow => {
  const read = adaptRetoolWorkflow(document)
  if (read === undefined) throw new Error('not a Retool workflow export')
  return read.flow
}

/** Whether a value the adapter produced decodes as a canonical flow. */
const decodesAsFlow = (flow: unknown): boolean =>
  Schema.decodeUnknownResult(CanonicalFlowSchema)(flow)._tag === 'Success'

const mapped = (flow: CanonicalFlow) => {
  if (!isAutomationFlow(flow)) throw new Error('not an automation source')
  return mapCanonicalFlow(flow, 'lead-intake', { connection: () => undefined })
}

const stepById = (flow: CanonicalFlow, id: string) => flow.steps.find((step) => step.id === id)

describe('isRetoolWorkflowExport', () => {
  test('recognises both exports and nothing else', () => {
    expect(isRetoolWorkflowExport(REAL)).toBe(true)
    expect(isRetoolWorkflowExport(SYNTHETIC)).toBe(true)
    expect(isRetoolWorkflowExport({ name: 'x', blockData: [], templateData: '[]' })).toBe(false)
    expect(isRetoolWorkflowExport({ name: 'x', nodes: [], connections: {} })).toBe(false)
  })
})

describe('adaptRetoolWorkflow — the real export', () => {
  const flow = flowOf(REAL)

  test('reads a canonical flow on a webhook, switched off as exported', () => {
    expect(decodesAsFlow(flow)).toBe(true)
    expect(flow.trigger).toEqual({ kind: 'webhook', method: 'POST' })
    expect(flow.active).toBe(false)
    expect(flow.steps.map((step) => `${step.id}:${step.kind}`)).toEqual([
      'code1:code',
      'branch1:branch',
    ])
  })

  test('keeps the JavaScript of a code block, whatever editorMode says', () => {
    expect(stepById(flow, 'code1')).toMatchObject({ kind: 'code', lang: 'javascript' })
  })

  test('reads the branch from its own conditions, never the generated JavaScript', () => {
    const branch = stepById(flow, 'branch1')
    expect(branch?.kind === 'branch' ? branch.branches.map((one) => one.name) : []).toEqual([
      'if',
      'else',
    ])
    expect(JSON.stringify(branch)).not.toContain('executePathAtMostOnce')
    expect(flow.edges).toEqual([
      { from: 'trigger', to: 'code1' },
      { from: 'code1', to: 'branch1' },
    ])
  })
})

describe('adaptRetoolWorkflow — the synthetic export', () => {
  const read = adaptRetoolWorkflow(SYNTHETIC)
  const flow = flowOf(SYNTHETIC)

  test('reads every block as its step', () => {
    expect(flow.steps.map((step) => `${step.id}:${step.kind}`)).toEqual([
      'normalize_lead:code',
      'branch1:branch',
      'insert_lead:unknown',
      'score_python:code',
      'notify_slack:http',
      'response1:app-action',
    ])
    expect(stepById(flow, 'score_python')).toMatchObject({ lang: 'python' })
    expect(stepById(flow, 'notify_slack')).toMatchObject({ method: 'POST', headers: {} })
  })

  test('labels the edges leaving a branch by port', () => {
    expect(flow.edges).toContainEqual({ from: 'branch1', to: 'insert_lead', branch: 'if' })
    expect(flow.edges).toContainEqual({ from: 'branch1', to: 'score_python', branch: 'else' })
  })

  test('reports the resource a query needs', () => {
    expect(read?.notes.map((note) => note.source)).toEqual(['Lead_intake › insert_lead'])
  })

  test('maps to a disabled automation that validates, the Slack URL moved to the environment', () => {
    const one = mapped(flow)
    expect(Schema.decodeUnknownResult(AutomationSchema)(one.automation)._tag).toBe('Success')
    expect(one.automation['enabled']).toBe(false)
    expect(one.env).toEqual(['LEAD_INTAKE_NOTIFY_SLACK_URL'])
    expect(JSON.stringify(one.automation)).not.toContain('hooks.slack')
    expect(JSON.stringify(one.automation)).toContain('"value":50')
    expect(one.todo.map((item) => item.target.split('.').at(-1))).toEqual(
      expect.arrayContaining(['normalize_lead', 'insert_lead', 'score_python'])
    )
  })
})

/** One block of `blockData[]`, as an export writes it. */
const block = (pluginId: string, blockType: string, extra: Record<string, unknown> = {}) => ({
  uuid: `${pluginId}-uuid`,
  pluginId,
  blockType,
  editorType: 'JavascriptQuery',
  resourceName: 'JavascriptQuery',
  incomingOnSuccessEdges: [],
  ...extra,
})
/** One `plugins` entry of `templateData`, Transit-encoded. */
const plugin = (id: string, query: string) => [
  id,
  [
    '~#iR',
    [
      '^ ',
      'n',
      'pluginTemplate',
      'v',
      ['^ ', 'subtype', 'JavascriptQuery', 'template', ['~#iM', ['query', query]]],
    ],
  ],
]
describe('adaptRetoolWorkflow — schedules, loops and unknown blocks', () => {
  const document = {
    name: 'Nightly',
    isEnabled: true,
    crontab: '0 2 * * *',
    timezone: 'Europe/Paris',
    blockData: [
      block('startTrigger', 'schedule', {
        options: { crontab: '0 2 * * *', timezone: 'Europe/Paris' },
      }),
      block('each_lead', 'loop', { incomingOnSuccessEdges: ['startTrigger-uuid'] }),
      block('run_flow', 'default', {
        editorType: 'WorkflowRun',
        incomingOnSuccessEdges: ['each_lead-uuid'],
      }),
    ],
    templateData: JSON.stringify([
      '~#iR',
      [
        '^ ',
        'n',
        'appTemplate',
        'v',
        ['^ ', 'plugins', ['~#iOM', [...plugin('each_lead', '{{ startTrigger.data.leads }}')]]],
      ],
    ]),
  }
  const flow = flowOf(document)

  test('reads the schedule with its time zone', () => {
    expect(flow.trigger).toEqual({ kind: 'schedule', cron: '0 2 * * *', timezone: 'Europe/Paris' })
    expect(flow.active).toBe(true)
  })

  test('reads a loop over its input, continuing after it', () => {
    expect(stepById(flow, 'each_lead')).toMatchObject({ kind: 'loop' })
    expect(flow.edges).toContainEqual({ from: 'each_lead', to: 'run_flow', branch: 'done' })
  })

  test('keeps a block it does not map as a TODO', () => {
    expect(stepById(flow, 'run_flow')).toMatchObject({
      kind: 'unknown',
      sourceType: 'default:WorkflowRun',
    })
    const one = mapped(flow)
    expect(one.automation['trigger']).toEqual({
      type: 'cron',
      expression: '0 2 * * *',
      timezone: 'Europe/Paris',
    })
    expect(JSON.stringify(one.automation)).toContain('"operator":"each"')
    expect(one.todo.some((item) => item.target.endsWith('run_flow'))).toBe(true)
  })

  test('falls back to a manual start, and refuses a document that is not an export', () => {
    expect(
      flowOf({ ...document, crontab: '', blockData: document.blockData.slice(1) }).trigger
    ).toEqual({ kind: 'manual' })
    expect(adaptRetoolWorkflow({ name: 'x' })).toBeUndefined()
  })
})
