/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  adminNestedSteps,
  readStoredNested,
  storedNestedOf,
  toleratedInStored,
  type StoredNestedStep,
} from './nested-step-record'
import { buildStep } from './step-record'
import type { ExecutedStep, StepContext } from './types'
import type { App } from '@/domain/models/app'

const branch: ExecutedStep = {
  name: 'routeTicket',
  type: 'path',
  status: 'failure',
  paths: [
    {
      name: 'urgent',
      steps: [
        {
          name: 'noteUrgent',
          type: 'code',
          status: 'success',
          props: { subject: 'Printer on fire' },
          output: { escalated: 'Printer on fire' },
          logs: [{ level: 'info', message: 'escalating with ***' }],
        },
        {
          name: 'eachCopy',
          type: 'loop',
          status: 'failure',
          error: 'connect ECONNREFUSED',
          iterations: [{ index: 0, steps: [{ name: 'page', type: 'http', status: 'failure' }] }],
        },
      ],
    },
  ],
}

describe('storedNestedOf', () => {
  test('keeps the tree with the published step statuses, nested at every depth', () => {
    const stored = storedNestedOf(branch)
    expect(stored.paths?.[0]?.steps.map((step) => [step.name, step.status])).toEqual([
      ['noteUrgent', 'completed'],
      ['eachCopy', 'failed'],
    ])
    expect(stored.paths?.[0]?.steps[1]?.iterations?.[0]?.steps[0]?.name).toBe('page')
  })

  test('is empty for a step that ran no path and no item', () => {
    expect(storedNestedOf({ name: 'save', type: 'record', status: 'success' })).toEqual({})
  })
})

describe('readStoredNested', () => {
  test('reads back what was stored', () => {
    const stored = JSON.parse(JSON.stringify(storedNestedOf(branch)))
    expect(readStoredNested(stored)).toEqual(storedNestedOf(branch))
  })

  test('drops malformed entries instead of failing the read', () => {
    expect(readStoredNested(null)).toEqual({})
    expect(
      readStoredNested({
        paths: [{ name: 'urgent', steps: [{ status: 'completed' }, { name: 'ok', logs: [7] }] }, 3],
      })
    ).toEqual({
      paths: [{ name: 'urgent', steps: [{ name: 'ok', type: '', status: 'failed', logs: [] }] }],
    })
  })
})

describe('adminNestedSteps', () => {
  test('numbers each step by its position inside its path, with its resolved input', () => {
    const projected = adminNestedSteps(storedNestedOf(branch))
    expect(projected.paths?.[0]?.steps.map((step) => [step.index, step.name])).toEqual([
      [0, 'noteUrgent'],
      [1, 'eachCopy'],
    ])
    expect(projected.paths?.[0]?.steps[0]).toMatchObject({
      input: { subject: 'Printer on fire' },
      error: null,
      logs: [{ level: 'info', message: 'escalating with ***' }],
    })
    expect(projected.paths?.[0]?.steps[1]?.iterations?.[0]?.steps[0]).toMatchObject({
      index: 0,
      name: 'page',
      input: null,
      output: null,
    })
  })
})

describe('a nested step carrying an env secret', () => {
  test('is stored masked: its input, output, error and logs, at every depth', () => {
    const secret = 'sk-live-nested-123456'
    const app = { name: 'desk', env: [{ key: 'TOKEN' }] } as unknown as App
    const ctx = { app, variableEnv: { TOKEN: secret } } as unknown as StepContext
    const inner = buildStep(
      { name: 'callApi', type: 'http', operator: 'post' },
      { resolved: { headers: { authorization: `Bearer ${secret}` } } },
      {
        status: 'failure',
        output: { echoed: secret },
        error: `refused ${secret}`,
        logs: [{ level: 'info', message: `sent ${secret}` }],
      },
      ctx
    )
    const loop = buildStep(
      { name: 'eachTicket', type: 'loop', operator: 'each' },
      { resolved: {} },
      {
        status: 'success',
        output: { iterations: 1 },
        nestedSteps: { iterations: [{ index: 0, steps: [inner] }] },
      },
      ctx
    )
    const parent = buildStep(
      { name: 'routeTicket', type: 'path', operator: 'branch' },
      { resolved: {} },
      { status: 'success', nestedSteps: { paths: [{ name: 'urgent', steps: [loop] }] } },
      ctx
    )
    const stored = JSON.stringify(storedNestedOf(parent))
    expect(stored).toContain('callApi')
    expect(stored).not.toContain(secret)
  })
})

const step = (name: string, status: StoredNestedStep['status']): StoredNestedStep => ({
  name,
  type: 'http',
  status,
})

describe('toleratedInStored', () => {
  test('a failed step a later step follows was tolerated', () => {
    expect(toleratedInStored([step('ping', 'failed'), step('log', 'completed')], false)).toBe(1)
  })

  test('the last step counts only when it did not end its sequence', () => {
    expect(toleratedInStored([step('log', 'completed'), step('ping', 'failed')], true)).toBe(0)
    expect(toleratedInStored([step('log', 'completed'), step('ping', 'failed')], false)).toBe(1)
  })

  test('counts inside a completed path and the items of a loop, but not a failed item', () => {
    const path: StoredNestedStep = {
      ...step('route', 'completed'),
      paths: [{ name: 'urgent', steps: [step('page', 'failed'), step('file', 'completed')] }],
    }
    const loop: StoredNestedStep = {
      ...step('each', 'completed'),
      output: { results: [{}, { error: 'refused' }], failed: 1 },
      iterations: [
        { index: 0, steps: [step('ping', 'failed'), step('log', 'completed')] },
        { index: 1, steps: [step('ping', 'failed'), step('write', 'failed')] },
      ],
    }
    // path: 1; item 0: 1; item 1: its tolerated ping, not the write that failed the item;
    // and the item the loop skipped.
    expect(toleratedInStored([path, loop], false)).toBe(4)
  })

  test('an item a completed loop skipped counts; a loop that stopped at it does not', () => {
    const output = { results: [{ error: 'refused' }], failed: 1 }
    const iterations = [{ index: 0, steps: [step('write', 'failed')] }]
    const skipped: StoredNestedStep = { ...step('each', 'completed'), output, iterations }
    const stopped: StoredNestedStep = { ...step('each', 'failed'), output, iterations }
    expect(toleratedInStored([skipped, step('log', 'completed')], false)).toBe(1)
    expect(toleratedInStored([stopped], true)).toBe(0)
  })
})
