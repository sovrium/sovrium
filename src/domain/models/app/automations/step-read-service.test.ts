/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  classifyStepRead,
  flattenActions,
  readOfCalls,
  readsOfToolCalls,
  recordedReadsOf,
  recordsOf,
} from './step-read-service'
import type { StepAction } from './step-read-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'step-reads',
  tables: [
    { id: 1, name: 'tickets', fields: [{ id: 1, name: 'code', type: 'single-line-text' }] },
    { id: 2, name: 'people', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
  ],
  agents: [{ name: 'helper', role: 'viewer', instructions: 'help' }],
  actions: [
    {
      name: 'read-from',
      variables: { which: 'people' },
      action: { type: 'record', operator: 'list', props: { table: '$which' } },
    },
  ],
  automations: [
    {
      name: 'child',
      trigger: { type: 'automation-call' },
      actions: [{ name: 'fetch', type: 'record', operator: 'list', props: { table: 'people' } }],
    },
    {
      name: 'loops-back',
      trigger: { type: 'automation-call' },
      actions: [
        { name: 'again', type: 'automation', operator: 'call', props: { name: 'loops-back' } },
      ],
    },
  ],
} as unknown as App

const step = (action: StepAction, output?: unknown) => classifyStepRead(app, action, output)

/** A `comment` step on one record of `table`. */
const comment = (operator: string, table: string): StepAction => ({
  name: 'thread',
  type: 'comment',
  operator,
  props: { table, recordId: '{{trigger.record.id}}' },
})

describe('classifyStepRead', () => {
  test('a record step reads its table, with the records its output holds', () => {
    const output = { records: [{ id: 7, fields: { code: 'T-1' } }] }
    expect(step({ type: 'record', operator: 'list', props: { table: 'tickets' } }, output)).toEqual(
      { kind: 'records', table: 'tickets', records: [{ code: 'T-1', id: 7 }] }
    )
  })

  test('a record step whose output lists no records reads its table', () => {
    for (const operator of ['create', 'update', 'delete', 'upsert', 'batchCreate', 'batchUpsert']) {
      expect(step({ type: 'record', operator, props: { table: 'tickets' } }, { id: 1 })).toEqual({
        kind: 'records',
        table: 'tickets',
      })
    }
  })

  test('a record step on an undeclared table is not judged', () => {
    expect(step({ type: 'record', operator: 'read', props: { table: 'gone' } }).kind).toBe(
      'unknown'
    )
  })

  test('an agent step reads as its declared role; an undeclared agent is not judged', () => {
    expect(step({ type: 'ai', operator: 'agent', props: { agent: 'helper' } })).toEqual({
      kind: 'agent',
      agent: 'helper',
      role: 'viewer',
    })
    expect(step({ type: 'ai', operator: 'agent', props: { agent: 'ghost' } }).kind).toBe('unknown')
  })

  test('a loop reads what its nested actions read, each as a whole table', () => {
    const loop = {
      type: 'loop',
      operator: 'each',
      props: {
        items: '{{trigger.data.items}}',
        actions: [
          { type: 'record', operator: 'read', props: { table: 'tickets' } },
          { type: 'email', operator: 'send', props: {} },
        ],
      },
    }
    expect(step(loop, { results: [{ records: [{ id: 1 }] }] })).toEqual({
      kind: 'nested',
      reads: [{ kind: 'table', table: 'tickets' }, { kind: 'none' }],
    })
  })

  test('a branch reads what every one of its paths reads', () => {
    const branch = {
      type: 'path',
      operator: 'branch',
      props: {
        paths: [
          {
            name: 'a',
            actions: [{ type: 'record', operator: 'list', props: { table: 'people' } }],
          },
          { name: 'b', actions: [{ type: 'code', operator: 'runTypescript', props: {} }] },
        ],
      },
    }
    const read = step(branch)
    expect(read.kind).toBe('nested')
    expect(read.kind === 'nested' && read.reads.map((nested) => nested.kind)).toEqual([
      'table',
      'unknown',
    ])
  })

  test('a synchronous call reads what the called automation reads; an async one reads nothing', () => {
    expect(step({ type: 'automation', operator: 'call', props: { name: 'child' } })).toEqual({
      kind: 'run',
      automation: 'child',
      reads: { kind: 'nested', reads: [{ kind: 'table', table: 'people' }] },
    })
    expect(
      step({ type: 'automation', operator: 'call', props: { name: 'child', mode: 'async' } })
    ).toEqual({ kind: 'none' })
  })

  test('a call into an automation it is already inside, or an undeclared one, is not judged', () => {
    const looped = step({ type: 'automation', operator: 'call', props: { name: 'loops-back' } })
    expect(
      looped.kind === 'run' && looped.reads.kind === 'nested' && looped.reads.reads[0]?.kind
    ).toBe('unknown')
    expect(step({ type: 'automation', operator: 'call', props: { name: 'nope' } }).kind).toBe(
      'unknown'
    )
  })

  test('a template reference reads what its template reads, its variables filled in', () => {
    expect(step({ type: 'ref', $ref: 'read-from' })).toEqual({ kind: 'records', table: 'people' })
    expect(step({ type: 'ref', $ref: 'read-from', $vars: { which: 'tickets' } })).toEqual({
      kind: 'records',
      table: 'tickets',
    })
    expect(step({ type: 'ref', $ref: 'missing' }).kind).toBe('unknown')
  })

  test('a comment list reads its table; a comment it posts or deletes reads nothing', () => {
    expect(classifyStepRead(app, comment('list', 'tickets'))).toEqual({
      kind: 'table',
      table: 'tickets',
    })
    expect(classifyStepRead(app, comment('list', 'archived')).kind).toBe('unknown')
    expect(classifyStepRead(app, comment('create', 'tickets'))).toEqual({ kind: 'none' })
    expect(classifyStepRead(app, comment('delete', 'tickets'))).toEqual({ kind: 'none' })
  })

  test('actions reading only what they were handed read nothing', () => {
    for (const [type, operator] of [
      ['approval', 'request'],
      ['ai', 'generate'],
      ['data', 'lookup'],
      ['http', 'post'],
      ['state', 'filterNew'],
      ['file', 'generateCsv'],
      ['signature', 'send'],
      ['signature', 'cancel'],
    ] as const) {
      expect(step({ type, operator, props: {} })).toEqual({ kind: 'none' })
    }
  })

  test('actions reading stored data no reach judges, and unknown actions, fail closed', () => {
    for (const [type, operator] of [
      ['code', 'runTypescript'],
      ['ai', 'transcribe'],
      ['digest', 'release'],
      ['state', 'get'],
      ['file', 'parseCsv'],
      ['file', 'signUrl'],
      ['link', 'update'],
      ['brand-new', 'thing'],
    ] as const) {
      expect(step({ type, operator, props: {} }).kind).toBe('unknown')
    }
  })
})

describe('recordsOf', () => {
  test('reads each record as its fields and its id; anything else lists none', () => {
    expect(recordsOf({ records: [{ id: 'a', fields: { x: 1 } }, null] })).toEqual([
      { x: 1, id: 'a' },
      { id: undefined },
    ])
    expect(recordsOf({ id: 1 })).toBeUndefined()
    expect(recordsOf(null)).toBeUndefined()
  })
})

describe('flattenActions', () => {
  test('lists outer actions before the ones nested in them', () => {
    const names = flattenActions([
      { name: 'outer', props: { actions: [{ name: 'inner' }] } },
      { name: 'after', actions: [{ name: 'child' }] },
    ]).map((action) => action.name)
    expect(names).toEqual(['outer', 'inner', 'after', 'child'])
  })

  test('descends into the actions of every branch of a path', () => {
    const names = flattenActions([
      {
        name: 'route',
        type: 'path',
        operator: 'branch',
        props: {
          paths: [
            { name: 'a', actions: [{ name: 'first' }] },
            { name: 'b', actions: [{ name: 'second', props: { actions: [{ name: 'deep' }] } }] },
          ],
        },
      },
      { name: 'after' },
    ]).map((action) => action.name)
    expect(names).toEqual(['route', 'first', 'second', 'deep', 'after'])
  })

  test('descends into a branch nested in a loop body', () => {
    const names = flattenActions([
      {
        name: 'each',
        type: 'loop',
        operator: 'each',
        props: {
          actions: [
            { name: 'route', props: { paths: [{ name: 'a', actions: [{ name: 'inner' }] }] } },
          ],
        },
      },
    ]).map((action) => action.name)
    expect(names).toEqual(['each', 'route', 'inner'])
  })
})

describe('readOfCalls', () => {
  test('a script that called nothing read nothing', () => {
    expect(readOfCalls([])).toEqual({ kind: 'none' })
  })

  test('a script read the union of what it called', () => {
    const call = { kind: 'records', table: 'tickets', records: [{ id: '2' }] } as const
    expect(readOfCalls([call])).toEqual({ kind: 'nested', reads: [call] })
  })
})

describe('readsOfToolCalls', () => {
  test('a call naming a record read that record; one naming none read its table', () => {
    expect(
      readsOfToolCalls([
        { name: 'record.read', arguments: { table: 'notes', id: 1 } },
        { name: 'record.list', arguments: { table: 'notes' } },
        { name: 'web.search', arguments: { q: 'x' } },
      ])
    ).toEqual([
      { kind: 'records', table: 'notes', records: [{ id: '1' }] },
      { kind: 'table', table: 'notes' },
    ])
  })

  test('a call giving a name the run index keeps for people read nothing', () => {
    expect(
      readsOfToolCalls([
        { name: 'record.read', arguments: { table: '@account', id: 'mia' } },
        { name: 'record.read', arguments: { table: '@indexed', id: '' } },
        { name: 'record.list', arguments: { table: '@account' } },
      ])
    ).toEqual([])
  })
})

describe('recordedReadsOf', () => {
  test('reads a recorded list back, an unknown entry failing closed', () => {
    expect(recordedReadsOf([{ kind: 'none' }, { kind: 'bogus' }])).toEqual([
      { kind: 'none' },
      { kind: 'unknown', reason: 'an unrecognised read' },
    ])
  })

  test('a step that recorded nothing has no recorded reads', () => {
    expect(recordedReadsOf(null)).toBeUndefined()
    expect(recordedReadsOf(undefined)).toBeUndefined()
  })
})
