/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { FormClockRepository } from '@/application/ports/repositories/forms/form-clock-repository'
import { formClockSweep, makeFormClockSweepLayer } from './form-clock-sweep'
import type { App } from '@/domain/models/app'

/** A quiz no longer timed, beside a survey still timed. */
const app = {
  name: 'entry-quiz',
  forms: [
    { id: 1, name: 'entry-quiz', submitTo: { table: 'answers' }, fields: [] },
    {
      id: 2,
      name: 'aptitude',
      submitTo: { table: 'answers' },
      availability: { timeLimit: '20m' },
      fields: [],
    },
  ],
} as unknown as App

/** A clock table that records what it was asked to keep. */
const recordingClocks = (kept: string[][]) =>
  Layer.succeed(
    FormClockRepository,
    FormClockRepository.of({
      startOrRead: (_userId: string, _formName: string, at: Date) => Effect.succeed(at),
      readClock: () => Effect.void,
      forget: () => Effect.void,
      forgetAllBut: (timedForms: readonly string[]) =>
        Effect.sync(() => {
          kept.push([...timedForms])
          return 0
        }),
      listForUser: () => Effect.succeed([]),
    } as unknown as FormClockRepository['Service'])
  )

const build = (layer: Layer.Layer<never>) => Effect.runPromise(Effect.scoped(Layer.build(layer)))

describe('makeFormClockSweepLayer', () => {
  test('a runtime built outside a server boot (a CLI test, a static build) sweeps nothing and needs no database', async () => {
    expect(makeFormClockSweepLayer(app, { atServerBoot: false })).toBe(Layer.empty)
  })
})

describe('formClockSweep', () => {
  test("a server's boot keeps the clocks of the forms still timed, and only those", async () => {
    const kept: string[][] = []
    await build(formClockSweep(app).pipe(Layer.provide(recordingClocks(kept))))
    expect(kept).toEqual([['aptitude']])
  })

  test('a sweep that fails does not refuse the boot', async () => {
    const failing = Layer.succeed(
      FormClockRepository,
      FormClockRepository.of({
        forgetAllBut: () => Effect.fail({ _tag: 'FormClockDatabaseError', cause: 'locked' }),
      } as unknown as FormClockRepository['Service'])
    )
    await expect(build(formClockSweep(app).pipe(Layer.provide(failing)))).resolves.toBeDefined()
  })
})
