/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  MAX_RUN_REFS,
  parseRunReads,
  readStoredRecords,
  runRecordRefs,
  WHOLE_TABLE,
  withFedReads,
} from './run-record-refs-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'front-desk',
  tables: [
    {
      id: 1,
      name: 'cases',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'brief', type: 'relationship', relatedTable: 'briefs' },
      ],
    },
    { id: 2, name: 'briefs', fields: [{ id: 1, name: 'summary', type: 'single-line-text' }] },
    { id: 3, name: 'notes', fields: [{ id: 1, name: 'body', type: 'single-line-text' }] },
  ],
  agents: [{ name: 'assistant', role: 'admin', systemPrompt: 'x' }],
  automations: [
    {
      name: 'note-intake',
      triggers: [{ type: 'record', table: 'cases', events: ['create'] }],
      actions: [{ name: 'echo', type: 'data', operator: 'set', props: { value: 'x' } }],
    },
    {
      name: 'read-case',
      triggers: [{ type: 'webhook', method: 'POST' }],
      actions: [
        { name: 'readCase', type: 'record', operator: 'read', props: { table: 'cases' } },
        { name: 'listNotes', type: 'record', operator: 'create', props: { table: 'notes' } },
        { name: 'ask', type: 'ai', operator: 'agent', props: { agent: 'assistant' } },
        { name: 'script', type: 'code', operator: 'runTypescript', props: {} },
      ],
    },
    {
      name: 'notify',
      triggers: [{ type: 'webhook', method: 'POST' }],
      actions: [{ name: 'mail', type: 'email', operator: 'send', props: {} }],
    },
    { name: 'called', triggers: [{ type: 'automation-call' }], actions: [] },
    {
      name: 'mail-or-intake',
      triggers: [
        { type: 'webhook', method: 'POST' },
        { type: 'record', table: 'cases', events: ['create'] },
      ],
      actions: [{ name: 'mail', type: 'email', operator: 'send', props: {} }],
    },
  ],
} as unknown as App

describe('runRecordRefs', () => {
  test('a record trigger read its captured record and the rows it links', () => {
    const { refs } = runRecordRefs({
      app,
      automationName: 'note-intake',
      triggerData: { record: { id: 4, title: 'Roof', brief: { id: 9, summary: 'x' } } },
      steps: [{ name: 'echo', status: 'completed', output: { value: 'x' } }],
    })
    expect(refs).toEqual([
      { table: 'cases', record: '4' },
      { table: 'briefs', record: '9' },
    ])
  })

  test('a record step read the records it holds; a write, the record it names', () => {
    const { refs } = runRecordRefs({
      app,
      automationName: 'read-case',
      triggerData: { id: 1 },
      steps: [
        {
          name: 'readCase',
          status: 'completed',
          output: { records: [{ id: '1', fields: { title: 'Roof', brief: 3 } }] },
        },
        { name: 'listNotes', status: 'completed', output: { id: 7 } },
      ],
    })
    expect(refs).toEqual([
      { table: 'cases', record: '1' },
      { table: 'briefs', record: '3' },
      { table: 'notes', record: '7' },
    ])
  })

  test("an agent's tool calls and a script's calls are read as recorded", () => {
    const { refs, calledRuns } = runRecordRefs({
      app,
      automationName: 'read-case',
      triggerData: {},
      steps: [
        {
          name: 'ask',
          status: 'completed',
          output: { result: 'ok' },
          reads: [{ kind: 'records', table: 'notes', records: [{ id: '1' }] }],
        },
        {
          name: 'script',
          status: 'completed',
          reads: [
            { kind: 'table', table: 'cases' },
            { kind: 'calledRun', automation: 'called', runId: 'run-2' },
          ],
        },
      ],
    })
    expect(refs).toEqual([
      { table: 'notes', record: '1' },
      { table: 'cases', record: WHOLE_TABLE },
    ])
    expect(calledRuns).toEqual(['run-2'])
  })

  test('an agent whose calls were not recorded may have read every table', () => {
    const { refs } = runRecordRefs({
      app,
      automationName: 'read-case',
      triggerData: {},
      steps: [{ name: 'ask', status: 'completed', output: { result: 'ok' } }],
    })
    expect(refs.map((ref) => ref.table)).toEqual(['cases', 'briefs', 'notes'])
    expect(refs.every((ref) => ref.record === WHOLE_TABLE)).toBe(true)
  })

  test('only the trigger names people: a read giving a table one of their names is none', () => {
    const { refs } = runRecordRefs({
      app,
      automationName: 'read-case',
      triggerData: { requester: { id: 'ines' } },
      steps: [
        {
          name: 'ask',
          status: 'completed',
          reads: [
            { kind: 'records', table: '@account', records: [{ id: 'mia' }] },
            { kind: 'table', table: '@indexed' },
          ],
        },
      ],
    })
    expect(refs).toEqual([{ table: '@account', record: 'ines' }])
  })

  test('a step that never ran read nothing', () => {
    const { refs } = runRecordRefs({
      app,
      automationName: 'read-case',
      triggerData: {},
      steps: [{ name: 'readCase', status: 'skipped' }],
    })
    expect(refs).toEqual([])
  })

  test('past the cap, every table read counts as read whole', () => {
    const records = Array.from({ length: MAX_RUN_REFS + 1 }, (_, i) => ({ id: String(i) }))
    const { refs } = runRecordRefs({
      app,
      automationName: 'read-case',
      triggerData: {},
      steps: [{ name: 'readCase', status: 'completed', output: { records } }],
    })
    expect(refs).toEqual([{ table: 'cases', record: WHOLE_TABLE }])
  })
})

/** A run of `automationName` with `steps`, as the upgrade reads it. */
const run = (
  automationName: string,
  steps: readonly { readonly name: string; readonly status: string }[]
) => ({ app, automationName, triggerData: {}, steps })

describe('readStoredRecords', () => {
  test('a run that only sent mail read no stored record', () => {
    expect(readStoredRecords(run('notify', [{ name: 'mail', status: 'completed' }]))).toBe(false)
  })

  test('a run whose step read a table read stored records', () => {
    expect(readStoredRecords(run('read-case', [{ name: 'readCase', status: 'completed' }]))).toBe(
      true
    )
  })

  test('a script recorded before its calls were cannot be told, so it counts', () => {
    expect(readStoredRecords(run('read-case', [{ name: 'script', status: 'completed' }]))).toBe(
      true
    )
  })

  test('a run fed by another run, or of an automation no longer declared, counts', () => {
    expect(readStoredRecords(run('called', []))).toBe(true)
    expect(readStoredRecords(run('gone', []))).toBe(true)
  })

  test('a run of an automation that now has several triggers cannot be told, so it counts', () => {
    expect(readStoredRecords(run('mail-or-intake', [{ name: 'mail', status: 'completed' }]))).toBe(
      true
    )
  })
})

describe('withFedReads', () => {
  const own = { refs: [{ table: 'cases', record: '1' }], calledRuns: ['run-a'] }

  test('a run nothing fed keeps its own reads', () => {
    expect(withFedReads(own, undefined)).toEqual(own)
  })

  test('a fed run is indexed against what fed it too, each ref and run once', () => {
    const fed = {
      refs: [
        { table: 'notes', record: '1' },
        { table: 'cases', record: '1' },
      ],
      calledRuns: ['run-a', 'run-b'],
    }
    expect(withFedReads(own, fed)).toEqual({
      refs: [
        { table: 'notes', record: '1' },
        { table: 'cases', record: '1' },
      ],
      calledRuns: ['run-a', 'run-b'],
    })
  })

  test('past the ceiling together, every table counts as read whole', () => {
    const fed = {
      refs: Array.from({ length: MAX_RUN_REFS }, (_, index) => ({
        table: 'notes',
        record: String(index + 1),
      })),
      calledRuns: [],
    }
    expect(withFedReads(own, fed).refs).toEqual([
      { table: 'notes', record: WHOLE_TABLE },
      { table: 'cases', record: WHOLE_TABLE },
    ])
  })
})

describe('parseRunReads', () => {
  test('reads refs and run ids', () => {
    const reads = { refs: [{ table: 'notes', record: '1' }], calledRuns: ['run-a'] }
    expect(parseRunReads(reads)).toEqual(reads)
  })

  test('refuses anything else', () => {
    expect(parseRunReads(undefined)).toBeUndefined()
    expect(parseRunReads({ refs: [] })).toBeUndefined()
    expect(parseRunReads({ refs: [{ table: 'notes', record: 1 }], calledRuns: [] })).toBeUndefined()
    expect(parseRunReads({ refs: [], calledRuns: [1] })).toBeUndefined()
  })
})
