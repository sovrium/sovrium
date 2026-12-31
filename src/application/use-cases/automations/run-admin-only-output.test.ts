/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  adminOnlyKeysOfStep,
  adminOnlyLinesOfSteps,
  lastOutputWithoutAdminOnlyLines,
  runErrorAsSeenBy,
  stepWithoutAdminOnlyLines,
  textWithoutAdminOnlyLines,
} from './run-admin-only-output'
import type { App } from '@/domain/models/app'

const JOURNAL = ['Error: DATABASE_URL=postgres://crm:s3cret@db/crm is unreachable']

const health = { name: 'probe', type: 'instance', operator: 'health', props: { slug: 'crm' } }
const logs = { name: 'recent', type: 'instance', operator: 'logs', props: { slug: 'crm' } }
const host = { name: 'host', type: 'instance', operator: 'hostResources', props: {} }

const app = {
  name: 'fleet-node',
  automations: [
    {
      name: 'check-crm',
      trigger: { type: 'manual' },
      actions: [
        health,
        {
          name: 'each',
          type: 'loop',
          props: { items: '{{trigger.data.slugs}}', actions: [logs] },
        },
        { name: 'via-template', type: 'ref', $ref: 'read-logs' },
        { name: 'note', type: 'code', props: {} },
      ],
    },
    { name: 'read-host', trigger: { type: 'manual' }, actions: [host] },
  ],
  actions: [{ name: 'read-logs', action: { ...logs, name: 'template-recent' } }],
} as unknown as App

describe('adminOnlyKeysOfStep', () => {
  test('names the journal of a health step and the lines of a logs step, at any depth', () => {
    expect(adminOnlyKeysOfStep(app, 'check-crm', 'probe')).toEqual(['journal'])
    expect(adminOnlyKeysOfStep(app, 'check-crm', 'recent')).toEqual(['lines'])
  })

  test('names the figures of a host resources step', () => {
    expect(adminOnlyKeysOfStep(app, 'read-host', 'host')).toEqual(['disks', 'memory', 'cpus'])
  })

  test('follows a $ref under the name the automation gave the step', () => {
    expect(adminOnlyKeysOfStep(app, 'check-crm', 'via-template')).toEqual(['lines'])
  })

  test('reads the template of a run an MCP client started from it', () => {
    expect(adminOnlyKeysOfStep(app, 'mcp-action:read-logs', 'template-recent')).toEqual(['lines'])
  })

  test('names nothing for any other step or automation', () => {
    expect(adminOnlyKeysOfStep(app, 'check-crm', 'note')).toEqual([])
    expect(adminOnlyKeysOfStep(app, 'unknown', 'probe')).toEqual([])
  })
})

describe('host resources figures', () => {
  const FIGURES = {
    measuredAt: '2026-11-26T10:00:00.000Z',
    disks: { data: { totalBytes: 1000, freeBytes: 400, usedBytes: 600, usedPercent: 60 } },
    memory: {
      scope: 'machine',
      totalBytes: 2000,
      availableBytes: 1500,
      usedBytes: 500,
      usedPercent: 25,
    },
    cpus: { scope: 'machine', count: 4 },
    unmeasured: [],
  }

  test('a step is published without its figures, the rest of its output kept', () => {
    const step: { name: string; output: unknown } = { name: 'host', output: FIGURES }
    expect(stepWithoutAdminOnlyLines(app, 'read-host', step).output).toEqual({
      measuredAt: FIGURES.measuredAt,
      unmeasured: [],
    })
  })

  test('a copy of a figure elsewhere is not painted: numbers are not secrets', () => {
    const steps = [
      { name: 'host', output: FIGURES },
      { name: 'send', output: { body: 'used 600 of 1000 bytes' } },
    ]
    expect(adminOnlyLinesOfSteps(app, 'read-host', steps)).toEqual([])
    expect(stepWithoutAdminOnlyLines(app, 'read-host', steps[1]!, [])).toEqual(steps[1]!)
  })

  test('the last output drops the figures the host step wrote last', () => {
    const actions = { host: FIGURES }
    expect(lastOutputWithoutAdminOnlyLines(app, 'read-host', { actions, output: FIGURES })).toEqual(
      {
        measuredAt: FIGURES.measuredAt,
        unmeasured: [],
      }
    )
  })
})

describe('stepWithoutAdminOnlyLines', () => {
  test('drops the journal and keeps the rest of the output', () => {
    const step = { name: 'probe', output: { slug: 'crm', ok: false, journal: JOURNAL } }
    const stripped: unknown = stepWithoutAdminOnlyLines(app, 'check-crm', step).output
    expect(stripped).toEqual({ slug: 'crm', ok: false })
  })

  test('drops the lines of a logs step a loop ran', () => {
    const step = {
      name: 'each',
      output: null,
      iterations: [{ steps: [{ name: 'recent', output: { slug: 'crm', lines: JOURNAL } }] }],
    }
    const nested: unknown = stepWithoutAdminOnlyLines(app, 'check-crm', step).iterations?.[0]?.steps
    expect(nested).toEqual([{ name: 'recent', output: { slug: 'crm' } }])
  })

  test('leaves a key another step wrote', () => {
    const step = { name: 'note', output: { lines: ['my own line'] } }
    expect(stepWithoutAdminOnlyLines(app, 'check-crm', step)).toEqual(step)
  })
})

describe('lastOutputWithoutAdminOnlyLines', () => {
  test('drops a key the last writer of which keeps it for an admin', () => {
    const actions = { probe: { slug: 'crm', ok: false, journal: JOURNAL } }
    expect(
      lastOutputWithoutAdminOnlyLines(app, 'check-crm', {
        actions,
        output: { slug: 'crm', ok: false, journal: JOURNAL },
      })
    ).toEqual({ slug: 'crm', ok: false })
  })

  test('keeps a key a later ordinary step wrote over it', () => {
    const output = { slug: 'crm', lines: ['my own line'] }
    const actions = { recent: { slug: 'crm', lines: JOURNAL }, note: { lines: ['my own line'] } }
    expect(lastOutputWithoutAdminOnlyLines(app, 'check-crm', { actions, output })).toEqual(output)
  })
})

describe('admin-only lines copied by a later step', () => {
  const quoted = 'Error: field "phone-numbr" is not a field type'
  const steps = [
    { name: 'probe', output: { slug: 'crm', journal: [...JOURNAL, quoted, '}'] } },
    {
      name: 'note',
      output: { value: `CRM down: ${JSON.stringify([...JOURNAL, quoted])}`, kept: 'ok' },
    },
  ]

  test('collects the lines of every health and logs step, skipping the trivially short', () => {
    expect(adminOnlyLinesOfSteps(app, 'check-crm', steps)).toEqual([...JOURNAL, quoted])
  })

  test('paints them over in a later step, raw or JSON-escaped, and keeps the rest', () => {
    const lines = adminOnlyLinesOfSteps(app, 'check-crm', steps)
    const note = stepWithoutAdminOnlyLines(app, 'check-crm', steps[1]!, lines)
    expect(note.output).toEqual({ value: 'CRM down: ["***","***"]', kept: 'ok' })
  })

  test('paints them over in the merged output the answer carries', () => {
    const actions = { probe: steps[0]!.output, note: steps[1]!.output }
    const output = { slug: 'crm', value: steps[1]!.output.value, kept: 'ok' }
    expect(lastOutputWithoutAdminOnlyLines(app, 'check-crm', { actions, output })).toEqual({
      slug: 'crm',
      value: 'CRM down: ["***","***"]',
      kept: 'ok',
    })
  })
})

describe('what painting never touches', () => {
  const lines = ['completed', 'Error: DATABASE_URL=postgres://crm:s3cret@db/crm']

  test("keeps a step's name, status and timings, and paints its error and log messages", () => {
    const step = {
      name: 'completed-alert',
      status: 'completed',
      startedAt: '2026-10-09T06:00:00.000Z',
      output: { text: 'state: completed' },
      error: `failed: ${lines[1]}`,
      logs: [{ level: 'info', message: `saw ${lines[1]}` }],
    }
    expect(stepWithoutAdminOnlyLines(app, 'check-crm', step, lines)).toEqual({
      ...step,
      output: { text: 'state: ***' },
      error: 'failed: ***',
      logs: [{ level: 'info', message: 'saw ***' }],
    })
  })

  test('paints the steps a loop ran, keeping their statuses', () => {
    const inner = { name: 'note', status: 'completed', output: { text: lines[1] } }
    const step = {
      name: 'each',
      status: 'completed',
      output: null,
      iterations: [{ steps: [inner] }],
    }
    const nested = stepWithoutAdminOnlyLines(app, 'check-crm', step, lines).iterations?.[0]?.steps
    expect(nested).toEqual([{ ...inner, output: { text: '***' } }])
  })
})

describe('text the run carries outside its steps', () => {
  test('paints an admin-only line out of a message', () => {
    expect(textWithoutAdminOnlyLines(`Restart? ${JOURNAL[0]}`, JOURNAL)).toBe('Restart? ***')
  })

  test("paints the run's own error for a reader who does not read it whole", () => {
    const result = { actions: { probe: { journal: JOURNAL } }, error: `boom: ${JOURNAL[0]}` }
    const input = { automationName: 'check-crm', result }
    expect(runErrorAsSeenBy(app, { ...input, readsWhole: false })).toBe('boom: ***')
    expect(runErrorAsSeenBy(app, { ...input, readsWhole: true })).toBe(result.error)
  })

  test("shows a reader who does not read it whole the run's client error instead", () => {
    const result = {
      actions: {},
      error: 'Failed to update record 101 in employees',
      clientError: 'Resource not found',
    }
    const input = { automationName: 'check-crm', result }
    expect(runErrorAsSeenBy(app, { ...input, readsWhole: false })).toBe('Resource not found')
    expect(runErrorAsSeenBy(app, { ...input, readsWhole: true })).toBe(result.error)
  })
})
