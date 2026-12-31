/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Cause, Effect, Exit } from 'effect'
import {
  CliExit,
  CliRefusal,
  exitCodeOfStop,
  fromAsync,
  isCliStop,
  refuseCommand,
  rethrowCliStop,
  stopCommand,
  tryCommandPromise,
} from './run-command'

/** The value a program ended on: its failure or defect, squashed. */
const endOf = async (program: Effect.Effect<unknown, unknown>): Promise<unknown> => {
  const exit = await Effect.runPromiseExit(program)
  return Exit.isSuccess(exit) ? 'success' : Cause.squash(exit.cause)
}

describe('exitCodeOfStop', () => {
  test('a refusal exits 1 unless it names its own code', () => {
    expect(exitCodeOfStop(new CliRefusal({ headline: 'h', guidance: 'g' }))).toBe(1)
    expect(exitCodeOfStop(new CliRefusal({ headline: 'h', guidance: 'g', exitCode: 130 }))).toBe(
      130
    )
  })

  test('an exit carries its code', () => {
    expect(exitCodeOfStop(new CliExit({ code: 2 }))).toBe(2)
  })
})

describe('stopCommand / refuseCommand', () => {
  test('throw a stop carrying the stderr line, never an Error message', () => {
    const thrown = (() => {
      try {
        return stopCommand(1, 'Error: nope')
      } catch (error) {
        return error
      }
    })()
    expect(thrown).toBeInstanceOf(CliExit)
    expect((thrown as CliExit).stderr).toBe('Error: nope')
    expect(isCliStop(thrown)).toBe(true)
  })

  test('a refusal keeps the failure shape', () => {
    expect(() => refuseCommand({ headline: 'h', guidance: 'g' })).toThrow(CliRefusal)
  })
})

describe('rethrowCliStop', () => {
  test('lets a stop through and leaves any other error to the caller', () => {
    expect(() => rethrowCliStop(new CliExit({ code: 1 }))).toThrow(CliExit)
    expect(() => rethrowCliStop(new Error('plain'))).not.toThrow()
  })
})

describe('fromAsync', () => {
  test('a thrown stop is the typed failure, anything else a defect', async () => {
    const stop = new CliExit({ code: 1, stderr: 'x' })
    const crash = new Error('boom')
    expect(await endOf(fromAsync(async () => stopCommand(1, 'x')))).toEqual(stop)
    expect(
      await endOf(
        fromAsync(async () => {
          throw crash
        })
      )
    ).toBe(crash)
    expect(await endOf(fromAsync(async () => 'ignored'))).toBe('success')
  })
})

/** A `tryCommandPromise` over a promise that rejects with `error`. */
const throwing = (error: unknown) =>
  tryCommandPromise({
    try: async () => {
      throw error
    },
    catch: () => 'mapped' as const,
  })

describe('tryCommandPromise', () => {
  test('a stop passes through unchanged; any other rejection is mapped', async () => {
    const stop = new CliRefusal({ headline: 'h', guidance: 'g' })
    expect(await endOf(throwing(stop))).toBe(stop)
    expect(await endOf(throwing(new Error('io')))).toBe('mapped')
  })
})
