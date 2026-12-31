/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */
import { describe, expect, test } from 'bun:test'
import {
  replacedBetween,
  UNKEPT_VALUE,
} from '@/domain/models/app/automations/replaced-values-service'
import { hiddenOf } from './replaced-in-record'
import { cursorOf, resumedLedger } from './resume-cursor'
import { planResume } from './resume-plan'
import type { ExecutedStep } from './types'
import type { PersistedStep } from '@/application/ports/repositories/automations/automation-run-repository'
import type { ResumeCursor } from '@/domain/models/app/automations/run-resume-cursor-service'

const PASSWORD = 'My***Pass9word'
const LIVE = { password: PASSWORD, note: 'Nora *** Petit', at: 4 }
const SHOWN = { password: '***', note: 'Nora *** Petit', at: 4 }

/** The step that made the password up, as its record keeps it. */
const chose: ExecutedStep = {
  name: 'choose',
  type: 'code',
  status: 'success',
  props: {},
  output: SHOWN,
  replaced: replacedBetween(LIVE, SHOWN),
}

const frames = [{ step: 'pause', index: 1 }]

const paused = (over: Partial<Parameters<typeof cursorOf>[0]> = {}) =>
  cursorOf({
    frames,
    steps: [chose],
    base: 0,
    before: undefined,
    called: undefined,
    passwords: [PASSWORD],
    ...over,
  })

/** As a JSON column gives it back: text in SQLite, keys in an order of its own in PostgreSQL. */
const stored = <T>(value: T, order: 'sqlite' | 'postgres'): T =>
  JSON.parse(JSON.stringify(value), (_key, held: unknown) =>
    order === 'postgres' && held !== null && typeof held === 'object' && !Array.isArray(held)
      ? Object.fromEntries(
          Object.entries(held).toSorted(([a], [b]) => a.length - b.length || (a < b ? -1 : 1))
        )
      : held
  ) as T

const row = (stepIndex: number, actionName: string, fields: Partial<PersistedStep>) =>
  ({
    id: `step-${String(stepIndex)}`,
    runId: 'run-1',
    actionName,
    stepIndex,
    status: 'completed',
    input: null,
    output: {},
    error: null,
    nested: null,
    ...fields,
  }) as PersistedStep

const resumed = (
  cursor: ResumeCursor,
  waits: 'delay' | 'approval',
  dialect: 'sqlite' | 'postgres'
) =>
  planResume({
    actions: [
      { name: 'choose', type: 'code' },
      { name: 'pause', type: waits, operator: waits === 'delay' ? 'wait' : 'request' },
      { name: 'tell', type: 'email' },
    ],
    cursor: stored(cursor, dialect),
    steps: [
      row(0, 'choose', {
        output: stored(SHOWN, dialect),
        nested: stored(hiddenOf(chose), dialect),
      }),
      row(1, 'pause', {}),
    ],
    resumedAt: '2026-12-25T08:00:00.000Z',
    ...(waits === 'approval' ? { answer: { approved: true } } : {}),
  })

describe('what a waiting run keeps', () => {
  test('is the value its record replaced, by its row and place, and the password it hides', () => {
    expect(paused()).toEqual({
      v: 1,
      frames,
      kept: [{ row: 0, at: '/output/password', value: PASSWORD }],
      passwords: [PASSWORD],
    })
  })

  test('is nothing more when nothing was replaced', () => {
    expect(paused({ steps: [], passwords: [] })).toEqual({ v: 1, frames })
    expect(paused({ frames: [], steps: [], passwords: [] })).toBeUndefined()
  })

  test('goes on over a second wait', () => {
    const second = paused({ steps: [], base: 2, before: paused(), passwords: [] })
    expect(second?.kept).toEqual([{ row: 0, at: '/output/password', value: PASSWORD }])
    expect(second?.passwords).toEqual([PASSWORD])
  })

  for (const waits of ['delay', 'approval'] as const) {
    for (const dialect of ['sqlite', 'postgres'] as const) {
      test(`is what the steps after ${waits === 'delay' ? 'a delay' : 'an approval'} read, on ${dialect}`, () => {
        const plan = resumed(paused()!, waits, dialect)
        expect(plan.kind === 'resume' && plan.segment.seedOutputs['choose']).toEqual(LIVE)
      })
    }
  }

  test('a cursor without it leaves a mark no step may use, the honest stars untouched', () => {
    const plan = resumed({ v: 1, frames }, 'delay', 'sqlite')
    expect(plan.kind === 'resume' && plan.segment.seedOutputs['choose']).toEqual({
      ...SHOWN,
      password: UNKEPT_VALUE,
    })
  })
})

describe('resumedLedger', () => {
  test('goes on hiding the passwords and secrets met before the wait', () => {
    const ledger = resumedLedger({ passwords: [PASSWORD], secrets: ['s3cret-key'] }, [
      'Another9word',
    ])
    expect(ledger.passwords()).toEqual([PASSWORD, 'Another9word'])
    expect(ledger.values()).toContain('s3cret-key')
  })
})
