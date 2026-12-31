/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { createReadTracker, redactedReads, trackedInvoker, withRecordedReads } from './read-tracker'
import type { AutomationInvoker } from './types'
import type { App } from '@/domain/models/app'

const app = {
  name: 'desk',
  tables: [{ id: 1, name: 'tickets', fields: [{ id: 1, name: 'code', type: 'single-line-text' }] }],
} as unknown as App

describe('createReadTracker', () => {
  test('records what each dispatched action read, in call order', () => {
    const tracker = createReadTracker()
    tracker.dispatched(
      app,
      { type: 'record', operator: 'read', props: { table: 'tickets' } },
      { records: [{ id: '2', fields: { code: 'T-202' } }] }
    )
    tracker.dispatched(app, { type: 'state', operator: 'get', props: {} }, { value: 1 })
    expect(tracker.reads()).toEqual([
      { kind: 'records', table: 'tickets', records: [{ code: 'T-202', id: '2' }] },
      { kind: 'unknown', reason: 'returns what other runs stored' },
    ])
  })

  test('records the run a synchronous call started', () => {
    const tracker = createReadTracker()
    tracker.calledRun('lookup-attendee', 'run-9')
    expect(tracker.reads()).toEqual([
      { kind: 'calledRun', automation: 'lookup-attendee', runId: 'run-9' },
    ])
  })
})

describe('withRecordedReads', () => {
  test('a script that called nothing recorded that it read nothing', () => {
    const outcome = withRecordedReads(
      { status: 'success', output: {} },
      { type: 'code' },
      createReadTracker()
    )
    expect(outcome.reads).toEqual([])
  })

  test('any other step that recorded nothing is left to its declaration', () => {
    const outcome = withRecordedReads({ status: 'success' }, { type: 'data' }, createReadTracker())
    expect(outcome).not.toHaveProperty('reads')
  })

  test("keeps the reads a handler reported beside the tracker's", () => {
    const reads = [{ kind: 'table', table: 'tickets' }] as const
    const outcome = withRecordedReads(
      { status: 'success', reads },
      { type: 'ai' },
      createReadTracker()
    )
    expect(outcome.reads).toEqual(reads)
  })
})

/** An invoker that starts a run named after the call's mode. */
const invoke: AutomationInvoker = async (input) => {
  input.onRun?.(`run-${input.mode}`)
  return { result: {} }
}

describe('trackedInvoker', () => {
  test('records the run of a synchronous call, never of a fire-and-forget one', async () => {
    const tracker = createReadTracker()
    const tracked = trackedInvoker(invoke, tracker)
    await tracked({ name: 'a', inputData: {}, mode: 'sync', maxDepth: 3 })
    await tracked({ name: 'b', inputData: {}, mode: 'async', maxDepth: 3 })
    expect(tracker.reads()).toEqual([{ kind: 'calledRun', automation: 'a', runId: 'run-sync' }])
  })
})

describe('redactedReads', () => {
  test('carries no reads when none were recorded', () => {
    expect(redactedReads(undefined, { app, variableEnv: {} })).toEqual({})
  })

  test('scrubs an env value a read carries', () => {
    const secretApp = { ...app, env: [{ key: 'TOKEN' }] } as unknown as App
    const { reads } = redactedReads(
      [{ kind: 'records', table: 'tickets', records: [{ id: '1', code: 'sk-live-123456' }] }],
      { app: secretApp, variableEnv: { TOKEN: 'sk-live-123456' } }
    )
    expect(JSON.stringify(reads)).not.toContain('sk-live-123456')
  })
})
